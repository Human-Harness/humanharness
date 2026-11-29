import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bundleMod } from "@humanharness/mod-sdk/build";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const mod = path.resolve(__dirname, "..");

describe("the backend mod's bundle", () => {
  let out: string;
  beforeAll(async () => {
    out = await fs.mkdtemp(path.join(os.tmpdir(), "hh-backend-bundle-"));
  });
  afterAll(async () => {
    await fs.rm(out, { recursive: true, force: true });
  });

  // The core mods' import allowlist (mod-sdk build.ts) refuses a relative import that leaves the mod's folder and a
  // package its package.json doesn't declare; the built text is checked too. The app's Electron is handed over, never
  // imported: the mod also loads in a headless run, in plain Node.
  it("builds, and imports no shell file and no Electron", async () => {
    const outFile = path.join(out, "main.js");
    const built = await bundleMod({
      dir: mod,
      entry: "src/main.ts",
      part: "main",
      core: true,
      outFile,
      resolveShared: () => {
        throw new Error("a core mod reads its shared imports from the app");
      },
    });
    expect(built).toEqual({ ok: true });
    const text = await fs.readFile(outFile, "utf8");
    expect(text).not.toMatch(/shell\/src|@humanharness\/shell/);
    expect(text).not.toMatch(/(from\s*|import\s*\(?\s*|require\s*\(\s*)["']electron["']/);
  }, 60_000);
});
