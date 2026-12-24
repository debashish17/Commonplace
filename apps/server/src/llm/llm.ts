/**
 * The one way the server talks to a language model (AGENTS.md section 6). Providers are
 * switchable in config (Q22, Q38): `fixture` (offline and deterministic, for tests and the demo)
 * or any OpenAI-compatible endpoint. Keys, prompts and their records are never logged.
 */
export interface LlmClient {
  /** "fixture", or "<provider>:<model>" (shown on /health). */
  readonly name: string;
  /** One JSON object as text, or a thrown error. The fixture has no model and never calls this. */
  completeJson(system: string, user: string): Promise<string>;
}

export const FIXTURE: LlmClient = {
  name: "fixture",
  completeJson: () => Promise.reject(new Error("the fixture has no model")),
};

/** The slice of a Zod schema this module needs (the schemas live in @office/shared). */
export type Schema<T> = {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
};

export type Structured<T> = { value: T; by: "model" | "fixture"; note?: string };

/**
 * Ask for a value of `schema`. Every answer is validated; on failure it retries once with the
 * validation error, then falls back to the deterministic `fixture` (never a guess).
 */
export async function structured<T>(llm: LlmClient, request: {
  system: string;
  user: string;
  schema: Schema<T>;
  fixture: () => T;
}): Promise<Structured<T>> {
  if (llm === FIXTURE || llm.name === "fixture") return { value: request.fixture(), by: "fixture" };
  let user = request.user;
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const text = await llm.completeJson(request.system, user);
      const parsed = request.schema.safeParse(JSON.parse(stripFences(text)));
      if (parsed.success) return { value: parsed.data, by: "model" };
      problem = parsed.error.issues.slice(0, 5).map((i) => `${i.path.map(String).join(".")}: ${i.message}`).join("; ");
    } catch (e) {
      problem = e instanceof SyntaxError ? "the answer was not valid JSON" : "the model call failed";
    }
    user = `${request.user}\n\nYour previous answer was rejected (${problem}). Answer again with JSON that follows the schema exactly.`;
  }
  return { value: request.fixture(), by: "fixture", note: `model answer rejected: ${problem}` };
}

function stripFences(text: string): string {
  const t = text.trim();
  return t.startsWith("```") ? t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "") : t;
}
