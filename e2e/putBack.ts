import { execFileSync } from "node:child_process";

/** After a run: put the local demo office back as its seed leaves it, for people and for `pnpm test`. */
export default function putBack(): void {
  try {
    execFileSync(process.execPath, ["apps/server/scripts/seed.mjs"], { stdio: "ignore" });
  } catch {
    // No local database: nothing was changed either.
  }
}
