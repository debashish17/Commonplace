import { randomBytes, randomUUID } from "node:crypto";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import {
  DEMO_PEOPLE,
  DemoSession,
  parseDemoToken,
  type AuthClaims,
} from "@office/shared";
import { fixtureAnswer } from "../ask/index.js";
import { UnauthorizedError, type AuthIdentity, type AuthVerifier } from "../auth/verify.js";
import { createInMemoryBoardStore } from "../board/store.js";
import { createInMemoryBookingStore } from "../bookings/store.js";
import { createInMemoryRepo } from "../db/repo.js";
import type { Deps } from "../deps.js";
import type { Env } from "../env.js";
import { DatabaseChatStore } from "../http/chatStore.js";
import { InMemoryJobBackend } from "../indexing/jobs.js";
import { createLlm } from "../llm/factory.js";
import { createInMemoryMemoryStore } from "../memory/store.js";
import { createInMemoryNoteStore } from "../notes/store.js";
import { createReceiptStore } from "../receipts/store.js";
import { RegistryBus } from "../room/bus.js";

/**
 * Guest demos (user-flow step 4): every visitor of `/demo` gets a private copy of the demo
 * office inside this server process, so a public deployment can offer the demo without a
 * process per guest, without guests seeing each other, and without anything reaching the
 * database or a paid AI.
 *
 * A copy is a full set of in-memory stores (`guestDeps`) behind its own instance of the
 * normal HTTP routes, under a workspace id of its own (`demo-<uuid>`) so it also gets its own
 * room. Requests whose bearer token is a guest token (`demo.<secret>.<person>`) are handed to
 * their copy before the normal routes see them; the room's verifier asks `verify` first.
 *
 * Limits: at most `max` copies at once (`503 demo_full` beyond), each lives `lifetimeMs` at
 * most and ends after `idleMs` without a request or a room member, and one address may start
 * `perAddress` copies per `addressWindowMs`.
 */

export const DEMO_LIFETIME_MS = 60 * 60_000;
export const DEMO_IDLE_MS = 20 * 60_000;

export class DemoError extends Error {
  constructor(
    readonly status: number,
    readonly code: "demo_off" | "demo_full" | "demo_rate_limited" | "demo_expired",
    message: string,
  ) {
    super(message);
    this.name = "DemoError";
  }
}

interface Guest {
  secret: string;
  workspaceId: string;
  expiresAt: number;
  lastSeen: number;
  deps: Deps;
  app: Express;
}

export interface GuestDemoOptions {
  max: number;
  lifetimeMs?: number;
  idleMs?: number;
  perAddress?: number;
  addressWindowMs?: number;
  now?: () => number;
  /** Whether a guest's room still has people in it (keeps an idle-looking copy alive). */
  occupied?: (workspaceId: string) => boolean;
  /** Called when a copy ends, to close its room. */
  onEnd?: (workspaceId: string) => void;
  /** Builds a copy's routes; the server passes `httpRoutes`. */
  mountRoutes: (app: Express, deps: Deps) => void;
}

const PEOPLE = DEMO_PEOPLE.map((p) => ({ key: p.key, name: p.name }));

/** The person a guest plays, as the claims the routes and the room expect (dev-style ids). */
function claimsFor(workspaceId: string, personKey: string): AuthClaims {
  const person = PEOPLE.find((p) => p.key === personKey);
  if (!person) throw new UnauthorizedError("unauthorized: not a demo person");
  return { userId: `dev-${person.key}`, name: person.name, workspaceId };
}

/**
 * One guest's stores: the same in-memory set a bare checkout runs on, under the guest's own
 * workspace id, with the deterministic fixture AI and calls off. The env says `dev` auth so
 * the copy's account routes answer `/me` from the token and refuse account writes.
 */
export function guestDeps(env: Env, workspaceId: string, auth: AuthVerifier): Deps {
  const memoryStore = createInMemoryMemoryStore();
  const jobs = new InMemoryJobBackend(memoryStore);
  const repo = createInMemoryRepo({ jobs, linkSink: memoryStore, workspaceId });
  const guestEnv: Env = {
    ...env,
    AUTH_MODE: "dev",
    DATABASE_URL: "",
    LLM_API_KEY: "",
    LIVEKIT_URL: "",
    LIVEKIT_API_KEY: "",
    LIVEKIT_API_SECRET: "",
  };
  return {
    env: guestEnv,
    version: env.GIT_COMMIT || "guest",
    repo,
    llm: createLlm({ answer: fixtureAnswer }),
    auth,
    bus: new RegistryBus(),
    chat: new DatabaseChatStore(repo, async () => null),
    bookings: createInMemoryBookingStore(),
    notes: createInMemoryNoteStore(),
    board: createInMemoryBoardStore(),
    receipts: createReceiptStore(repo),
    memory: env.V2_ENABLED ? memoryStore : undefined,
    indexing: { backend: jobs },
    v2Enabled: env.V2_ENABLED,
  };
}

export class GuestDemos {
  private readonly guests = new Map<string, Guest>();
  private readonly starts = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(
    private readonly env: Env,
    private readonly options: GuestDemoOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.guests.size;
  }

  /** True for a guest copy's workspace id, live or not: such rooms never write durably. */
  static isGuestWorkspace(workspaceId: string): boolean {
    return workspaceId.startsWith("demo-");
  }

  /** A new private copy for the visitor at `address`. */
  start(address: string): DemoSession {
    if (this.options.max <= 0) {
      throw new DemoError(503, "demo_off", "The guest demo is not available on this server.");
    }
    this.sweep();
    this.limitAddress(address);
    if (this.guests.size >= this.options.max) {
      throw new DemoError(503, "demo_full", "Every demo office is in use. Please try again in a few minutes.");
    }
    const secret = randomBytes(32).toString("base64url");
    const workspaceId = `demo-${randomUUID()}`;
    const now = this.now();
    const auth: AuthVerifier = {
      verify: async (token) => this.claims(token, workspaceId),
      verifyIdentity: async (token): Promise<AuthIdentity> => {
        const { userId, name } = await this.claims(token, workspaceId);
        return { userId, name, email: null };
      },
    };
    const deps = guestDeps(this.env, workspaceId, auth);
    const app = express();
    this.options.mountRoutes(app, deps);
    this.guests.set(secret, {
      secret,
      workspaceId,
      expiresAt: now + (this.options.lifetimeMs ?? DEMO_LIFETIME_MS),
      lastSeen: now,
      deps,
      app,
    });
    return DemoSession.parse({ secret, workspaceId, expiresAt: now + (this.options.lifetimeMs ?? DEMO_LIFETIME_MS), people: PEOPLE });
  }

  /**
   * The claims of a guest token, for the room's verifier and the copy's routes. `expected`
   * pins the copy, so one guest's token never opens another's.
   */
  async claims(token: string | undefined, expected?: string): Promise<AuthClaims> {
    const parsed = parseDemoToken(token);
    if (!parsed) throw new UnauthorizedError("unauthorized: not a guest token");
    const guest = this.live(parsed.secret);
    if (!guest || (expected !== undefined && guest.workspaceId !== expected)) {
      throw new UnauthorizedError("unauthorized: this demo has ended");
    }
    guest.lastSeen = this.now();
    return claimsFor(guest.workspaceId, parsed.personKey);
  }

  /** Express middleware: guest requests go to their copy, everything else passes on. */
  readonly route = (req: Request, res: Response, next: NextFunction): void => {
    const header = req.header("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const parsed = parseDemoToken(token);
    if (!parsed) {
      next();
      return;
    }
    const guest = this.live(parsed.secret);
    if (!guest) {
      res.status(401).json({ error: "demo_expired", message: "This demo has ended. Start a new one." });
      return;
    }
    guest.lastSeen = this.now();
    guest.app(req, res, next);
  };

  /** Ends copies past their lifetime or idle past `idleMs` with nobody in their room. */
  sweep(): void {
    const now = this.now();
    const idle = this.options.idleMs ?? DEMO_IDLE_MS;
    for (const guest of this.guests.values()) {
      const occupied = this.options.occupied?.(guest.workspaceId) ?? false;
      if (now >= guest.expiresAt || (!occupied && now - guest.lastSeen >= idle)) {
        this.end(guest);
      }
    }
    const window = this.options.addressWindowMs ?? 10 * 60_000;
    for (const [address, times] of this.starts) {
      const recent = times.filter((t) => t > now - window);
      if (recent.length === 0) this.starts.delete(address);
      else this.starts.set(address, recent);
    }
  }

  /** Ends every copy (shutdown, tests). */
  clear(): void {
    for (const guest of [...this.guests.values()]) this.end(guest);
  }

  private live(secret: string): Guest | null {
    const guest = this.guests.get(secret);
    if (!guest) return null;
    if (this.now() >= guest.expiresAt) {
      this.end(guest);
      return null;
    }
    return guest;
  }

  private end(guest: Guest): void {
    this.guests.delete(guest.secret);
    this.options.onEnd?.(guest.workspaceId);
  }

  private limitAddress(address: string): void {
    const now = this.now();
    const window = this.options.addressWindowMs ?? 10 * 60_000;
    const recent = (this.starts.get(address) ?? []).filter((t) => t > now - window);
    if (recent.length >= (this.options.perAddress ?? 5)) {
      throw new DemoError(429, "demo_rate_limited", "Too many demos started from here. Please wait a few minutes.");
    }
    recent.push(now);
    this.starts.set(address, recent);
  }
}
