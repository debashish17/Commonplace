import type { LlmClient } from "./llm.js";

/** For tests: a model that gives these answers in order, and keeps what it was asked. */
export function scripted(...answers: (object | string | Error | ((user: string) => object))[]): LlmClient & { asked: string[] } {
  const asked: string[] = [];
  return {
    name: "test:scripted",
    asked,
    async completeJson(_system, user, options) {
      asked.push(user);
      options?.onTokens?.({ input: 100, output: 10 });
      const next = answers.shift();
      if (next === undefined) throw new Error("no more answers");
      if (next instanceof Error) throw next;
      return typeof next === "string" ? next : JSON.stringify(typeof next === "function" ? next(user) : next);
    },
  };
}
