import { describe, expect, it } from "vitest";
import { FIXTURE, isFixture, type LlmClient } from "./llm.js";
import { AiMeter, demoLimitsFromEnv, limitsFromEnv, pricesFromEnv } from "./usage.js";

const model: LlmClient = {
  name: "test:model",
  completeJson: async (_s, _u, options) => {
    options?.onTokens?.({ input: 80, output: 20 });
    return "{}";
  },
};
const ask = async (llm: LlmClient) => {
  if (isFixture(llm)) return { by: "fixture" as const };
  await llm.completeJson("s", "u");
  return { by: "model" as const };
};

describe("AiMeter", () => {
  it("answers offline once the office's tokens for the day are used, and again the next day", async () => {
    let today = "2027-01-04";
    const meter = new AiMeter(null, model, { officeTokensPerDay: 200, personRequestsPerDay: 99 }, () => today);
    const once = async () => meter.use("ann", "ask", ask, (o) => o.by);
    expect(await once()).toEqual({ out: { by: "model" }, limited: false });
    expect((await once()).limited).toBe(false);
    expect(await once()).toEqual({ out: { by: "fixture" }, limited: true }); // 200 used
    today = "2027-01-05";
    expect((await once()).limited).toBe(false);
  });

  it("gives the visitors of the demo an allowance of their own, and never the team's", async () => {
    const limits = { officeTokensPerDay: 300, personRequestsPerDay: 99, demo: { tokensPerDay: 300, tokensPerCopy: 200 } };
    const meter = new AiMeter(null, model, limits, () => "2027-01-04");
    const limited = async (id: string, demo: boolean) => (await meter.use(id, "ask", ask, (o) => o.by, { id, demo })).limited;
    expect([await limited("copy-1", true), await limited("copy-1", true), await limited("copy-1", true)]).toEqual([false, false, true]); // its own 200 are used
    expect([await limited("copy-2", true), await limited("copy-2", true)]).toEqual([false, true]); // the demos' 300 are
    expect([await limited("team", false), await limited("team", false), await limited("team", false), await limited("team", false)]).toEqual([false, false, false, true]);
    expect([meter.allowance({ id: "copy-3", demo: true }), meter.allowance({ id: "team", demo: false })]).toEqual([200, 300]);
    expect(demoLimitsFromEnv({ AI_DEMO_TOKENS_PER_DAY: "0" })).toEqual({ tokensPerDay: 0, tokensPerCopy: 80_000 });
  });

  it("limits one person without limiting the others", async () => {
    const meter = new AiMeter(null, model, { officeTokensPerDay: 1e9, personRequestsPerDay: 1 }, () => "2027-01-04");
    const as = async (who: string) => (await meter.use(who, "ask", ask, (o) => o.by)).limited;
    expect([await as("ann"), await as("ann"), await as("bob")]).toEqual([false, true, false]);
  });

  it("counts only requests the model was needed for", async () => {
    const meter = new AiMeter(null, model, { officeTokensPerDay: 1e9, personRequestsPerDay: 1 }, () => "2027-01-04");
    const kept = () => meter.use("ann", "summary", async () => ({ by: "model" as const }), (o) => o.by); // read back, no call
    for (let i = 0; i < 5; i += 1) expect((await kept()).limited).toBe(false);
    expect((await meter.use("ann", "ask", ask, (o) => o.by)).limited).toBe(false);
    expect((await meter.use("ann", "ask", ask, (o) => o.by)).limited).toBe(true);
  });

  it("never limits the offline version, and reads its settings from env", async () => {
    const meter = new AiMeter(null, FIXTURE, { officeTokensPerDay: 0, personRequestsPerDay: 0 }, () => "2027-01-04");
    expect((await meter.use("ann", "ask", ask, (o) => o.by)).limited).toBe(false);
    expect(limitsFromEnv({ AI_TOKENS_PER_DAY: "5000" })).toEqual({ officeTokensPerDay: 5000, personRequestsPerDay: 200 });
    expect(pricesFromEnv({})).toBeNull();
    expect(pricesFromEnv({ LLM_PRICE_INPUT: "1", LLM_PRICE_OUTPUT: "4" })).toEqual({ input: 1, output: 4 });
  });
});
