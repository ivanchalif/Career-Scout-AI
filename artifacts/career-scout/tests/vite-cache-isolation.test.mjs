import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

test("live preview and regression server cannot overwrite each other's Vite dependencies", () => {
  const preview = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
  const regression = readFileSync(new URL("../e2e/support/vite.config.ts", import.meta.url), "utf8");
  assert.match(preview, /cacheDir:\s*path\.resolve\(import\.meta\.dirname,\s*"node_modules\/\.vite-web"\)/);
  assert.match(regression, /cacheDir:\s*fileURLToPath\(new URL\("\.\.\/\.\.\/node_modules\/\.vite-e2e",\s*import\.meta\.url\)\)/);
});
