// Reports the JavaScript a first visit downloads, gzipped, against the 180 KB
// budget from docs/refactor/06-frontend.md ("initial JS, app shell"):
//
//   entry         index.html's script plus everything it modulepreloads
//   /login, /     entry + the lazy chunks that route needs to render
//                 (route component chunks and their static imports)
//
// The budget applies to the largest first-load total. Run after `pnpm build`
// (which writes dist/.vite/manifest.json; the Docker build deletes it).
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const BUDGET_KB = 180;
const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../dist");
const manifestPath = resolve(dist, ".vite/manifest.json");

if (!existsSync(manifestPath)) {
  console.error("dist/.vite/manifest.json not found; run `pnpm build` first.");
  process.exit(1);
}

/** @type {Record<string, { file: string; imports?: string[]; isEntry?: boolean }>} */
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

/** Landing routes: the route files whose components render on a cold load of that URL. */
const LANDINGS = {
  "/login": ["src/routes/login.tsx"],
  "/ (home, app shell)": ["src/routes/_app.tsx", "src/routes/_app/index.tsx"],
  "/settings": ["src/routes/_app.tsx", "src/routes/_app/settings.tsx"],
};

const gzipCache = new Map();
function gzipKb(file) {
  if (!gzipCache.has(file)) {
    gzipCache.set(file, gzipSync(readFileSync(resolve(dist, file)), { level: 9 }).length / 1024);
  }
  return gzipCache.get(file);
}

/** Every chunk file statically reachable from the given manifest keys. */
function closure(keys) {
  const files = new Set();
  const visit = (key) => {
    const chunk = manifest[key];
    if (!chunk || files.has(chunk.file)) return;
    files.add(chunk.file);
    for (const dep of chunk.imports ?? []) visit(dep);
  };
  keys.forEach(visit);
  return files;
}

const total = (files) => [...files].reduce((sum, file) => sum + gzipKb(file), 0);

const entryKey = Object.keys(manifest).find((key) => manifest[key].isEntry);
const entry = closure([entryKey]);

const rows = [
  { load: "entry (modulepreloaded)", chunks: entry.size, gzip_kb: +total(entry).toFixed(1) },
];
let worst = total(entry);
for (const [label, routeFiles] of Object.entries(LANDINGS)) {
  const routeKeys = Object.keys(manifest).filter((key) =>
    routeFiles.some((file) => key.startsWith(`${file}?tsr-split=component`)),
  );
  const files = closure([entryKey, ...routeKeys]);
  const kb = total(files);
  worst = Math.max(worst, kb);
  rows.push({ load: `first load of ${label}`, chunks: files.size, gzip_kb: +kb.toFixed(1) });
}

console.table(rows);
console.log(
  `Initial JS (gzip): entry ${total(entry).toFixed(1)} KB; largest first load ${worst.toFixed(1)} KB / ${BUDGET_KB} KB budget`,
);
if (worst > BUDGET_KB) {
  console.error("Over budget.");
  process.exit(1);
}
