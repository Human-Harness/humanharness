import path from "node:path";
import { fileURLToPath } from "node:url";
import { type ElectronApplication, expect, test } from "@playwright/test";
import { closeAndClean, launch, makeSandbox } from "./helpers";
import { claudeScript } from "./scripts";

// The demo's on-this-day mod: shipped off; turned on in Settings › Mods, its panel opens over the work screen from the
// task bar. The events are the mod's fixtures, and a request for the feed is refused and recorded: no network. The
// screenshots go next to look.spec's (gitignored).
const lookDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "test-results", "look");

/** From here on main's `fetch` records a request for the feed and refuses it. */
const guardFeed = (app: ElectronApplication) =>
  app.evaluate(() => {
    const g = globalThis as unknown as { hhFeedAsks: string[]; fetch: (...args: unknown[]) => unknown };
    const real = g.fetch;
    g.hhFeedAsks = [];
    g.fetch = (...args) => {
      const url = String(args[0]);
      if (!url.includes("wikimedia.org")) return real(...args);
      g.hhFeedAsks.push(url);
      return Promise.reject(new Error("no network in a test"));
    };
  });
const feedAsks = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { hhFeedAsks: string[] }).hhFeedAsks);

for (const theme of ["light", "dark"] as const) {
  test(`the demo's on-this-day mod ships off and shows its panel on the work screen once on, ${theme}`, async () => {
    test.setTimeout(120_000);
    const s = makeSandbox(`on-this-day-mod-${theme}`);
    const { app, page } = await launch(s, { claude: claudeScript }, undefined, { HH_PLUGIN_FIXTURES: "1" });
    try {
      await guardFeed(app);
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width: 1280, height: 900 });
      const back = page.getByRole("button", { name: /^Back to (?!recommended|the )/ });
      const opener = page.locator(".hh-shell header.hh-topbar").getByRole("button", { name: "On this day", exact: true });

      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByRole("tab", { name: "Mods" }).click();
      const tab = page.getByRole("tabpanel", { name: "Mods" });
      const own = tab.getByRole("switch", { name: "On this day", exact: true });
      await expect(own).not.toBeChecked();
      await own.click();
      await expect(own).toBeChecked();
      await back.click();

      await page.getByRole("button", { name: "Start Demo" }).click();
      await expect(page.getByRole("region", { name: "Which part do you want to understand?" })).toBeVisible();
      await opener.click();
      await expect(opener).toHaveAttribute("aria-expanded", "true");
      const overlay = page.locator("aside.hh-overlay-right");
      const table = overlay.getByRole("table", { name: "On this day" });
      await expect(table).toBeVisible();
      await expect(table.getByText("Sample event for the demo (fixture), 1925.")).toBeVisible();
      // One fixture year is a round anniversary in any year: the line names it and its row is marked.
      await expect(overlay.getByText(/-year anniversary today$/)).toBeVisible();
      await expect(table.locator('tr[aria-current="true"]')).toHaveCount(1);
      await expect(overlay.getByRole("alert")).toHaveCount(0);
      expect(await feedAsks(app)).toEqual([]);
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(lookDir, `on-this-day-${theme}.png`) });
    } finally {
      await closeAndClean(app, s);
    }
  });
}
