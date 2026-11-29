import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { resolveMods } from "../../src/main/mods/resolve";

const fx = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/mods");

describe("resolveMods", () => {
  it("finds harness-declared mods in the harness folder, and local folders", async () => {
    const r = await resolveMods({ declared: { echo: { word: "hi" } }, harnessModsDir: fx, local: [path.join(fx, "broken")], core: {} });
    expect(r.mods.map((m) => [m.json.id, m.origin])).toEqual([["echo", "harness"], ["broken", "local"]]);
    expect(r.mods[0].config).toEqual({ word: "hi" });
    expect(r.problems).toEqual([]);
  });
  it("reports, without throwing, a declared mod that doesn't exist and a bad mod.json", async () => {
    const r = await resolveMods({ declared: { nope: {} }, harnessModsDir: fx, local: [path.join(fx, "badjson")], core: {} });
    expect(r.mods).toEqual([]);
    expect(r.problems.map((p) => p.id)).toEqual(["nope", path.join(fx, "badjson")]);
  });
  it("prefers a core mod over a harness folder of the same id", async () => {
    const core = { echo: { dir: path.join(fx, "echo") } };
    const r = await resolveMods({ declared: { echo: {} }, harnessModsDir: "/nowhere", local: [], core });
    expect(r.mods[0].origin).toBe("harness"); // declared by the harness, so its switch default is the harness's
    expect(r.mods[0].shipped).toBe("core");
  });
  it("lists the user layer's folders as local, after the configured local folders, marked as user", async () => {
    const r = await resolveMods({ declared: {}, harnessModsDir: fx, local: [path.join(fx, "broken")], user: [path.join(fx, "echo"), path.join(fx, "slow")], core: {} });
    expect(r.mods.map((m) => [m.json.id, m.origin, m.shipped, m.user])).toEqual([
      ["broken", "local", "local", undefined],
      ["echo", "local", "local", true],
      ["slow", "local", "local", true],
    ]);
    const taken = await resolveMods({ declared: {}, harnessModsDir: fx, local: [path.join(fx, "echo")], user: [path.join(fx, "echo")], core: {} });
    expect(taken.mods).toHaveLength(1);
    expect(taken.problems).toEqual([{ id: path.join(fx, "echo"), reason: expect.stringMatching(/already/) }]);
  });
  it("refuses a local mod whose id is already taken", async () => {
    const r = await resolveMods({ declared: { echo: {} }, harnessModsDir: fx, local: [path.join(fx, "echo")], core: {} });
    expect(r.mods).toHaveLength(1);
    expect(r.problems[0].reason).toMatch(/already/);
  });
  it("lists core mods the harness doesn't declare, so the person can turn them on", async () => {
    const r = await resolveMods({ declared: undefined, harnessModsDir: "/x", local: [], core: { echo: { dir: path.join(fx, "echo") } } });
    expect(r.mods.map((m) => [m.json.id, m.origin, m.shipped])).toEqual([["echo", "core", "core"]]);
  });
  it("a local folder can't take a core id", async () => {
    const r = await resolveMods({ declared: undefined, harnessModsDir: "/x", local: [path.join(fx, "echo")], core: { echo: { dir: path.join(fx, "echo") } } });
    expect(r.mods.map((m) => m.origin)).toEqual(["core"]);
    expect(r.problems[0].reason).toMatch(/already/);
  });
});

describe("resolveMods: the harness folder's mods the manifest doesn't declare", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hh-resolve-undeclared-"));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "mods");
  /** A mod folder `<root>/<rel>` whose mod.json says `id`. */
  const folder = (rel: string, id: string, parts: Record<string, string> = { main: "main.js" }) => {
    fs.mkdirSync(path.join(root, rel), { recursive: true });
    fs.writeFileSync(path.join(root, rel, "mod.json"), JSON.stringify({ id, name: id, version: "0.1.0", apiVersion: 1, ...parts }));
    return path.join(root, rel);
  };
  folder("mods/declared", "declared");
  folder("mods/extra", "extra", { main: "src/main.ts", ui: "src/ui.tsx" });
  folder("mods/renamed", "other");
  folder("mods/shared", "shared");
  folder("mods/.hidden", "hidden");
  fs.mkdirSync(path.join(dir, "no-manifest"));
  fs.writeFileSync(path.join(dir, "notes.md"), "not a mod\n");
  const core = { shared: { dir: folder("core/shared", "shared") } };
  const local = [folder("elsewhere/extra", "extra")];
  const all = () => resolveMods({ declared: { declared: {} }, harnessModsDir: dir, local, core, listUndeclared: true });

  it("lists each after the core mods, as the harness's, off unless the person turns it on, with its build and no config", async () => {
    const r = await all();
    expect(r.mods.map((m) => [m.json.id, m.origin, m.shipped, m.config])).toEqual([
      ["declared", "harness", "harness", {}],
      ["shared", "core", "core", undefined],
      ["extra", "undeclared", "harness", undefined],
    ]);
    expect(r.mods[2].built).toBe(path.join(root, "dist", "mods", "extra"));
    expect(r.mods[2].dir).toBe(path.join(dir, "extra"));
  });
  it("reports a folder whose mod.json names another id, and keeps a local folder from taking a harness id", async () => {
    const r = await all();
    expect(r.problems.map((p) => p.id)).toEqual(["renamed", local[0]]);
    expect(r.problems[0].reason).toContain('"other"');
    expect(r.problems[1].reason).toMatch(/already/);
  });
  it("doesn't repeat a declared mod that couldn't be read", async () => {
    const r = await resolveMods({ declared: { renamed: {} }, harnessModsDir: dir, local: [], core: {}, listUndeclared: true });
    expect(r.problems.map((p) => p.id)).toEqual(["renamed"]);
  });
  it("lists nothing more without a harness mods folder, or when not asked to", async () => {
    expect(await resolveMods({ declared: {}, harnessModsDir: path.join(root, "none"), local: [], core: {}, listUndeclared: true })).toEqual({ mods: [], problems: [] });
    expect(await resolveMods({ declared: {}, harnessModsDir: dir, local: [], core: {} })).toEqual({ mods: [], problems: [] });
  });
});
