import type { JoinOptions, Role } from "@office/shared";

/** The office of a server without a database: its rooms, calls and chat still belong to one. */
export const LOCAL_OFFICE = "local";

/** Who joined the office, as the room needs it for the rules (M3). */
export interface Identity {
  userId: string;
  /** The office they belong to. */
  office: string;
  /** It is a visitor's copy of the demo (demo/copies.ts). */
  demo?: boolean;
  name: string;
  role: Role;
  /** Room zone ids a guest is invited to (empty for everyone else). */
  guestRooms: string[];
  /** Rooms of private clients this person may not see (Q48); absent: none. */
  closedRooms?: string[];
  /** What the rooms given to a client are called (RoomPass); absent: each has its own name. */
  roomNames?: Record<string, string>;
  /** The look they chose, as the office shows it (JSON text); "" or absent: none yet. */
  look?: string;
}

/** The person row behind a signed-in user, or null when they are not in this office. */
export type PersonLookup = (userId: string) => Promise<Omit<Identity, "userId"> | null>;

export interface AccessConfig {
  /** Checks a Supabase access token; resolves to the auth user id. Absent: sign-in is off. */
  verify?: (token: string) => Promise<{ userId: string }>;
  person?: PersonLookup;
  /** Development and tests: join with a display name and no account (as a member). */
  allowNameJoin: boolean;
  /** Where somebody who joins by name lands: the team's own office. Absent: there is no database. */
  home?: string;
}

export class AccessDenied extends Error {
  constructor(message: string) {
    super(`unauthorized: ${message}`);
    this.name = "AccessDenied";
  }
}

/** Resolve join options to an identity, or refuse. Never logs the token. */
export async function identify(options: JoinOptions, config: AccessConfig): Promise<Identity> {
  if ("accessToken" in options) {
    if (!config.verify || !config.person) throw new AccessDenied("sign-in is not set up on this server");
    let userId: string;
    try {
      ({ userId } = await config.verify(options.accessToken));
    } catch {
      throw new AccessDenied("invalid or expired sign-in");
    }
    const person = await config.person(userId);
    if (!person) throw new AccessDenied("not a member of this office");
    return { userId, ...person };
  }
  if (!config.allowNameJoin) throw new AccessDenied("sign in to join");
  return { userId: options.userId, office: config.home ?? LOCAL_OFFICE, name: options.displayName, role: "member", guestRooms: [] };
}
