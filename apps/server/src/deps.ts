import { createRequire } from "node:module";
import { fixtureAnswer } from "./ask/index.js";
import { DevAuth, type AuthVerifier } from "./auth/verify.js";
import { resolveJwksUrl, SupabaseAuth, type MembershipLookup } from "./auth/supabase.js";
import { createPostgresAccountStore } from "./accounts/postgres.js";
import type { AccountStore } from "./accounts/store.js";
import { createInMemoryRepo, type Repo } from "./db/repo.js";
import { createPostgresBoardStore } from "./board/postgres.js";
import { createInMemoryBoardStore, type BoardStore } from "./board/store.js";
import { createPostgresBookingStore } from "./bookings/postgres.js";
import { createInMemoryBookingStore, type BookingStore } from "./bookings/store.js";
import { createPostgresLiveTranscriptStore } from "./db/liveTranscript.js";
import { createPostgresRepo, PostgresRepo } from "./db/postgres.js";
import type { LiveTranscriptStore } from "./calls/liveTranscript.js";
import type { Env } from "./env.js";
import { DatabaseChatStore } from "./http/chatStore.js";
import { createLlm } from "./llm/factory.js";
import type { MetaReasoningEffort, MetaTransport } from "./llm/meta.js";
import type { LlmClient } from "./llm/types.js";
import { createPostgresNoteStore } from "./notes/postgres.js";
import { createInMemoryNoteStore, type NoteStore } from "./notes/store.js";
import { createReceiptStore, type ReceiptStore } from "./receipts/store.js";
import { RegistryBus, type RoomBus } from "./room/bus.js";
import type { ChatStore } from "./room/chat.js";
import { createInMemoryMemoryStore } from "./memory/store.js";
import { createPostgresMemoryStore } from "./memory/postgres.js";
import { InMemoryJobBackend } from "./indexing/jobs.js";
import { SqlJobBackend } from "./indexing/sql.js";

/**
 * The server's dependencies, built from env. `createServer`, the room and the HTTP routes all
 * take these, so tests build the same server with the same constructor.
 */
export interface Deps {
  env: Env;
  /** From `GIT_COMMIT`, or the package version when the build did not stamp one. */
  version: string;
  repo: Repo;
  llm: LlmClient;
  auth: AuthVerifier;
  bus: RoomBus;
  chat: ChatStore;
  /** Accounts: workspaces, teams and invitations. Present only with Postgres. */
  accounts?: AccountStore;
  /** P6-0 slots (ARCHITECTURE.md 12.10): the office-life feature stores. */
  bookings?: BookingStore;
  notes?: NoteStore;
  board?: BoardStore;
  receipts?: ReceiptStore;
  /** V2 memory/retrieval feed (Phase 1 completion); absent when offline/unwired. */
  memory?: import("./memory/store.js").MemoryStore;
  indexing?: { backend: import("./indexing/jobs.js").JobBackend };
  /**
   * V2 slot (Phase 1, task 1A.2): present only when `V2_ENABLED`; the feed
   * itself (1B+ retrieval/memory) is not built in 1A. `v2Enabled` mirrors
   * the flag so routes can answer `503 v2_disabled` without env access.
   */
  v2Enabled?: boolean;
  /** Durable live transcripts (V2-3B.2); present only with Postgres. */
  liveTranscripts?: LiveTranscriptStore;
  /** Guest demos (user-flow step 4), set by `wireGuestDemos` unless `DEMO_GUESTS=0`. */
  guests?: import("./demo/guests.js").GuestDemos;
}

function packageVersion(): string {
  try {
    // `../package.json` is the server's own manifest both in `src/` and in `dist/`.
    const require = createRequire(import.meta.url);
    const pkg = require("../package.json") as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/**
 * The auth membership lookup: the caller's workspace and display name, from the same account
 * store `/me` uses, so the room and the account pages always agree. Without a database there
 * is no membership table, so Supabase mode fails closed there.
 */
function membershipLookup(accounts: AccountStore | undefined): MembershipLookup {
  return async (userId) => {
    if (!accounts) {
      return null;
    }
    const me = await accounts.me({ userId, name: userId, email: null });
    return me.workspace ? { workspaceId: me.workspace.id, name: me.displayName } : null;
  };
}

export function buildDeps(env: Env): Deps {
  // The real repo when a database is configured, otherwise the in-memory one,
  // so a bare checkout keeps working offline in single-player mode.
  const memoryStore = createInMemoryMemoryStore();
  const memoryJobs = new InMemoryJobBackend(memoryStore);
  const repo = env.DATABASE_URL
    ? createPostgresRepo(env.DATABASE_URL)
    : // In-memory parity with the Postgres transaction: validated meeting
      // links are mirrored into the memory store inside the atomic save,
      // before the indexing job is enqueued (Phase 4 meeting-links repair).
      createInMemoryRepo({ jobs: memoryJobs, linkSink: memoryStore });
  const accounts = repo instanceof PostgresRepo ? createPostgresAccountStore(repo) : undefined;
  const lookup = membershipLookup(accounts);
  return {
    env,
    version: env.GIT_COMMIT || packageVersion(),
    repo,
    // The Meta adapter when a key is set, otherwise the deterministic fixture
    // answering through P2-E's `fixtureAnswer`. Transport/effort come from env
    // (validated in loadEnv); unset values derive from the configured model.
    llm: createLlm({
      apiKey: env.LLM_API_KEY || undefined,
      baseURL: env.LLM_BASE_URL,
      model: env.LLM_MODEL,
      transport:
        env.LLM_TRANSPORT === "responses" || env.LLM_TRANSPORT === "chat_completions"
          ? (env.LLM_TRANSPORT as MetaTransport)
          : undefined,
      reasoningEffort: env.LLM_REASONING_EFFORT
        ? (env.LLM_REASONING_EFFORT as MetaReasoningEffort)
        : undefined,
      answer: fixtureAnswer,
    }),
    auth: buildAuth(env, lookup, repo),
    accounts,
    // The live bus: approvals reach the workspace's room (nobody online: no-op).
    bus: new RegistryBus(),
    chat: new DatabaseChatStore(repo, lookup),
    bookings:
      repo instanceof PostgresRepo
        ? createPostgresBookingStore(repo)
        : createInMemoryBookingStore(),
    notes:
      repo instanceof PostgresRepo ? createPostgresNoteStore(repo) : createInMemoryNoteStore(),
    board:
      repo instanceof PostgresRepo ? createPostgresBoardStore(repo) : createInMemoryBoardStore(),
    receipts: createReceiptStore(repo),
    memory: env.V2_ENABLED
      ? repo instanceof PostgresRepo
        ? createPostgresMemoryStore(repo)
        : memoryStore
      : undefined,
    indexing: { backend: repo instanceof PostgresRepo ? new SqlJobBackend(repo) : memoryJobs },
    v2Enabled: env.V2_ENABLED,
    liveTranscripts: repo instanceof PostgresRepo ? createPostgresLiveTranscriptStore(repo) : undefined,
  };
}

function buildAuth(env: Env, lookup: MembershipLookup, repo: Repo): AuthVerifier {
  if (env.AUTH_MODE === "dev") {
    // With a database, dev names resolve to their seeded ids so dev auth reads
    // Postgres like a signed-in user; without one the legacy dev-<key> id stands.
    return new DevAuth(env.NODE_ENV, (name) => lookupProfileId(repo, name));
  }
  return new SupabaseAuth({ jwksUrl: resolveJwksUrl(env), lookup });
}

/** The seeded profile id for a display name, or null without a database. */
async function lookupProfileId(repo: Repo, name: string): Promise<string | null> {
  if (!(repo instanceof PostgresRepo)) {
    return null;
  }
  return repo.withService(async (tx) => {
    const rows = await tx`SELECT id FROM profiles WHERE name = ${name} LIMIT 1`;
    const row = rows[0];
    return row ? String(row["id"]) : null;
  });
}
