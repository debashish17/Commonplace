import { defineConfig } from "vitest/config";

// The database tests share one local database (seeded demo office): run test files one at a
// time so one file's temporary rows (a meeting, a change) never show up in another's results.
export default defineConfig({
  test: { fileParallelism: false },
});
