import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.js";

describe("loadEnv", () => {
  it("boots a bare checkout on the local defaults", () => {
    const env = loadEnv({});
    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(2567);
    expect(env.AUTH_MODE).toBe("dev");
    expect(env.LLM_BASE_URL).toBe("https://api.meta.ai/v1");
    expect(env.LLM_MODEL).toBe("muse-spark-1.3");
    expect(env.LLM_TRANSPORT).toBe("");
    expect(env.LLM_REASONING_EFFORT).toBe("");
  });

  it("treats an empty string as unset", () => {
    const env = loadEnv({ PORT: "", AUTH_MODE: "", LLM_API_KEY: "" });
    expect(env.PORT).toBe(2567);
    expect(env.AUTH_MODE).toBe("dev");
    expect(env.LLM_API_KEY).toBe("");
  });

  it("names the bad variable, never its value", () => {
    expect(() => loadEnv({ AUTH_MODE: "magic" })).toThrow("AUTH_MODE");
    expect(() => loadEnv({ AUTH_MODE: "magic" })).not.toThrow("magic");
    expect(() => loadEnv({ PORT: "eighty" })).toThrow("PORT");
    expect(() => loadEnv({ LLM_BASE_URL: "not a url" })).toThrow("LLM_BASE_URL");
    expect(() => loadEnv({ LLM_TRANSPORT: "magic" })).toThrow("LLM_TRANSPORT");
    expect(() => loadEnv({ LLM_TRANSPORT: "magic" })).not.toThrow("magic");
    expect(() => loadEnv({ LLM_REASONING_EFFORT: "magic" })).toThrow("LLM_REASONING_EFFORT");
    expect(() => loadEnv({ LLM_REASONING_EFFORT: "magic" })).not.toThrow("magic");
  });

  it("accepts the Ember Responses configuration", () => {
    const env = loadEnv({
      LLM_MODEL: "muse-ember-1.1",
      LLM_TRANSPORT: "responses",
      LLM_REASONING_EFFORT: "max",
    });
    expect(env.LLM_MODEL).toBe("muse-ember-1.1");
    expect(env.LLM_TRANSPORT).toBe("responses");
    expect(env.LLM_REASONING_EFFORT).toBe("max");
  });

  it("refuses AUTH_MODE=dev in production", () => {
    expect(() => loadEnv({ NODE_ENV: "production", AUTH_MODE: "dev" })).toThrow("AUTH_MODE");
    expect(loadEnv({ NODE_ENV: "production", AUTH_MODE: "supabase" }).AUTH_MODE).toBe(
      "supabase",
    );
  });
});
