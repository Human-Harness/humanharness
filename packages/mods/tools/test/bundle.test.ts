import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bundleMod } from "@humanharness/mod-sdk/build";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const mod = path.resolve(__dirname, "..");
/** The sandbox side of the tools mod (mods-6a): each is built on its own, whether main.ts imports it yet or not. */
const MOVED = ["recorded-transport", "tool-broker", "tool-files", "tool-fixture-files", "tool-host", "tool-protocol"].concat(["tool-registry", "tool-trace", "tools-host", "tools-ipc", "tools-json"], ["pre-steps", "prepare-task", "prepared-section", "expects", "tool-cli"]);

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
      const text = await fs.readFile(outFile, "utf8");
      expect(text, file).not.toMatch(/shell\/src|@humanharness\/shell/);
      // electron is the app's runtime: the mod only takes its types and is handed the rest, so none of it is built in.
      expect(text, file).not.toMatch(/node_modules\/@?electron\//);
    }
  }, 60_000);

  it("declares electron only for development, and never the shell", async () => {
    const pkg = JSON.parse(await fs.readFile(path.join(mod, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
    expect(Object.keys(pkg.devDependencies ?? {})).toContain("electron");
    for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) expect(Object.keys(pkg[field] ?? {}), field).not.toContain("electron");
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) expect(Object.keys(pkg[field] ?? {}), field).not.toContain("@humanharness/shell");
  });

  // The packager follows production dependencies from the shell: electron there would be packed into the app, and a
  // universal build then fails on its binary.
  it("no workspace package the shell depends on for production lists electron there", async () => {
    const packages = path.resolve(mod, "../..");
    type Pkg = { name: string; dependencies?: object; optionalDependencies?: object; peerDependencies?: object };
    const workspace = new Map<string, Pkg>();
    for (const root of [packages, path.join(packages, "mods")]) {
      for (const dir of await fs.readdir(root)) {
        const text = await fs.readFile(path.join(root, dir, "package.json"), "utf8").catch(() => undefined);
        if (text) {
          const pkg = JSON.parse(text) as Pkg;
          workspace.set(pkg.name, pkg);
        }
      }
    }
    const seen = new Set<string>();
    const found: string[] = [];
    const todo = ["@humanharness/shell"];
    for (let name = todo.pop(); name; name = todo.pop()) {
      const pkg = workspace.get(name);
      if (!pkg || seen.has(name)) continue;
      seen.add(name);
      for (const field of ["dependencies", "optionalDependencies", "peerDependencies"] as const) {
        const deps = Object.keys(pkg[field] ?? {});
        if (deps.includes("electron")) found.push(`${name} ${field}`);
        todo.push(...deps);
      }
    }
    expect(seen).toContain("@humanharness/mod-tools");
    expect(found).toEqual([]);
  });
});
