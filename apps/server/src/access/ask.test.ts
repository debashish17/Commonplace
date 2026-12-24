import { afterAll, describe, expect, it } from "vitest";
import { NO_RECORD } from "@office/shared";
import { askOffice } from "../ask/pipeline.js";
import { hashEmbedder } from "../ask/embed.js";
import { FIXTURE, type LlmClient } from "../llm/llm.js";
import { demo, seeded, sql } from "./testDb.js";

/**
 * M6 against the local database: answers come only from records the asker may see, every claim
 * is cited, and with nothing relevant the answer is "no record". Skipped without the database.
 */
afterAll(async () => {
  await sql?.end();
});

const deps = () => ({ sql: sql!, llm: FIXTURE, embedder: hashEmbedder(), today: () => "2026-12-24" });

describe.runIf(seeded)("ask the office (seeded demo office)", () => {
  it("answers 'What did we promise Acme?' with Acme's promises, each cited", async () => {
    const out = await askOffice(deps(), demo.member.id, "What did we promise Acme?");
    expect(out.none).toBe(false);
    expect(out.claims.map((c) => c.text).join(" ")).toContain("Send the launch plan by 10 Jan");
    expect(out.claims.every((c) => c.sources.length > 0)).toBe(true);
    // Both Acme promises, plus any Acme timeline line about one; nothing about another client.
    const acme = (await sql!`select id from public.clients where name = 'Acme Co'`)[0].id;
    const promises = await sql!`select id from public.promises where client_id = ${acme}`;
    expect(promises.every((p) => out.sources.some((s) => s.refId === p.id))).toBe(true);
    expect(out.sources.every((s) => s.clientId === acme && (s.kind === "promise" || s.kind === "timeline"))).toBe(true);
  });

  it("says it has no record of Acme's CEO (Globex has one; Acme's contact is not a CEO)", async () => {
    const out = await askOffice(deps(), demo.admin.id, "Who is Acme's CEO?");
    expect(out).toMatchObject({ none: true, claims: [], sources: [] });
    expect(NO_RECORD).toBe("I don't have a record of that.");
  });

  it("never retrieves what the asker may not see", async () => {
    const asked = (who: string) => askOffice(deps(), demo[who].id, "Who is Globex's CEO?");
    expect((await asked("admin")).claims.map((c) => c.text).join(" ")).toContain("Lena Hoffmann");
    expect((await asked("member")).none).toBe(true); // Globex is private; Priya is not on its team
    expect((await asked("guest")).none).toBe(true); // guests see no records
  });

  it("drops a model's claims that cite records it was not given", async () => {
    const liar: LlmClient = { name: "test-model", completeJson: async () => JSON.stringify({ none: false, claims: [{ text: "Acme's CEO is Jane", sources: [99] }] }) };
    const out = await askOffice({ ...deps(), llm: liar }, demo.admin.id, "Who is Acme's CEO?");
    expect(out).toMatchObject({ none: true, by: "model" });
  });
});

describe.skipIf(seeded)("ask the office", () => {
  it.skip("needs the local database: pnpm db:start && pnpm db:reset", () => {});
});
