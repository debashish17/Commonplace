// Start the existing Docker Cloud demo on demand. No local app or credentials.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { URL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const id = process.env.COMMONPLACE_SBX ?? "sbx_001m8gx71gkcpwdnhzr24mn3ezg";
if (!/^sbx_[a-z0-9]+$/.test(id)) throw new Error("Invalid Docker sandbox ID");
const host = id.slice(4) + ".sbx.sandboxes-cloud.docker.com";
const script = readFileSync(new URL("./cloud-demo.sh", import.meta.url), "utf8");
const result = spawnSync("sbx", [
  "--cloud", "exec", "-i", id, "bash", "-s", "--", host,
], {
  input: script.replaceAll("\r\n", "\n"),
  stdio: ["pipe", "inherit", "inherit"],
  timeout: 180000,
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const web = "https://5173-" + host;
const health = "https://2567-" + host + "/health";
for (let i = 0; i < 5; i++) {
  try {
    const [page, api] = await Promise.all([web, health].map(url =>
      fetch(url, { signal: AbortSignal.timeout(8000), redirect: "error" })));
    if (page.ok && api.ok && (await page.text()).includes('id="root"') && (await api.json()).ok) {
      console.log("Commonplace ready", web);
      process.exit(0);
    }
  } catch {
    // The existing Docker routes can take a few seconds to resume.
  }
  await delay(2000);
}
throw new Error("Internal checks passed but the existing public routes did not. Check sbx --cloud port ls " + id);
