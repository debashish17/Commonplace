import postgres from "../apps/server/node_modules/postgres/src/index.js";
import { localSupabase } from "../apps/server/src/db/local.ts";
import fs from "node:fs/promises";

export default async function globalTeardown() {
  try {
    const raw = await fs.readFile("e2e/.persistent-workspace.json", "utf8");
    const { workspaceId } = JSON.parse(raw);
    if (!workspaceId) return;
    let databaseUrl: string;
    try {
      databaseUrl = localSupabase().databaseUrl;
    } catch {
      return;
    }
    const admin = postgres(databaseUrl, { max: 1 });
    try {
      await admin`DELETE FROM workspaces WHERE id = ${workspaceId}`;
      console.log(`[persistent-teardown] deleted ${workspaceId}`);
    } finally {
      await admin.end();
      await fs.unlink("e2e/.persistent-workspace.json").catch(() => {});
    }
  } catch {
    // no workspace file, nothing to clean
  }
}
