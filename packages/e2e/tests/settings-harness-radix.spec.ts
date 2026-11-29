import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { closeAndClean, launch, makeSandbox, shellDir } from "./helpers";
import { claudeScript } from "./scripts";

// Radix + Impeccable stage 2e: the harness's own Settings tab, built from the guide's Radix pieces. The screenshots go
// next to look.spec's (gitignored) for the critique round and the PR.
const here = path.dirname(fileURLToPath(import.meta.url));
const lookDir = path.resolve(here, "..", "test-results", "look");
// The harness tab needs a harness with settings (settings-harness); the demo build has none.
const harness = { fixture: path.resolve(here, "../../fake-agent/fixtures/settings-harness"), out: path.join(shellDir, "out", "harness-radix") };

test.beforeAll(() => {
  test.setTimeout(600_000);
  const env: NodeJS.ProcessEnv = { ...process.env, HH_HARNESS_DIR: harness.fixture, HH_OUT_DIR: harness.out };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(path.join(shellDir, "node_modules", ".bin", "electron-vite"), ["build"], { cwd: shellDir, env, stdio: "inherit" });
});
test.afterAll(() => fs.rmSync(harness.out, { recursive: true, force: true }));

async function openTab(page: Page, theme: "light" | "dark", tab: string) {
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("main", { name: "Settings" })).toBeVisible();
  await page.getByRole("tab", { name: tab }).click();
  await page.waitForTimeout(400);
  return page.getByRole("tabpanel", { name: tab });
}

const shot = (page: Page, name: string) => page.screenshot({ path: path.join(lookDir, `settings-${name}.png`), fullPage: true });

for (const theme of ["light", "dark"] as const) {
  test(`Settings › harness tab with Radix, ${theme}`, async () => {
    test.setTimeout(120_000);
    const s = makeSandbox(`settings-harness-radix-${theme}`);
    const { app, page } = await launch(s, { claude: claudeScript }, path.join(harness.out, "main", "index.js"));
    try {
      const tab = await openTab(page, theme, "How I learn");
      await expect(tab.getByRole("radiogroup", { name: "Tone" })).toBeVisible();
      await shot(page, `harness-radix-${theme}`);
      await tab.getByRole("button", { name: "More options" }).click();
      await expect(tab.getByLabel("Hint after")).toBeVisible();
      await shot(page, `harness-radix-${theme}-more`);
    } finally {
      await closeAndClean(app, s);
    }
  });
}
