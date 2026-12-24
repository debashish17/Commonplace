import type postgres from "postgres";
import type { AiFeature, AiUsageReport } from "@office/shared";
import { happenedOn, officeToday } from "../clock.js";
import { FIXTURE, isFixture, metered, type LlmClient } from "./llm.js";

/**
 * What the AI is used for, and how much of it (docs/rethink/REVIEW.md, AI gap 7). Every request
 * goes through `use`: it counts calls, tokens and time, keeps one row per request (never its
 * text), and past a daily limit answers with the offline version instead of the model, so a
 * public demo cannot run up a bill.
 */
export type AiLimits = {
  /** Input and output tokens for the whole office in a day. */
  officeTokensPerDay: number;
  /** Model requests one person may make in a day. */
  personRequestsPerDay: number;
};

export function limitsFromEnv(env: NodeJS.ProcessEnv = process.env): AiLimits {
  const num = (value: string | undefined, fallback: number) => {
    const n = Number(value?.trim() || NaN);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return { officeTokensPerDay: num(env.AI_TOKENS_PER_DAY, 1_000_000), personRequestsPerDay: num(env.AI_REQUESTS_PER_PERSON, 200) };
}

export type AiPrices = { input: number; output: number } | null;
/** US dollars per million tokens, when the owner sets them; the server knows no price itself. */
export function pricesFromEnv(env: NodeJS.ProcessEnv = process.env): AiPrices {
  const input = Number(env.LLM_PRICE_INPUT?.trim() || NaN);
  const output = Number(env.LLM_PRICE_OUTPUT?.trim() || NaN);
  return Number.isFinite(input) && Number.isFinite(output) ? { input, output } : null;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export class AiMeter {
  private day = "";
  private tokens = 0;
  private readonly requests = new Map<string, number>();

  constructor(
    private readonly sql: postgres.Sql | null,
    readonly llm: LlmClient,
    private readonly limits: AiLimits = limitsFromEnv(),
    private readonly today: () => string = officeToday,
  ) {}

  /** Run `work` with the model, or with the offline version once a limit is reached. */
  async use<T>(personId: string | null, feature: AiFeature, work: (llm: LlmClient) => Promise<T>, by: (out: T) => "model" | "fixture"): Promise<{ out: T; limited: boolean }> {
    if (isFixture(this.llm)) return { out: await work(this.llm), limited: false };
    await this.newDay();
    const mine = personId ? this.requests.get(personId) ?? 0 : 0;
    if (this.tokens >= this.limits.officeTokensPerDay || mine >= this.limits.personRequestsPerDay) {
      const out = await work(FIXTURE);
      await this.keep(personId, feature, "over_budget", { calls: 0, inputTokens: 0, outputTokens: 0 }, 0);
      return { out, limited: true };
    }
    if (personId) this.requests.set(personId, mine + 1);
    const m = metered(this.llm);
    const start = performance.now();
    let outcome: "model" | "fallback" = "fallback";
    try {
      const out = await work(m.llm);
      if (by(out) === "model") outcome = "model";
      return { out, limited: false };
    } finally {
      this.tokens += m.usage.inputTokens + m.usage.outputTokens;
      // Answered without the model (a summary kept from before, nothing found): it costs no request.
      if (personId && !m.usage.calls) this.requests.set(personId, Math.max(0, (this.requests.get(personId) ?? 1) - 1));
      if (m.usage.calls) await this.keep(personId, feature, outcome, m.usage, Math.round(performance.now() - start));
    }
  }

  /** At the first request of a day (or after a restart), read what was already used today. */
  private async newDay(): Promise<void> {
    const today = this.today();
    if (this.day === today) return;
    this.day = today;
    this.tokens = 0;
    this.requests.clear();
    if (!this.sql) return;
    const rows = await this.sql`select at, person_id, input_tokens + output_tokens as tokens, calls from public.ai_usage where at > now() - interval '26 hours'`.catch(() => []);
    for (const r of rows) {
      if (happenedOn(r.at) !== today) continue;
      this.tokens += Number(r.tokens);
      if (r.person_id && Number(r.calls) > 0) this.requests.set(r.person_id, (this.requests.get(r.person_id) ?? 0) + 1);
    }
  }

  private async keep(personId: string | null, feature: AiFeature, outcome: string, u: { calls: number; inputTokens: number; outputTokens: number }, ms: number): Promise<void> {
    if (!this.sql) return;
    const who = personId && UUID.test(personId) ? personId : null;
    await this.sql`insert into public.ai_usage (person_id, feature, model, outcome, calls, input_tokens, output_tokens, ms)
      values (${who}, ${feature}, ${this.llm.name}, ${outcome}, ${u.calls}, ${u.inputTokens}, ${u.outputTokens}, ${ms})`.catch(() => undefined);
  }
}

/** The last `days` days for Admin: totals, by feature and by person. */
export async function usageReport(sql: postgres.Sql, llm: LlmClient, limits: AiLimits, prices: AiPrices, days = 30): Promise<AiUsageReport> {
  const since = sql`at > now() - make_interval(days => ${days})`;
  const [total] = await sql`
    select count(*)::int as requests, coalesce(sum(calls), 0)::int as calls, coalesce(sum(input_tokens), 0)::bigint as input, coalesce(sum(output_tokens), 0)::bigint as output,
      count(*) filter (where outcome = 'fallback')::int as fallbacks, count(*) filter (where outcome = 'over_budget')::int as limited,
      percentile_cont(0.5) within group (order by ms) filter (where calls > 0) as p50, percentile_cont(0.95) within group (order by ms) filter (where calls > 0) as p95
    from public.ai_usage where ${since}`;
  const cost = (input: number, output: number) => (prices ? (input * prices.input + output * prices.output) / 1_000_000 : null);
  const group = async (by: "feature" | "person") => (await sql`
    select ${by === "feature" ? sql`u.feature` : sql`coalesce(p.name, 'The office')`} as name, count(*)::int as requests, sum(u.input_tokens)::bigint as input, sum(u.output_tokens)::bigint as output
    from public.ai_usage u left join public.people p on p.id = u.person_id where u.at > now() - make_interval(days => ${days})
    group by 1 order by 3 desc nulls last limit 50`)
    .map((r) => ({ name: r.name as string, requests: r.requests as number, tokens: Number(r.input) + Number(r.output), cost: cost(Number(r.input), Number(r.output)) }));
  return {
    days,
    model: isFixture(llm) ? null : llm.name.replace(/^[^:]*:/, ""),
    limits: { officeTokensPerDay: limits.officeTokensPerDay, personRequestsPerDay: limits.personRequestsPerDay },
    total: {
      requests: total.requests, calls: total.calls, inputTokens: Number(total.input), outputTokens: Number(total.output), cost: cost(Number(total.input), Number(total.output)),
      fallbacks: total.fallbacks, limited: total.limited,
      p50Ms: total.p50 === null ? null : Math.round(Number(total.p50)), p95Ms: total.p95 === null ? null : Math.round(Number(total.p95)),
    },
    byFeature: await group("feature"),
    byPerson: await group("person"),
  };
}
