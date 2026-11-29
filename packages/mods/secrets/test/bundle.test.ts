import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bundleMod } from "@humanharness/mod-sdk/build";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const mod = path.resolve(__dirname, "..");

describe("the secrets mod's bundle", () => {
  let out: string;
  beforeAll(async () => {
    out = await fs.mkdtemp(path.join(os.tmpdir(), "hh-secrets-bundle-"));
  });
  afterAll(async () => {
    await fs.rm(out, { recursive: true, force: true });
  });

  // The core mods' import allowlist (mod-sdk build.ts) refuses a relative import that leaves the mod's folder and a
  // package its package.json doesn't declare; the built text is checked too. The key store stays the app's.
  it("builds, and imports no shell file", async () => {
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
    expect(text).not.toMatch(/shell\/src|@humanharness\/shell|SecretStore/);
  }, 60_000);
});
