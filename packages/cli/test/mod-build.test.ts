// Harness mods with TypeScript sources are built into dist/mods/<id>/ (minimal-core spec §8): by build, dev and
// package, in memory-like temp folders by run, and loaded from there by the host and hh-mod://.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { loadHarness } from "@humanharness/harness-sdk";
import * as modSdk from "@humanharness/mod-sdk";
import { ModHost, resolveMods } from "@humanharness/shell/tasks";
import { afterAll, describe, expect, it, vi } from "vitest";
import { serveModUi } from "../../shell/src/main/mods/mod-scheme";
import { type DevSpawn, devCommand } from "../src/dev";
import { initHarness } from "../src/init";
import { main } from "../src/main";
import { type PackageDeps, packageCommand } from "../src/package";
import { MANIFEST } from "../src/paths";
import { startRunMods } from "../src/run-mods";
import { CORE, dropExampleTool, memoryIo, memoryStream, replaceIn, tempRoot } from "./helpers";

// Not about the check: the template's untouched sample mod passes without a real check (stub-mod-check.ts).
vi.mock("../src/kit/check", async (real) => (await import("./stub-mod-check")).withStub(await real<typeof import("../src/kit/check")>()));

const { root, cleanup } = tempRoot("hh-mod-build-");
afterAll(cleanup);
let n = 0;

const MAIN_TS = `import { defineMod } from "@humanharness/mod-sdk";
import { z } from "zod";
import { GREETING } from "./greeting";

export default defineMod({
  id: "hello",
  schema: z.object({}),
  main(ctx) {
    ctx.ipc("greet", (who: unknown) => GREETING + " " + String(who));
    ctx.on.instructions(() => [GREETING]);
  },
});
`;
const UI_TSX = `import { defineMod } from "@humanharness/mod-sdk";
import { Rx } from "@humanharness/ui";

const Panel = () => <Rx.Text>hello panel</Rx.Text>;

export default defineMod({
  id: "hello",
  ui(ctx) {
    ctx.block("panel", Panel);
  },
});
`;

function writeFiles(dir: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
}
const modJson = (id: string, parts: Record<string, string>) => JSON.stringify({ id, name: id, version: "0.1.0", apiVersion: 1, ...parts });

/** A harness from the template (no example tool) that also declares `hello`, a mod with TypeScript sources. */
async function harness(): Promise<string> {
  const dir = path.join(root, `h${++n}`);
  await initHarness({ dir, core: CORE, install: false });
  dropExampleTool(dir);
  replaceIn(dir, "harness.config.ts", "mods: { example: {} },", "mods: { example: {}, hello: {} },");
  writeFiles(path.join(dir, "mods", "hello"), {
    "mod.json": modJson("hello", { main: "src/main.ts", ui: "src/ui.tsx" }),
    "src/main.ts": MAIN_TS,
    "src/greeting.ts": 'export const GREETING: string = "hi";\n',
    "src/ui.tsx": UI_TSX,
    "README.md": "# Hello\n",
  });
  return dir;
}

const build = async (dir: string) => {
  const m = memoryIo(dir);
  const code = await main(["build"], m.io);
  return { code, out: m.out(), err: m.err() };
};
const built = (dir: string, id: string, file: string) => path.join(dir, "dist", "mods", id, file);

/** The app's host over a harness folder's mods, as app-mods.ts makes it. */
async function loadMods(dir: string, only: string[]) {
  const g = globalThis as { __hhMainModules?: Record<string, unknown> };
  const { MAIN_SHARED_MODULES } = await import("@humanharness/mod-sdk/bundle");
  g.__hhMainModules = { ...g.__hhMainModules, ...MAIN_SHARED_MODULES };
  const declared = Object.fromEntries(only.map((id) => [id, {}]));
  const { mods, problems } = await resolveMods({ declared, harnessModsDir: path.join(dir, "mods"), local: [], core: {} });
  expect(problems).toEqual([]);
  const host = new ModHost({ config: { load: async () => undefined, saveFailed: async () => undefined }, services: () => ({}), notice: () => undefined, changed: () => undefined });
  await host.start(mods);
  return host;
}

/** The ui hh-mod:// serves for `id`, run as the window runs it: the block names it registers. */
async function servedBlocks(host: ModHost, id: string): Promise<string[]> {
  const r = await serveModUi(`hh-mod://${id}/ui.js`, { mod: (m) => host.info(m), buildDir: () => path.join(root, "no-user-build") });
  expect(r.status).toBe(200);
  const file = path.join(root, `served-${++n}.mjs`);
  fs.writeFileSync(file, await r.text());
  const g = globalThis as { __hhModules?: Record<string, unknown> };
  g.__hhModules = { "@humanharness/mod-sdk": modSdk, "@humanharness/ui": { Rx: {} }, react: {}, "react/jsx-runtime": { jsx: () => null, jsxs: () => null } };
  try {
    const def = ((await import(file)) as { default: modSdk.ModDefinition<unknown> }).default;
    const blocks: string[] = [];
    def.ui?.({ id, block: (name: string) => (blocks.push(name), () => undefined) } as never);
    return blocks;
  } finally {
    delete g.__hhModules;
  }
}

function fakeSpawn(seen: () => void = () => {}) {
  const calls: string[][] = [];
  const spawn: DevSpawn = (_command, args) => {
    seen();
    calls.push(args);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("exit", 0));
    return child;
  };
  return { spawn, calls };
}

describe("harness mods are built", { timeout: 60_000 }, () => {
  it("humanharness build writes dist/mods/<id>/, and the host and hh-mod:// load what it wrote", async () => {
    const dir = await harness();
    const r = await build(dir);
    expect(r).toMatchObject({ code: 0, err: "" });
    expect(r.out).toBe("Built 2 mods into dist/mods/\n");
    expect(fs.readdirSync(path.join(dir, "dist", "mods", "hello")).sort()).toEqual(["main.mjs", "ui.js"]);
    expect(fs.readdirSync(path.join(dir, "dist", "mods", "example"))).toEqual(["ui.js"]);
    // Nothing in the built main names this machine: the app gives it the shared imports.
    expect(fs.readFileSync(built(dir, "hello", "main.mjs"), "utf8")).not.toContain("file://");

    const host = await loadMods(dir, ["hello"]);
    expect(host.view()).toMatchObject([{ id: "hello", on: true }]);
    expect(await host.call("hello", "greet", "you")).toBe("hi you");
    expect(await servedBlocks(host, "hello")).toEqual(["panel"]);
    await host.stop();
  });

  it("the template's example card loads from a build", async () => {
    const dir = path.join(root, `t${++n}`);
    await initHarness({ dir, core: CORE, install: false });
    expect((await build(dir)).code).toBe(0);
    const host = await loadMods(dir, ["example"]);
    expect(host.view()).toMatchObject([{ id: "example", on: true }]);
    expect(await servedBlocks(host, "example")).toEqual(["card"]);
    await host.stop();
  });

  it("a mod that was never built doesn't load, and says what to run", async () => {
    const dir = await harness();
    const host = await loadMods(dir, ["hello", "example"]);
    expect(host.view()).toMatchObject([
      { id: "hello", on: false, problem: "src/main.ts isn't built: run humanharness build" },
      { id: "example", on: false, problem: "ui.tsx isn't built: run humanharness build" },
    ]);
    expect((await serveModUi("hh-mod://hello/ui.js", { mod: (m) => host.info(m), buildDir: () => root })).status).toBe(404);
    await host.stop();
  });

  it("a mod in plain JavaScript loads from its folder as before, with nothing built for it", async () => {
    const dir = await harness();
    writeFiles(path.join(dir, "mods", "plain"), {
      "mod.json": modJson("plain", { main: "main.mjs", ui: "ui.js" }),
      // A plain main may import what a built one may not: it is imported as it is.
      "main.mjs": 'import os from "node:os";\nexport default { id: "plain", main(ctx) { ctx.ipc("eol", () => os.EOL); } };\n',
      "ui.js": 'export default { id: "plain", ui(ctx) { ctx.block("raw", () => null); } };\n',
    });
    expect((await build(dir)).code).toBe(0);
    expect(fs.existsSync(path.join(dir, "dist", "mods", "plain"))).toBe(false);
    const host = await loadMods(dir, ["plain"]);
    expect(await host.call("plain", "eol", null)).toBe("\n");
    expect(await servedBlocks(host, "plain")).toEqual(["raw"]);
    await host.stop();
  });

  it("a build that fails names the mod and the file, and leaves the last build whole", async () => {
    const dir = await harness();
    expect((await build(dir)).code).toBe(0);
    const before = fs.readFileSync(built(dir, "hello", "main.mjs"), "utf8");
    fs.writeFileSync(path.join(dir, "mods", "hello", "src", "main.ts"), 'import fs from "node:fs";\nexport default fs;\n');
    const r = await build(dir);
    expect(r.code).toBe(1);
    expect(r.err).toContain('The mod "hello" does not build (mods/hello/src/main.ts):');
    expect(r.err).toContain("src/main.ts:1: node:fs can't be imported by a mod");
    expect(fs.readFileSync(built(dir, "hello", "main.mjs"), "utf8")).toBe(before);
    expect(fs.readdirSync(path.join(dir, "dist")).sort()).toEqual(["mods"]);
  });

  it("a main part can't import what belongs to the ui part", async () => {
    const dir = await harness();
    fs.writeFileSync(path.join(dir, "mods", "hello", "src", "main.ts"), 'import { Rx } from "@humanharness/ui";\nexport default Rx;\n');
    const r = await build(dir);
    expect(r.code).toBe(1);
    expect(r.err).toContain("@humanharness/ui is for a mod's ui part; its main part can't import it");
  });

  it("a mod folder the manifest doesn't declare is built too; a core mod's id is left to the core", async () => {
    const dir = await harness();
    writeFiles(path.join(dir, "mods", "spare"), { "mod.json": modJson("spare", { ui: "ui.tsx" }), "ui.tsx": UI_TSX });
    writeFiles(path.join(dir, "mods", "documents"), { "mod.json": modJson("documents", { ui: "ui.tsx" }), "ui.tsx": "not code (" });
    const r = await build(dir);
    expect(r).toMatchObject({ code: 0, err: "" });
    expect(fs.readdirSync(path.join(dir, "dist", "mods")).sort()).toEqual(["example", "hello", "spare"]);
  });

  it("a build with nothing left to build removes the old one", async () => {
    const dir = await harness();
    expect((await build(dir)).code).toBe(0);
    fs.rmSync(path.join(dir, "mods"), { recursive: true });
    expect((await build(dir)).out).toBe("This harness declares no tools.\n");
    expect(fs.existsSync(path.join(dir, "dist", "mods"))).toBe(false);
  });

  it("dev rebuilds before it starts the app", async () => {
    const dir = await harness();
    expect((await build(dir)).code).toBe(0);
    fs.writeFileSync(path.join(dir, "mods", "hello", "src", "greeting.ts"), 'export const GREETING = "rebuilt greeting";\n');
    let atStart = "";
    const f = fakeSpawn(() => (atStart = fs.readFileSync(built(dir, "hello", "main.mjs"), "utf8")));
    expect(await devCommand({ harnessDir: dir, out: memoryStream().stream, spawn: f.spawn })).toBe(0);
    expect(atStart).toContain("rebuilt greeting");
  });

  /** A mod the check passes (its main never reaches the import) and the build refuses: only the build step stops it. */
  const lateImport = (dir: string) =>
    writeFiles(path.join(dir, "mods", "spare"), {
      "mod.json": modJson("spare", { main: "main.ts" }),
      "main.ts": 'export default { id: "spare", main() {} };\nexport const later = () => import("react");\n',
    });
  const REFUSED = "The mod \"spare\" does not build (mods/spare/main.ts):\nmain.ts:2: react is for a mod's ui part; its main part can't import it";

  it("dev opens nothing when a mod does not build, and says which", async () => {
    const dir = await harness();
    lateImport(dir);
    const f = fakeSpawn();
    const out = memoryStream();
    expect(await devCommand({ harnessDir: dir, out: out.stream, spawn: f.spawn })).toBe(1);
    expect(f.calls).toEqual([]);
    expect(out.text()).toContain(REFUSED);
  });

  it("a packaged harness carries the built mods, and they load from wherever it lands", async () => {
    const dir = await harness();
    const copy = path.join(root, `packaged-${++n}`);
    const deps: PackageDeps = {
      buildShell: async () => 0,
      build: async ({ config }) => {
        const extra = (config.extraResources as { from: string; to: string; filter: string[] }[]).find((r) => r.to === "harness")!;
        expect(extra.from).toBe(dir);
        expect(extra.filter.filter((f) => f.includes("dist"))).toEqual([]);
        // What electron-builder copies, without the sources: the app runs the built files alone.
        fs.cpSync(path.join(extra.from, "dist"), path.join(copy, "dist"), { recursive: true });
        for (const file of ["mods/hello/mod.json", "mods/example/mod.json"]) fs.cpSync(path.join(extra.from, file), path.join(copy, file));
        return [];
      },
    };
    const out = memoryStream();
    expect(await packageCommand({ harnessDir: dir, outDir: path.join(root, "artifacts"), env: {}, out: out.stream, deps })).toBe(0);
    fs.rmSync(dir, { recursive: true, force: true });
    const host = await loadMods(copy, ["hello", "example"]);
    expect(await host.call("hello", "greet", "there")).toBe("hi there");
    expect(await servedBlocks(host, "example")).toEqual(["card"]);
    await host.stop();
  });

  it("package stops before building the app when a mod does not build", async () => {
    const dir = await harness();
    lateImport(dir);
    let shell = 0;
    const out = memoryStream();
    const deps: PackageDeps = { buildShell: async () => (shell++, 0), build: async () => [] };
    expect(await packageCommand({ harnessDir: dir, outDir: path.join(root, "artifacts"), env: {}, out: out.stream, deps })).toBe(1);
    expect(shell).toBe(0);
    expect(out.text()).toContain(REFUSED);
  });

  it("run builds the declared mods aside: nothing is written into the harness, and a broken one is one warning", async () => {
    const dir = await harness();
    replaceIn(dir, "harness.config.ts", "hello: {} },", "hello: {}, cracked: {} },");
    writeFiles(path.join(dir, "mods", "cracked"), { "mod.json": modJson("cracked", { main: "main.ts" }), "main.ts": "export default (;\n" });
    const warnings: string[] = [];
    const harnessLoaded = await loadHarness(path.join(dir, MANIFEST));
    const host = await startRunMods({ harness: harnessLoaded, folder: path.join(root, `work-${++n}`), warn: (w) => warnings.push(w), coreMods: {} });
    expect(host.view().filter((m) => m.on).map((m) => m.id).sort()).toEqual(["example", "hello"]);
    expect(await host.call("hello", "greet", "run")).toBe("hi run");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^the mod "cracked" did not load: main\.ts: /);
    expect(fs.existsSync(path.join(dir, "dist"))).toBe(false);
    await host.stop();
  });
});
