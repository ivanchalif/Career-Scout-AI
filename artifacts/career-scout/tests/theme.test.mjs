import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const themeSource = fs.readFileSync(
  path.resolve("artifacts/career-scout/src/lib/theme.tsx"),
  "utf8",
);
const cssSource = fs.readFileSync(
  path.resolve("artifacts/career-scout/src/index.css"),
  "utf8",
);
const htmlSource = fs.readFileSync(
  path.resolve("artifacts/career-scout/index.html"),
  "utf8",
);

test("light and dark tokens define distinct backgrounds and text contrast", () => {
  const rootBlock = cssSource.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  const darkBlock = cssSource.match(/\.dark\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.ok(rootBlock.includes("--background: 210 25% 98%"), "light mode background should be light");
  assert.ok(rootBlock.includes("--foreground: 222 47% 11%"), "light mode foreground should be dark ink");
  assert.ok(darkBlock.includes("--background: 222 47% 11%"), "dark mode background should remain dark");
  assert.ok(darkBlock.includes("--foreground: 210 40% 96%"), "dark mode foreground should remain light");
});

test("index.html initializes saved theme before React mounts to prevent flicker", () => {
  assert.ok(htmlSource.includes('localStorage.getItem("career-scout-theme")'));
  assert.ok(htmlSource.includes('document.documentElement.classList.add("dark")'));
});

test("theme module persists selection and exposes accessible toggle labels", () => {
  assert.ok(themeSource.includes('THEME_STORAGE_KEY = "career-scout-theme"'));
  assert.ok(themeSource.includes("Switch to light mode"));
  assert.ok(themeSource.includes("Switch to dark mode"));
  assert.ok(themeSource.includes("root.style.colorScheme = theme"));
});

test("authenticated views do not use unprefixed dark-only pill backgrounds or pale text", () => {
  const files = [
    "artifacts/career-scout/src/components/fit-score.tsx",
    "artifacts/career-scout/src/components/source-health.tsx",
    "artifacts/career-scout/src/components/posting-decision-controls.tsx",
    "artifacts/career-scout/src/pages/dashboard.tsx",
    "artifacts/career-scout/src/pages/filtered.tsx",
    "artifacts/career-scout/src/pages/posting-detail.tsx",
    "artifacts/career-scout/src/pages/inbox.tsx",
    "artifacts/career-scout/src/pages/metrics.tsx",
  ];
  const darkOnlyRe = /(?:^|[\s"`])(?:bg-(?:zinc|slate|red|orange|amber|yellow|emerald|sky|blue|indigo|violet|rose)-950\/|text-(?:slate|zinc|red|orange|amber|yellow|emerald|sky|blue|indigo|violet|rose)-(?:200|300)\b)/;
  for (const rel of files) {
    const src = fs.readFileSync(path.resolve(rel), "utf8");
    const match = src.match(darkOnlyRe);
    assert.equal(match, null, `${rel} contains dark-only class without dark: prefix: ${match?.[0]}`);
  }
});
