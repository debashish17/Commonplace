// Pure statistics helpers for the Phase 4 benchmark harness (V2-4A.1).
// No I/O: load-clients.mjs, run-scenario.mjs and ai-fixture.mjs share these so
// every artifact uses the same percentile definitions (nearest-rank).

/** Nearest-rank percentile: p in [0,100]; empty input -> null. */
export function percentile(values, p) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  const idx = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[idx];
}

/** {n,min,p50,p95,p99,max,mean} for a numeric array; n=0 -> all null except n. */
export function summarise(values) {
  const xs = (values ?? []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (xs.length === 0) {
    return { n: 0, min: null, p50: null, p95: null, p99: null, max: null, mean: null };
  }
  const sum = xs.reduce((a, b) => a + b, 0);
  return {
    n: xs.length,
    min: Math.min(...xs),
    p50: percentile(xs, 50),
    p95: percentile(xs, 95),
    p99: percentile(xs, 99),
    max: Math.max(...xs),
    mean: sum / xs.length,
  };
}

/** Pooled summary across shards: concatenate the raw arrays each shard kept. */
export function poolSummaries(arrays) {
  const all = [];
  for (const a of arrays ?? []) {
    if (Array.isArray(a)) all.push(...a);
  }
  return summarise(all);
}

/** Sum a numeric field over shard/result objects (missing counts as 0). */
export function sumField(objects, field) {
  return (objects ?? []).reduce((acc, o) => acc + (typeof o?.[field] === "number" ? o[field] : 0), 0);
}

/** Count occurrences of each key in a list of strings. */
export function countBy(values) {
  const out = {};
  for (const v of values ?? []) {
    const key = String(v);
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** Round to `places` decimals (or return null). Keeps artifacts readable. */
export function round(value, places = 3) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const f = 10 ** places;
  return Math.round(value * f) / f;
}
