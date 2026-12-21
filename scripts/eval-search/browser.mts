// npm run eval:search:browser — Find's embedding cost in a real browser.
//
// The Node eval (npm run eval:search) uses onnxruntime-node: native code on
// every core. The app runs onnxruntime-web's wasm in a worker, so its timings
// can only be measured in a browser. This runs the app's own worker
// (src/lib/search/embedding.worker.ts, unchanged) in Playwright's Chromium:
//
// 1. bundles the worker with esbuild (already a devDependency) and serves it,
//    with the self-hosted wasm runtime under /ort/<version>/ (copied by
//    scripts/copy-ort.mjs) exactly as the app serves it: same paths, and no
//    cross-origin isolation headers, so the wasm runs single-threaded as in
//    the app;
// 2. cold load: a browser profile with an empty cache, from `init` to `ready`
//    (download from the Hugging Face Hub, compile, session start);
// 3. warm load: the same profile relaunched, so the weights and wasm come from
//    the Cache API, as on a returning visit;
// 4. embeds the fixture's corpus once, then times each of the 20 fixture
//    queries one at a time (as Find does), after a warm-up, measured on the
//    page from postMessage to the reply: what the main thread waits for.
//
// Not the e2e suite: no app server, no Supabase, and it downloads the model.
import { createReadStream, existsSync } from "node:fs";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium, type BrowserContext } from "@playwright/test";
import { build } from "esbuild";
import { MODEL_ID, MODEL_REVISION } from "../../src/lib/search/embedding-protocol";
import { searchDocumentOf, type FindItem } from "../../src/lib/search/find";
import { ITEMS, QUERIES, placesOf } from "./fixture";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ORT_DIR = path.join(ROOT, "public/ort");
const WARMUP_EMBEDS = 10;

const { values: flags } = parseArgs({
  options: {
    rounds: { type: "string", default: "5" },
    headed: { type: "boolean", default: false },
  },
});
const rounds = Number.parseInt(flags.rounds, 10);

// ---------- build and serve ----------

const workDir = await mkdtemp(path.join(os.tmpdir(), "eval-search-browser-"));
const bundleDir = path.join(workDir, "bundle");
const profileDir = path.join(workDir, "profile");

await build({
  entryPoints: { "embedding.worker": path.join(ROOT, "src/lib/search/embedding.worker.ts") },
  bundle: true,
  // transformers.js is a dynamic import in the worker: keep it a separate chunk, as the app's bundler does.
  splitting: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outdir: bundleDir,
  logLevel: "warning",
});

// The page: starts the worker and times messages to it. Measured in the page,
// so the numbers include the postMessage round trip the app pays too.
const PAGE = `<!doctype html><meta charset="utf-8"><title>eval</title><script type="module">
const worker = new Worker("/bundle/embedding.worker.js", { type: "module" });
let nextId = 1;
const waiting = new Map();
let onReady = null;
worker.onmessage = ({ data }) => {
  if (data.type === "ready") { onReady?.resolve(); return; }
  if (data.type === "error" && data.requestId === undefined) { onReady?.reject(new Error(data.message)); return; }
  const entry = waiting.get(data.requestId);
  waiting.delete(data.requestId);
  if (data.type === "result") entry?.resolve(data.vectors.length); else entry?.reject(new Error(data.message));
};
window.bench = {
  async init() {
    const started = performance.now();
    await new Promise((resolve, reject) => { onReady = { resolve, reject }; worker.postMessage({ type: "init" }); });
    return performance.now() - started;
  },
  async embed(texts) {
    const requestId = nextId++;
    const started = performance.now();
    await new Promise((resolve, reject) => { waiting.set(requestId, { resolve, reject }); worker.postMessage({ type: "embed", requestId, texts }); });
    return performance.now() - started;
  },
};
window.benchReady = true;
</script>`;

const TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
};

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/") {
    response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    return;
  }
  const file = url.pathname.startsWith("/bundle/")
    ? path.join(bundleDir, url.pathname.slice("/bundle/".length))
    : url.pathname.startsWith("/ort/")
      ? path.join(ROOT, "public", url.pathname)
      : null;
  // path.join normalises "..", so a request can't climb out of the two served folders.
  const allowed = file !== null && (file.startsWith(bundleDir + path.sep) || file.startsWith(ORT_DIR + path.sep));
  if (!allowed || !existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(response);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://localhost:${String((server.address() as AddressInfo).port)}`;

// ---------- measure ----------

interface Bench {
  init(): Promise<number>;
  embed(texts: string[]): Promise<number>;
}
declare global {
  interface Window {
    bench: Bench;
    benchReady?: boolean;
  }
}

async function openPage(context: BrowserContext) {
  const page = context.pages()[0] ?? (await context.newPage());
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  await page.goto(origin);
  await page.waitForFunction(() => window.benchReady === true);
  return { page, errors };
}

function launch() {
  return chromium.launchPersistentContext(profileDir, { headless: !flags.headed });
}

const downloaded = new Map<string, number>();

process.stderr.write("Cold load: empty browser profile…\n");
let context = await launch();
context.on("requestfinished", (request) => {
  // Only network fetches: the worker's blob:/data: URLs report no size.
  if (!request.url().startsWith("http")) {
    return;
  }
  void request.sizes().then((sizes) => {
    downloaded.set(request.url(), Math.max(0, sizes.responseBodySize));
  });
});
let { page, errors } = await openPage(context);
const userAgent = await page.evaluate(() => navigator.userAgent);
const coldMs = await page.evaluate(() => window.bench.init());
await context.close();

process.stderr.write("Warm load: same profile, relaunched…\n");
context = await launch();
({ page, errors } = await openPage(context));
const warmMs = await page.evaluate(() => window.bench.init());

const findItems: FindItem[] = ITEMS.map((item, index) => ({
  id: String(index),
  name: item.name,
  detail: item.note === "" ? undefined : item.note,
  places: placesOf(item),
}));
const documents = findItems.map(searchDocumentOf);
const corpusTexts = [...documents.map((d) => d.name), ...documents.map((d) => d.enriched)];
const queryTexts = QUERIES.map((q) => q.q);

process.stderr.write("Embedding the corpus and timing queries…\n");
const corpusMs = await page.evaluate((texts) => window.bench.embed(texts), corpusTexts);
const samples = await page.evaluate(
  async ({ queries, warmups, passes }) => {
    for (let i = 0; i < warmups; i++) {
      await window.bench.embed([queries[i % queries.length] ?? "warm-up"]);
    }
    const times: number[] = [];
    for (let round = 0; round < passes; round++) {
      for (const query of queries) {
        times.push(await window.bench.embed([query]));
      }
    }
    return times;
  },
  { queries: queryTexts, warmups: WARMUP_EMBEDS, passes: rounds },
);
const chromiumVersion = context.browser()?.version() ?? /(?:Headless)?Chrome\/([\d.]+)/.exec(userAgent)?.[1] ?? "?";
await context.close();
server.close();

// The asyncify wasm the worker loads (see ort-paths.ts), as copy-ort.mjs laid it out.
const wasmFiles = await readdir(ORT_DIR, { recursive: true });
const wasmFile = wasmFiles.find((file) => file.endsWith("ort-wasm-simd-threaded.asyncify.wasm"));
const wasmBytes = wasmFile === undefined ? null : (await stat(path.join(ORT_DIR, wasmFile))).size;
await rm(workDir, { recursive: true, force: true });

// ---------- report ----------

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? Number.NaN;
}
const ms = (value: number) => `${value.toFixed(1)} ms`;
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
// Everything the cold load fetched, by host: the Hub and the CDN its large
// files redirect to, plus this origin (the wasm runtime and the bundle).
const byHost = new Map<string, number>();
for (const [url, bytes] of downloaded) {
  const host = new URL(url).hostname;
  byHost.set(host, (byHost.get(host) ?? 0) + bytes);
}
const remoteBytes = [...byHost].filter(([host]) => host !== "localhost").reduce((a, [, b]) => a + b, 0);
const hosts = [...byHost].map(([host, bytes]) => `${host} ${mb(bytes)}`).join(", ");
const cpu = os.cpus()[0]?.model ?? "unknown CPU";

const lines = [
  `# Find in the browser — ${new Date().toISOString().slice(0, 10)}`,
  "",
  `Model \`${MODEL_ID}\` @ \`${MODEL_REVISION}\`, via the app's embedding worker in Chromium ${chromiumVersion} (Playwright, ${flags.headed ? "headed" : "headless"}), wasm, single-threaded (no cross-origin isolation, as in the app).`,
  `Machine: ${cpu}, ${String(Math.round(os.totalmem() / 2 ** 30))} GB RAM, ${os.type()} ${os.release()}; Node ${process.version}.`,
  "",
  "| Measure | Value |",
  "|---|---|",
  `| Cold load (empty profile: download + compile, init → ready) | ${ms(coldMs)} |`,
  `| Model files fetched on the cold load (Hub + its CDN) | ${mb(remoteBytes)} |`,
  `| Everything fetched on the cold load, by host | ${hosts} |`,
  `| wasm runtime (self-hosted, asyncify build) | ${wasmBytes === null ? "?" : mb(wasmBytes)} |`,
  `| Warm load (relaunched, Cache API) | ${ms(warmMs)} |`,
  `| Corpus embedding (${String(corpusTexts.length)} strings, one message) | ${ms(corpusMs)} |`,
  `| Per query embedding, median (${String(samples.length)} samples after ${String(WARMUP_EMBEDS)} warm-up) | ${ms(percentile(samples, 50))} |`,
  `| Per query embedding, p95 | ${ms(percentile(samples, 95))} |`,
  "",
  errors.length === 0 ? "No page or worker errors." : `Errors on the page:\n${errors.map((e) => `- ${e}`).join("\n")}`,
];
process.stdout.write(`${lines.join("\n")}\n`);
