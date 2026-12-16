// Unit checks for the benchmark statistics helpers. Run: node --test stats.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { percentile, summarise, poolSummaries, sumField, countBy, round } from "./stats.mjs";

test("percentile is nearest-rank and null on empty", () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([42], 99), 42);
  const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(percentile(xs, 50), 5);
  assert.equal(percentile(xs, 95), 10);
  assert.equal(percentile(xs, 0), 1);
  // Input order must not matter and the input array is not mutated.
  const shuffled = [10, 1, 5, 3];
  assert.equal(percentile(shuffled, 50), 3);
  assert.deepEqual(shuffled, [10, 1, 5, 3]);
});

test("summarise reports n/min/percentiles/max/mean and ignores non-finite", () => {
  assert.deepEqual(summarise([]), { n: 0, min: null, p50: null, p95: null, p99: null, max: null, mean: null });
  const s = summarise([10, 20, 30, Number.NaN, Number.POSITIVE_INFINITY]);
  assert.equal(s.n, 3);
  assert.equal(s.min, 10);
  assert.equal(s.max, 30);
  assert.equal(s.mean, 20);
  assert.equal(s.p50, 20);
});

test("poolSummaries concatenates shard arrays", () => {
  const s = poolSummaries([[1, 2], [100], null, [3]]);
  assert.equal(s.n, 4);
  assert.equal(s.max, 100);
  assert.equal(poolSummaries([]).n, 0);
});

test("sumField and countBy tolerate missing data", () => {
  assert.equal(sumField([{ a: 1 }, { a: 2 }, {}, null], "a"), 3);
  assert.deepEqual(countBy(["x", "y", "x"]), { x: 2, y: 1 });
  assert.deepEqual(countBy(undefined), {});
});

test("round keeps nulls null", () => {
  assert.equal(round(1.23456, 2), 1.23);
  assert.equal(round(null), null);
  assert.equal(round(Number.NaN), null);
});
