import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bundleMod } from "@humanharness/mod-sdk/build";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const mod = path.resolve(__dirname, "..");
/** The sandbox side of the tools mod (mods-6a): each is built on its own, whether main.ts imports it yet or not. */
const MOVED = ["recorded-transport", "tool-broker", "tool-files", "tool-fixture-files", "tool-host", "tool-protocol"];

describe("the tools mod's bundle", () => {
  let out: string;
  beforeAll(async () => {
    out = await fs.mkdtemp(path.join(os.tmpdir(), "hh-tools-bundle-"));
  });
  afterAll(async () => {
    await fs.rm(out, { recursive: true, force: true });
  });

  // The core mods' import allowlist (mod-sdk build.ts) refuses a relative import that leaves the mod's folder and a
  // package its package.json doesn't declare; the built text is checked too.
  it("imports no shell file, from main or any of its files", async () => {
    const files = (await fs.readdir(path.join(mod, "src"))).filter((f) => f.endsWith(".ts")).sort();
    expect(files).toEqual(expect.arrayContaining(["main.ts", ...MOVED.map((f) => `${f}.ts`)]));
    for (const file of files) {
      const outFile = path.join(out, file.replace(/\.ts$/, ".js"));
      const built = await bundleMod({
        dir: mod,
        entry: `src/${file}`,
        part: "main",
        core: true,
        outFile,
        resolveShared: () => {
          throw new Error("a core mod reads its shared imports from the app");
        },
      });
      expect(built, file).toEqual({ ok: true });
      expect(await fs.readFile(outFile, "utf8"), file).not.toMatch(/shell\/src|@humanharness\/shell/);
    }
  }, 60_000);

  it("declares electron, so it stays outside the built mod, and never the shell", async () => {
    const pkg = JSON.parse(await fs.readFile(path.join(mod, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
    expect(Object.keys(pkg.dependencies ?? {})).toContain("electron");
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) expect(Object.keys(pkg[field] ?? {}), field).not.toContain("@humanharness/shell");
  });
});
