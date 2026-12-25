/** What the AI is used for: one row per request on the server, a report for admins. */
export type AiFeature = "ask" | "agent" | "meeting" | "summary";
export const AI_FEATURE_LABEL: Record<AiFeature, string> = { ask: "Ask the office", agent: "Ada", meeting: "Meeting notes", summary: "Page summaries" };

export type AiUsageRow = { name: string; requests: number; tokens: number; cost: number | null };
export type AiUsageReport = {
  days: number;
  /** The model's name, or null when the office runs offline. */
  model: string | null;
  limits: { officeTokensPerDay: number; personRequestsPerDay: number };
  total: {
    requests: number; calls: number; inputTokens: number; outputTokens: number;
    /** US dollars, or null when no price is set. */
    cost: number | null;
    /** Requests the model failed, answered by the offline version. */
    fallbacks: number;
    /** Requests past a daily limit, answered by the offline version. */
    limited: number;
    p50Ms: number | null; p95Ms: number | null;
  };
  byFeature: AiUsageRow[];
  byPerson: AiUsageRow[];
};
