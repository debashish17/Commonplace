import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * How the seed and the database tests find Supabase (P2-C). Explicit env wins;
 * anything missing falls back to the local CLI (`supabase status -o env`), so
 * `pnpm db:seed` and the tests work on a bare checkout with local Supabase
 * running. Keys are never printed: failures name the variable, never a value.
 */

export interface LocalSupabase {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  databaseUrl: string;
}

const MISSING: Record<keyof LocalSupabase, string[]> = {
  supabaseUrl: ["SUPABASE_URL", "API_URL"],
  anonKey: ["SUPABASE_ANON_KEY", "ANON_KEY"],
  serviceRoleKey: ["SUPABASE_SERVICE_ROLE_KEY", "SERVICE_ROLE_KEY"],
  databaseUrl: ["DATABASE_URL", "DB_URL"],
};

function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
}

function cliEnv(): Record<string, string> {
  const root = repoRoot();
  const cli = resolve(root, "node_modules", "supabase", "dist", "supabase.js");
  if (!existsSync(cli)) {
    return {};
  }
  try {
    const out = execFileSync(process.execPath, [cli, "status", "-o", "env"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 60_000,
    });
    const found: Record<string, string> = {};
    for (const line of out.split("\n")) {
      const match = /^([A-Z_]+)="?(.*?)"?\r?$/.exec(line.trim());
      if (match?.[1] && match[2] !== undefined) {
        found[match[1]] = match[2];
      }
    }
    if (found["DATABASE_URL"] || found["DB_URL"]) return found;
  } catch {
    // fall through to try plain status
  }
  // Fallback for environments where `supabase status -o env` fails (e.g. cloud sandbox with supabase_db_meta-virtual)
  try {
    const out2 = execFileSync(process.execPath, [cli, "status"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 60_000,
    });
    const found: Record<string, string> = {};
    // Parse the table output: look for "Database" URL line
    const dbMatch = /URL\s*│\s*(postgresql:\/\/[^ \n]+)/.exec(out2);
    if (dbMatch?.[1]) {
      found["DATABASE_URL"] = dbMatch[1].trim();
    }
    const urlMatch = /Project URL\s*│\s*(http:\/\/[^ \n]+)/.exec(out2);
    if (urlMatch?.[1]) {
      found["SUPABASE_URL"] = urlMatch[1].trim();
      found["API_URL"] = urlMatch[1].trim();
    }
    const anonMatch = /Publishable\s*│\s*(sb_publishable_[^ \n]+)/.exec(out2);
    if (anonMatch?.[1]) {
      found["SUPABASE_ANON_KEY"] = anonMatch[1].trim();
      found["ANON_KEY"] = anonMatch[1].trim();
    }
    const serviceMatch = /Secret\s*│\s*(sb_secret_[^ \n]+)/.exec(out2);
    if (serviceMatch?.[1]) {
      found["SUPABASE_SERVICE_ROLE_KEY"] = serviceMatch[1].trim();
      found["SERVICE_ROLE_KEY"] = serviceMatch[1].trim();
    }
    return found;
  } catch {
    return {};
  }
}

export function localSupabase(): LocalSupabase {
  const fromCli = cliEnv();
  const pick = (names: string[]): string => {
    for (const name of names) {
      const value = process.env[name] ?? fromCli[name];
      if (value) {
        return value;
      }
    }
    return "";
  };
  const resolved: LocalSupabase = {
    supabaseUrl: pick(MISSING.supabaseUrl),
    anonKey: pick(MISSING.anonKey),
    serviceRoleKey: pick(MISSING.serviceRoleKey),
    databaseUrl: pick(MISSING.databaseUrl),
  };
  const missing = (Object.keys(resolved) as (keyof LocalSupabase)[]).filter(
    (key) => !resolved[key],
  );
  if (missing.length > 0) {
    const names = missing.flatMap((key) => MISSING[key]).join(", ");
    throw new Error(
      `local Supabase is not configured (missing ${names}): start it with \`pnpm db:start\` or export the variables (see .env.example)`,
    );
  }
  return resolved;
}
