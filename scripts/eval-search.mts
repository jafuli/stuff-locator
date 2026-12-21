// npm run eval:search — how well Find ranks, measured with the app's own code.
//
// Runs the August spike's household and queries (scripts/eval-search/fixture.ts)
// through the real src/lib/search pipeline, in Node: the same model id, pinned
// commit, dtype and pooling as the embedding worker (embedding-protocol.ts),
// the same two strings per item and max(bare, enriched) scoring (rank.ts), the
// same lexical tiers (lexical.ts), and the same RRF fusion and 5-row shortlist
// (find.ts, which the Stuff screen calls too). Nothing here re-implements a
// ranking rule; if one changes in src/, this measures the change.
//
// Three conditions, each over all 20 queries and over the 14 that share no word
// with their target:
//   semantic  the model's order alone (what fusion gets from the model)
//   lexical   the letters alone: what Find shows while the model is loading,
//             skipped or failed
//   fused     what Find shows once the model is ready
//
// Plus timings, in Node on this machine (not a browser; see
// scripts/eval-search/browser.mts for Chromium): model download size, cold
// load (empty cache), warm load, and per-query embedding time after a warm-up.
//
// Downloads the model (~23 MB) from the Hugging Face Hub for the cold load, so
// it is not part of CI. Flags:
//   --model <id>        another Hub model (default: the app's MODEL_ID)
//   --revision <sha>    its commit (default: MODEL_REVISION for the app's model, else "main")
//   --dtype <dtype>     its weights (default: the app's MODEL_DTYPE, "q8")
//   --no-cold           skip the cold load; reuse node_modules/.cache/eval-search
//   --rounds <n>        timed passes over the 20 queries (default 5)
//
// TypeScript, run by Node's type stripping; scripts/resolve-ts.mjs
// lets Node resolve src/'s bundler-style imports.
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  EMBED_OPTIONS,
  MODEL_DTYPE,
  MODEL_ID,
  MODEL_REVISION,
  pinnedRemotePathTemplate,
} from "../src/lib/search/embedding-protocol";
import {
  agreedTopOf,
  findResults,
  lexicalDocumentOf,
  searchDocumentOf,
  SHORTLIST_SIZE,
  type FindItem,
} from "../src/lib/search/find";
import { MIN_SEMANTIC_QUERY_LENGTH } from "../src/lib/search/query";
import { fuseRankings, semanticRanking, type FusedResult, type ItemVectors } from "../src/lib/search/rank";
import { lexicalRank } from "../src/lib/search/lexical";
import { showClosest } from "../src/lib/search/result-states";
import { ITEMS, QUERIES, QUERIES_SHARING_A_WORD, placesOf, type FixtureQuery } from "./eval-search/fixture";

const SCRIPT = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SCRIPT), "..");
const PERSISTENT_CACHE = path.join(ROOT, "node_modules/.cache/eval-search");
const WARMUP_EMBEDS = 10;

const { values: flags } = parseArgs({
  options: {
    model: { type: "string", default: MODEL_ID },
    revision: { type: "string" },
    dtype: { type: "string", default: MODEL_DTYPE },
    "no-cold": { type: "boolean", default: false },
    rounds: { type: "string", default: "5" },
    // Internal: load the model once in a fresh process and report the time.
    "load-only": { type: "string" },
  },
});
const model = flags.model;
const revision = flags.revision ?? (model === MODEL_ID ? MODEL_REVISION : "main");
const dtype = flags.dtype;
const rounds = Number.parseInt(flags.rounds, 10);

type Extractor = (texts: string[], options: typeof EMBED_OPTIONS) => Promise<{ tolist(): number[][] }>;

/** Import transformers.js and build the extractor exactly as the worker does, minus the browser-only wasm paths. */
async function loadExtractor(cacheDir: string): Promise<{ extractor: Extractor; importMs: number; loadMs: number }> {
  const started = performance.now();
  const { env, pipeline } = await import("@huggingface/transformers");
  const imported = performance.now();
  env.allowLocalModels = false;
  env.remotePathTemplate = pinnedRemotePathTemplate(revision);
  env.cacheDir = cacheDir;
  const extractor = (await pipeline("feature-extraction", model, {
    revision,
    dtype: dtype as typeof MODEL_DTYPE,
  })) as unknown as Extractor;
  const ready = performance.now();
  return { extractor, importMs: imported - started, loadMs: ready - started };
}

async function embed(extractor: Extractor, texts: string[]): Promise<Float32Array[]> {
  const output = await extractor(texts, EMBED_OPTIONS);
  return output.tolist().map((row) => Float32Array.from(row));
}

if (flags["load-only"] !== undefined) {
  const { importMs, loadMs } = await loadExtractor(flags["load-only"]);
  process.stdout.write(JSON.stringify({ importMs, loadMs }));
  process.exit(0);
}

/** Load in a separate process, so nothing is warm in memory: only the disk cache differs between cold and warm. */
function loadInFreshProcess(cacheDir: string): { importMs: number; loadMs: number } {
  const args = [...process.execArgv, SCRIPT, "--model", model, "--revision", revision, "--dtype", dtype];
  const out = execFileSync(process.execPath, [...args, "--load-only", cacheDir], { encoding: "utf8" });
  return JSON.parse(out) as { importMs: number; loadMs: number };
}

async function filesUnder(dir: string): Promise<{ file: string; bytes: number }[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  return Promise.all(
    files.map(async (entry) => {
      const full = path.join(entry.parentPath, entry.name);
      return { file: path.relative(dir, full), bytes: (await stat(full)).size };
    }),
  );
}

// ---------- the fixture, as the app sees it ----------

// Ids in fixture order, which is the order the page would pass (it breaks ties).
const findItems: FindItem[] = ITEMS.map((item, index) => ({
  id: `item-${String(index + 1).padStart(2, "0")}`,
  name: item.name,
  detail: item.note === "" ? undefined : item.note,
  places: placesOf(item),
}));
const nameOf = new Map(findItems.map((item) => [item.id, item.name]));
const strictQueries = new Set(QUERIES.filter((query) => !QUERIES_SHARING_A_WORD.includes(query.q)).map((q) => q.q));

/** 1-based rank of the first accepted item in `order`, or null if none is in it. */
function firstCorrectRank(order: readonly string[], query: FixtureQuery): number | null {
  const index = order.findIndex((id) => query.want.includes(nameOf.get(id) ?? ""));
  return index === -1 ? null : index + 1;
}

type Condition = "semantic" | "lexical" | "fused";
const CONDITIONS: readonly Condition[] = ["semantic", "lexical", "fused"];

interface QueryOutcome {
  query: FixtureQuery;
  /** Rank of the first correct item per condition; null = not in that ranking at all. */
  rank: Record<Condition, number | null>;
  /** What each condition put first. */
  top: Record<Condition, string | null>;
  /** The rows Find would show (fused, capped at the shortlist), with the CLOSEST decision. */
  shown: FusedResult[];
  closest: boolean;
}

// ---------- run ----------

const machine = {
  date: new Date().toISOString().slice(0, 10),
  cpu: os.cpus()[0]?.model ?? "unknown CPU",
  cores: os.cpus().length,
  ramGb: Math.round(os.totalmem() / 2 ** 30),
  os: `${os.type()} ${os.release()} (${os.platform()} ${os.arch()})`,
  node: process.version,
  transformers: packageVersion("@huggingface/transformers"),
  onnxruntimeNode: packageVersion("onnxruntime-node"),
};

function packageVersion(name: string): string {
  const require = createRequire(path.join(ROOT, "package.json"));
  try {
    const manifest = require(`${name}/package.json`) as { version: string };
    return manifest.version;
  } catch {
    // Some packages don't export package.json; find it beside the entry point.
    const entry = require.resolve(name);
    const dir = entry.slice(0, entry.lastIndexOf(`node_modules/${name}/`) + `node_modules/${name}/`.length);
    return (require(path.join(dir, "package.json")) as { version: string }).version;
  }
}

let cacheDir = PERSISTENT_CACHE;
let cold: { importMs: number; loadMs: number } | null = null;
let download: { file: string; bytes: number }[] = [];
let tempDir: string | null = null;
if (!flags["no-cold"]) {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "eval-search-"));
  cacheDir = tempDir;
  process.stderr.write(`Cold load: downloading ${model}@${revision.slice(0, 7)} into an empty cache…\n`);
  cold = loadInFreshProcess(cacheDir);
  download = await filesUnder(path.join(cacheDir, model));
}
if (flags["no-cold"]) {
  // Reusing the persistent cache: fill it first if it's empty, or "warm" would be a download.
  const cached = await filesUnder(path.join(cacheDir, model)).catch(() => []);
  if (!cached.some((f) => f.file.endsWith(".onnx"))) {
    process.stderr.write("Filling the model cache (not timed)…\n");
    loadInFreshProcess(cacheDir);
  }
}
process.stderr.write("Warm load (fresh process, same cache)…\n");
const warm = loadInFreshProcess(cacheDir);

process.stderr.write("Embedding the corpus and ranking…\n");
const { extractor } = await loadExtractor(cacheDir);
if (flags["no-cold"]) {
  download = await filesUnder(path.join(cacheDir, model));
}

// The corpus, as useSemanticSearch embeds it: every bare name, then every enriched string, one batch.
const documents = findItems.map(searchDocumentOf);
const corpusStarted = performance.now();
const corpusVectors = await embed(extractor, [...documents.map((d) => d.name), ...documents.map((d) => d.enriched)]);
const corpusMs = performance.now() - corpusStarted;
const corpus: ItemVectors[] = documents.map((doc, index) => ({
  id: doc.id,
  name: corpusVectors[index] ?? new Float32Array(),
  enriched: corpusVectors[documents.length + index] ?? new Float32Array(),
}));

const outcomes: QueryOutcome[] = [];
for (const query of QUERIES) {
  // One query per call, as the app embeds it.
  const queryVector = (await embed(extractor, [query.q])).at(0);
  if (queryVector === undefined) {
    throw new Error(`no vector for "${query.q}"`);
  }
  const ranking = semanticRanking(queryVector, corpus);
  // The app gives the model's order to fusion only from 3 characters.
  const semanticOrder = query.q.trim().length >= MIN_SEMANTIC_QUERY_LENGTH ? ranking.order : null;
  const lexicalOnly = findResults(findItems, query.q, null).map((row) => row.id);
  const shown = findResults(findItems, query.q, semanticOrder);
  // Rank in the fused order beyond the shortlist too, to say how far off a miss is.
  const fusedFull = fuseRankings(
    findItems.map((item) => item.id),
    lexicalRank(findItems.map(lexicalDocumentOf), query.q),
    semanticOrder,
  ).map((row) => row.id);

  outcomes.push({
    query,
    rank: {
      semantic: firstCorrectRank(ranking.order, query),
      lexical: firstCorrectRank(lexicalOnly, query),
      fused: firstCorrectRank(fusedFull, query),
    },
    top: { semantic: ranking.order[0] ?? null, lexical: lexicalOnly[0] ?? null, fused: fusedFull[0] ?? null },
    shown,
    closest: showClosest(shown.at(0), agreedTopOf(ranking)),
  });
}

// Per-query embedding time, after a warm-up, one query per call as in the app.
for (let i = 0; i < WARMUP_EMBEDS; i++) {
  await embed(extractor, [QUERIES[i % QUERIES.length]?.q ?? "warm-up"]);
}
const samples: number[] = [];
for (let round = 0; round < rounds; round++) {
  for (const query of QUERIES) {
    const started = performance.now();
    await embed(extractor, [query.q]);
    samples.push(performance.now() - started);
  }
}

if (tempDir !== null) {
  await rm(tempDir, { recursive: true, force: true });
}

// ---------- report ----------

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  // Nearest-rank: the smallest value with at least p% of samples at or below it.
  const index = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index] ?? Number.NaN;
}

const ms = (value: number) => `${value.toFixed(1)} ms`;
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function summary(subset: readonly QueryOutcome[], condition: Condition): string[] {
  const ranks = subset.map((o) => o.rank[condition]);
  const found = ranks.filter((r): r is number => r !== null);
  const n = subset.length;
  const count = (test: (r: number) => boolean) => `${String(found.filter(test).length)}/${String(n)}`;
  const mean = found.length === 0 ? "–" : (found.reduce((a, b) => a + b, 0) / found.length).toFixed(2);
  const missing = n - found.length;
  return [
    count((r) => r === 1),
    count((r) => r <= 3),
    count((r) => r <= SHORTLIST_SIZE),
    missing === 0 ? mean : `${mean} (${String(missing)} not found)`,
  ];
}

const lines: string[] = [];
const out = (line = "") => lines.push(line);

out(`# Find eval — ${machine.date}`);
out();
out(`Model \`${model}\` @ \`${revision}\`, dtype \`${dtype}\`, ${EMBED_OPTIONS.pooling} pooling, normalised.`);
out(
  `Fixture: the August spike's ${String(ITEMS.length)} items and ${String(QUERIES.length)} queries; "strict" = the ${String(strictQueries.size)} that share no word or stem with an accepted item.`,
);
out(
  `Machine: ${machine.cpu} (${String(machine.cores)} cores), ${String(machine.ramGb)} GB RAM, ${machine.os}; Node ${machine.node}, transformers.js ${machine.transformers}, onnxruntime-node ${machine.onnxruntimeNode}.`,
);
out();
out("## Ranking");
out();
out(
  `Rank = position of the first accepted item. Shortlist = within the ${String(SHORTLIST_SIZE)} rows Find shows once the model is ready.`,
);
out();
out("| Condition | Queries | Top-1 | Top-3 | In shortlist | Avg rank of first correct |");
out("|---|---|---|---|---|---|");
for (const condition of CONDITIONS) {
  for (const [label, subset] of [
    ["all", outcomes],
    ["strict", outcomes.filter((o) => strictQueries.has(o.query.q))],
  ] as const) {
    out(`| ${condition} | ${label} (${String(subset.length)}) | ${summary(subset, condition).join(" | ")} |`);
  }
}
out();
out("`lexical` is the whole lexical list (what Find shows without the model); a query no letters match is not found.");
out();
for (const condition of CONDITIONS) {
  out(`### ${condition}: queries not at rank 1`);
  out();
  const misses = outcomes.filter((o) => o.rank[condition] !== 1);
  if (misses.length === 0) {
    out("None.");
  }
  for (const o of misses) {
    const rank = o.rank[condition];
    const strict = strictQueries.has(o.query.q) ? "" : " (shares a word)";
    const top = o.top[condition];
    const first = top === null ? "nothing" : (nameOf.get(top) ?? top);
    out(
      `- "${o.query.q}"${strict}: ${rank === null ? "not found" : `rank ${String(rank)}`} — wanted ${o.query.want.join(" / ")}; first was ${first}`,
    );
  }
  out();
}

const closestShown = outcomes.filter((o) => o.closest);
const closestRight = closestShown.filter((o) => o.rank.fused === 1);
out("### CLOSEST marker (fused)");
out();
out(
  `Shown on ${String(closestShown.length)}/${String(outcomes.length)} queries; the marked row was a correct answer on ${String(closestRight.length)} of them.`,
);
for (const o of closestShown.filter((x) => x.rank.fused !== 1)) {
  out(`- wrongly marked: "${o.query.q}" → ${nameOf.get(o.shown[0]?.id ?? "") ?? "?"}`);
}
out();
out("## Timing (Node, not a browser)");
out();
const weights = download.filter((f) => f.file.endsWith(".onnx"));
out("| Measure | Value |");
out("|---|---|");
out(
  `| Model download | ${mb(download.reduce((a, f) => a + f.bytes, 0))} in ${String(download.length)} files (weights ${weights.map((f) => mb(f.bytes)).join(" + ") || "?"}) |`,
);
out(
  `| Cold load (empty cache, includes download) | ${cold === null ? "skipped (--no-cold)" : `${ms(cold.loadMs)} (of which import ${ms(cold.importMs)})`} |`,
);
out(`| Warm load (fresh process, cached) | ${ms(warm.loadMs)} (of which import ${ms(warm.importMs)}) |`);
out(`| Corpus embedding (${String(corpusVectors.length)} strings, one batch) | ${ms(corpusMs)} |`);
out(
  `| Per query embedding, median (${String(samples.length)} samples after ${String(WARMUP_EMBEDS)} warm-up) | ${ms(percentile(samples, 50))} |`,
);
out(`| Per query embedding, p95 | ${ms(percentile(samples, 95))} |`);
out();
out(
  "Cold load depends on the network as much as on the machine. onnxruntime-node uses its default threading (all cores).",
);

process.stdout.write(`${lines.join("\n")}\n`);
