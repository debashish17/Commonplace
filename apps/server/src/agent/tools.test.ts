import { describe, expect, it } from "vitest";
import { addSources, cited, matchClients, unmarked, type Ctx } from "./tools.js";

const clients = [{ name: "Acme Co" }, { name: "Acme Labs" }, { name: "Globex" }];

describe("which client was meant (REVIEW.md R7)", () => {
  it("takes an exact name, and gives every client a shorter name could mean", () => {
    const names = (said: string) => matchClients(clients, said).map((c) => c.name);
    expect(names("acme co")).toEqual(["Acme Co"]);
    expect(names("Acme")).toEqual(["Acme Co", "Acme Labs"]);
    expect(names("Draft a follow-up to Globex's CEO")).toEqual(["Globex"]);
    expect(names("the acmeology team")).toEqual([]);
    // A whole name in a sentence is enough, though another client starts the same way.
    expect(names("Draft an update for Acme Labs about the deadline")).toEqual(["Acme Labs"]);
    expect(names("Write to Acme Co and to Globex")).toEqual(["Acme Co", "Globex"]);
    expect(matchClients([{ name: "Acme" }, { name: "Acme Labs" }], "a mail to Acme Labs").map((c) => c.name)).toEqual(["Acme Labs"]);
    expect(names("")).toEqual([]);
  });
});

describe("Ada's citations", () => {
  it("keeps only numbers her tools gave, renumbered in order of use", () => {
    const ctx = { retrieved: [] as unknown[] } as Ctx;
    const src = (refId: string) => ({ kind: "task" as const, refId, clientId: null, title: refId, text: refId });
    expect(addSources(ctx, [src("a"), src("b")]).map((s) => s.n)).toEqual([1, 2]);
    expect(addSources(ctx, [src("b"), src("c")]).map((s) => s.n)).toEqual([2, 3]); // the same record keeps its number
    const out = cited(ctx, "C is late [3], and so is A [1, 9]. Made up [7].");
    expect(out.reply).toBe("C is late [1], and so is A [2]. Made up.");
    expect(out.sources.map((s) => [s.n, s.refId])).toEqual([[1, "c"], [2, "a"]]);
  });

  it("stay out of what the client reads", () => {
    const draft = { title: "Update [1]", body: "Hi Ruth,\n- Security check: due 12 Feb 2027 [3].\n- Meter data: blocked [4][5], see page [2, 7]\n[your name]" };
    expect(unmarked(draft)).toEqual({ title: "Update", body: "Hi Ruth,\n- Security check: due 12 Feb 2027.\n- Meter data: blocked, see page\n[your name]" });
  });
});
