/** Writes the frozen V2-0B benchmark artifacts (local only; synthetic data). */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildCorpus, buildManifest, buildQuestionSet } from "./corpus.js";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const outDir = resolve(root, "docs/benchmarks/v2");
mkdirSync(outDir, { recursive: true });

const corpus = buildCorpus();
const { questions, labels } = buildQuestionSet(corpus);
const manifest = buildManifest(corpus);

writeFileSync(resolve(outDir, "corpus.json"), JSON.stringify(corpus, null, 2) + "\n");
writeFileSync(resolve(outDir, "questions.json"), JSON.stringify(questions, null, 2) + "\n");
writeFileSync(resolve(outDir, "labels.json"), JSON.stringify(labels, null, 2) + "\n");
writeFileSync(resolve(outDir, "corpus-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote eval corpus: ${corpus.meetings.length} meetings, ${questions.length} questions, hash ${manifest.corpusHash}.`);
