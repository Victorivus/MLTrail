// Generates src/lib/api/schema.d.ts from the OpenAPI document.
//
//   pnpm gen:api                  # from ./openapi.json (hand-written stand-in)
//   pnpm gen:api --from-server    # from the running API (http://127.0.0.1:8000)
//   MLTRAIL_OPENAPI_URL=... pnpm gen:api   # from any URL or file path
//
// `--check` exits non-zero when the generated file would change (for CI).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const SERVER_URL = "http://127.0.0.1:8000/api/openapi.json";

const source =
  process.env.MLTRAIL_OPENAPI_URL ??
  (args.has("--from-server") ? SERVER_URL : resolve(root, "openapi.json"));
const output = resolve(root, "src/lib/api/schema.d.ts");
const bin = resolve(root, "node_modules/.bin/openapi-typescript");

const before = existsSync(output) ? readFileSync(output, "utf8") : "";

console.log(`openapi-typescript: ${source}`);
execFileSync(bin, [source, "--output", output, "--root-types", "--root-types-no-schema-prefix"], {
  stdio: "inherit",
  shell: process.platform === "win32",
});

// Run Prettier so the generated file matches the repo style and diffs stay readable.
execFileSync(resolve(root, "node_modules/.bin/prettier"), ["--write", output], {
  stdio: ["ignore", "ignore", "inherit"],
  shell: process.platform === "win32",
});

if (args.has("--check")) {
  const after = readFileSync(output, "utf8");
  if (after !== before) {
    writeFileSync(output, before);
    console.error("schema.d.ts is out of date; run `pnpm gen:api` and commit the result.");
    process.exit(1);
  }
}
