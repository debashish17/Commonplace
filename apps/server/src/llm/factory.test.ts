import { describe, expect, it } from "vitest";
import { FixtureLlm } from "./fixture.js";
import { MetaLlm } from "./meta.js";
import { createLlm } from "./factory.js";

const EMBER_COMPLETED = JSON.stringify({
  status: "completed",
  output: [{ type: "message", content: [{ type: "output_text", text: "{}" }] }],
  usage: { input_tokens: 1, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 } },
});

describe("createLlm", () => {
  it("uses FixtureLlm with no key", () => {
    expect(createLlm({})).toBeInstanceOf(FixtureLlm);
    expect(createLlm({ apiKey: "" })).toBeInstanceOf(FixtureLlm);
    expect(createLlm({ transport: "responses" })).toBeInstanceOf(FixtureLlm);
  });

  it("uses the Meta adapter when a key is configured", () => {
    const llm = createLlm({
      apiKey: "test-key",
      baseURL: "https://api.meta.ai/v1",
      model: "muse-spark-1.3",
    });
    expect(llm).toBeInstanceOf(MetaLlm);
  });

  it("selects Chat Completions for existing Spark configs and Responses for Ember models", () => {
    const spark = createLlm({ apiKey: "k", model: "muse-spark-1.3" }) as MetaLlm;
    expect(spark.transport).toBe("chat_completions");
    const sparkContributor = createLlm({ apiKey: "k", model: "muse-spark-1.3-contributor" }) as MetaLlm;
    expect(sparkContributor.transport).toBe("chat_completions");
    const ember = createLlm({ apiKey: "k", model: "muse-ember-1.1" }) as MetaLlm;
    expect(ember.transport).toBe("responses");
  });

  it("lets an explicit transport override the model-derived default both ways", () => {
    const forced = createLlm({ apiKey: "k", model: "muse-spark-1.3", transport: "responses" }) as MetaLlm;
    expect(forced.transport).toBe("responses");
    const unforced = createLlm({ apiKey: "k", model: "muse-ember-1.1", transport: "chat_completions" }) as MetaLlm;
    expect(unforced.transport).toBe("chat_completions");
  });

  it("defaults Ember Responses reasoning effort to max (owner curl) unless overridden", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchStub: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(EMBER_COMPLETED, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const ember = createLlm({ apiKey: "k", model: "muse-ember-1.1", fetch: fetchStub }) as MetaLlm;
    await ember.extractMeeting("Maya: hi", { zoneId: "acme_room" });
    expect(bodies[0]["reasoning"]).toEqual({ effort: "max" });

    const overridden = createLlm({
      apiKey: "k",
      model: "muse-ember-1.1",
      reasoningEffort: "low",
      fetch: fetchStub,
    }) as MetaLlm;
    await overridden.extractMeeting("Maya: hi", { zoneId: "acme_room" });
    expect(bodies[1]["reasoning"]).toEqual({ effort: "low" });
  });
});
