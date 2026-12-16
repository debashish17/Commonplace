// Dependency-free inventory: node --experimental-strip-types scripts/v2-baseline/inventory.ts
// Deliberately never reads environment files, credentials, remote URLs or host/user names.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, totalmem, arch } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const git = (...args: string[]): string => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', timeout: 15_000, windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
}).trim();
const hash = (path: string): string => createHash('sha256')
  .update(readFileSync(resolve(root, path))).digest('hex');
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  packageManager: string;
};
const snapshot = {
  capturedAt: new Date().toISOString(),
  sourceCommit: git('rev-parse', 'HEAD'),
  branch: git('branch', '--show-current'),
  baselineTag: git('rev-parse', 'v2-baseline-d6ed27f'),
  workingTree: git('status', '--short').split('\n').filter(Boolean),
  node: process.version,
  declaredPackageManager: manifest.packageManager,
  lockfileSha256: hash('pnpm-lock.yaml'),
  originalDemoSha256: hash('e2e/demo.spec.ts'),
  machine: {
    platform: platform(), release: release(), arch: arch(),
    cpu: cpus()[0]?.model ?? 'unknown', logicalCpus: cpus().length,
    memoryBytes: totalmem(),
  },
  runtimeChecks: 'not measured by this inventory',
};
const output = resolve(root, 'docs/benchmarks/v2/environment.json');
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(snapshot, null, 2) + '\n');
console.log('Wrote docs/benchmarks/v2/environment.json (metadata only; no runtime pass claimed).');
