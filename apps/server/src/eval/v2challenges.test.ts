/**
 * Separately labelled challenge battery (Phase 2 slice). Each case pairs a
 * separately-labelled question with scripted (injected) model outputs and
 * expectations. They never touch the frozen corpus or its held-out set.
 */
import { describe, expect, it } from "vitest";
import { buildCorpus } from "./corpus.js";
import { buildChallengeCases, runChallenge } from "./v2challenges.js";

const corpus = buildCorpus();
const cases = buildChallengeCases();

describe("V2 challenge battery (separately labelled, injected models)", () => {
  for (const item of cases) {
    it(`${item.id}: ${item.question}`, async () => {
      const run = await runChallenge(item, corpus);
      expect(run.kind).toBe(item.expect.kind);
      for (const need of item.expect.mustContain) {
        expect(run.answer).toContain(need);
      }
      for (const banned of item.expect.forbid) {
        expect(run.answer).not.toContain(banned);
      }
    });
  }
});
