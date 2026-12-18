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
