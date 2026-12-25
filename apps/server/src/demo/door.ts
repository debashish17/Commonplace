import type { DemoEntry, DemoFriends, DemoKey, DemoMine } from "@office/shared";
import { AskError } from "../ask/http.js";
import type { Copy, DemoCopies } from "./copies.js";

/**
 * The way into the public demo, over HTTP: a copy of one's own, another seat in the same copy
 * ("View as"), and a friend's link. It answers with an account that the browser signs in with
 * itself: the sign-in service limits tries per address, and all of ours come from one.
 */
export type DemoDoor = {
  start(): Promise<DemoEntry>;
  /** For somebody in a copy: what they need to know of it. */
  mine(token: string): Promise<DemoMine>;
  as(token: string, person: DemoKey): Promise<DemoEntry>;
  friends(code: string): Promise<DemoFriends>;
  join(code: string, person: DemoKey): Promise<DemoEntry>;
};

/** `here`: the user ids of those who are in an office right now. */
export function demoDoor(copies: DemoCopies, verify: (token: string) => Promise<{ userId: string }>, here: (office: string) => ReadonlySet<string>): DemoDoor {
  const mine = async (token: string): Promise<Copy> => {
    const { userId } = await verify(token).catch(() => { throw new AskError(401, "sign in first"); });
    const copy = await copies.of(userId);
    if (!copy) throw new AskError(410, "this demo has ended");
    return copy;
  };
  const linked = async (code: string): Promise<Copy> => {
    const copy = await copies.byCode(code);
    if (!copy) throw new AskError(410, "this demo has ended");
    return copy;
  };
  const seats = (copy: Copy): DemoFriends => {
    const now = here(copy.office);
    return { endsAt: copy.endsAt.toISOString(), people: copy.people.map((p) => ({ key: p.key, name: p.name, here: now.has(p.id) })) };
  };
  const seat = (copy: Copy, key: DemoKey): DemoEntry => {
    const person = copy.people.find((p) => p.key === key);
    const entry = copies.enterAs(copy, key);
    if (!person || !entry) throw new AskError(404, "that person was removed from this office");
    if (here(copy.office).has(person.id)) throw new AskError(409, `somebody is here as ${person.name} already`);
    return entry;
  };
  return {
    async start() {
      const entry = await copies.open();
      if (!entry) throw new AskError(503, "every demo office is taken right now: try again in a few minutes");
      return entry;
    },
    async mine(token) {
      const copy = await mine(token);
      return { ...seats(copy), code: copy.code };
    },
    as: async (token, person) => seat(await mine(token), person),
    friends: async (code) => seats(await linked(code)),
    join: async (code, person) => seat(await linked(code), person),
  };
}
