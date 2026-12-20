// Lets Node run the app's own src/lib/search modules as they are. The app is
// written for a bundler: imports have no extension ("./lexical") and "@/" means
// src/. Node's type stripping runs .ts files but resolves imports the Node
// way, so this hook (loaded with `node --import`) adds the two rules the
// bundler applies. Synchronous module.registerHooks, built into Node 24: no
// loader package. Only touches specifiers that would otherwise fail.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");

/**
 * The file path a bundler-style specifier names, or null for any other specifier.
 * @param {string} specifier
 * @param {string | undefined} parentURL
 * @returns {string | null}
 */
function candidate(specifier, parentURL) {
  if (specifier.startsWith("@/")) {
    return path.join(SRC, specifier.slice(2));
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && parentURL?.startsWith("file:")) {
    return path.resolve(path.dirname(fileURLToPath(parentURL)), specifier);
  }
  return null;
}

/** @type {import("node:module").ResolveHookSync} */
function resolve(specifier, context, nextResolve) {
  const base = candidate(specifier, context.parentURL);
  if (base !== null && path.extname(base) === "") {
    for (const file of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
      if (existsSync(file)) {
        // The app has no "type": "module"; say so here rather than have Node
        // detect it and warn once per file.
        return { url: pathToFileURL(file).href, format: "module-typescript", shortCircuit: true };
      }
    }
  }
  if (base !== null && base.endsWith(".ts") && existsSync(base)) {
    return { url: pathToFileURL(base).href, format: "module-typescript", shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

registerHooks({ resolve });
