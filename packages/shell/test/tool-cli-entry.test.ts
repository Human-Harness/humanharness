import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const main = path.join(__dirname, "../src/main");
const tools = path.join(__dirname, "../../mods/tools/src");
/** Each import of a file, and whether the compiler erases it: a whole-statement type import (`import type …`,
 * `export type …`) or a type query (`typeof import("…")`) never loads its module at run time. */
const importsOf = (text: string) =>
  [...text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']|(\btypeof\s+)?\bimport\s*\(\s*["']([^"']+)["']\s*\)|(?:^|\n)\s*import\s*["']([^"']+)["']/g)].map((m) => ({
    spec: m[1] ?? m[3] ?? m[4],
    typeOnly: m[1] !== undefined ? /^\s*(?:import|export)\s+type\s/.test(m[0]) : m[2] !== undefined,
  }));

describe("@humanharness/mod-tools/cli: the CLI's entry into the registry (A1)", () => {
  it("loads without Electron and exports the registry's parts", async () => {
    const mod = await import("../../mods/tools/src/tool-cli");
    for (const name of ["ToolRegistry", "ToolBroker", "ToolTrace", "toolFiles", "runPreSteps", "runToolStep", "preparedSection", "readToolsJson", "prepareTask"]) expect(typeof (mod as Record<string, unknown>)[name], name).toBe("function");
  });

  it("exports the broker's parts the CLI reads, and the shell's entry the core pieces alone", async () => {
    const mod = (await import("../../mods/tools/src/tool-cli")) as Record<string, unknown>;
    expect(typeof mod.runFile).toBe("function");
    for (const name of ["FIXTURE_BYTES", "FIXTURE_FILES"]) expect(typeof mod[name], name).toBe("number");
    const core = (await import("../src/main/tool-code")) as Record<string, unknown>;
    expect(Object.keys(core).sort()).toEqual(["isPublicHost", "toolsShellCode"]);
    expect(Object.keys(core.toolsShellCode as object).sort()).toEqual(["expectsMissRecord", "plainLine", "preRecord"]);
    const pkg = JSON.parse(await fs.readFile(path.join(main, "../../package.json"), "utf8")) as { exports: Record<string, string> };
    expect(pkg.exports["./tool-code"]).toBe("./src/main/tool-code.ts");
  });

  // tool-registry.ts takes ToolHostCall/ToolHostAnswer from tool-host.ts, which takes Electron's types (`import type`,
  // `typeof import("electron")`): all erased, so neither tool-host.ts nor electron loads. A value import of electron anywhere still fails.
  // The shell's entry and the broker's own files take no electron at all, not even its types.
  it("no file of its import graph, nor of the shell's code the CLI binds, imports electron (types aside) or node:vm", async () => {
    const seen = new Set<string>();
    const walk = async (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = await fs.readFile(file, "utf8");
      for (const { spec, typeOnly } of importsOf(text)) {
        const strict = file.startsWith(path.join(tools, "broker") + path.sep) || file === path.join(tools, "fixture-files.ts") || file === path.join(main, "tool-code.ts");
        if (!typeOnly || strict) expect(spec, `${path.basename(file)} imports ${spec}`).not.toMatch(/^electron(\/|$)/);
        expect(spec, `${path.basename(file)} imports ${spec}`).not.toMatch(/^(node:)?vm$/);
        if (spec.startsWith(".")) await walk(path.resolve(path.dirname(file), spec.endsWith(".ts") ? spec : `${spec}.ts`));
      }
    };
    await walk(path.join(tools, "tool-cli.ts"));
    // `toolsShellCode` (`@humanharness/shell/tool-code`): what the CLI hands `bindShellCode`.
    await walk(path.join(main, "tool-code.ts"));
    for (const f of ["tool-cli.ts", "tool-registry.ts", "tool-broker.ts", "tool-trace.ts", "tool-files.ts", "pre-steps.ts", "prepared-section.ts", "tools-json.ts"]) expect(seen.has(path.join(tools, f)), f).toBe(true);
    for (const f of ["broker/broker.ts", "broker/broker-checks.ts", "broker/broker-fetch.ts", "broker/broker-exec.ts", "fixture-files.ts"]) expect(seen.has(path.join(tools, f)), f).toBe(true);
    expect(seen.has(path.join(main, "tool-code.ts"))).toBe(true);
  });

  it("the import scan sees each import form, and only whole-statement type imports as type-only", () => {
    expect(importsOf('import a from "x";\nimport type { B } from "y";\nexport type { C } from "z";\nimport { type D } from "u";\nimport "w";\nconst c = await import("v");\ntype E = typeof import("t");')).toEqual([
      { spec: "x", typeOnly: false },
      { spec: "y", typeOnly: true },
      { spec: "z", typeOnly: true },
      { spec: "u", typeOnly: false },
      { spec: "w", typeOnly: false },
      { spec: "v", typeOnly: false },
      { spec: "t", typeOnly: true },
    ]);
  });

  it("no shell source, nor the tools mod's, imports plugin.config or node:vm (the app never runs authoring code)", async () => {
    for (const src of [path.join(main, ".."), tools]) {
      const all = (await fs.readdir(src, { recursive: true })).filter((f) => /\.(ts|tsx|js|mjs)$/.test(f));
      expect(all.length).toBeGreaterThan(20);
      for (const f of all) {
        const specs = importsOf(await fs.readFile(path.join(src, f), "utf8")).map((i) => i.spec);
        expect(specs.filter((spec) => /plugin\.config|^(node:)?vm$/.test(spec!)), f).toEqual([]);
      }
    }
  });

  // The scan reads import statements; this loads the real graph (end follow-up M1): a fresh Node with tsx and a resolve
  // hook that refuses electron and vm, whatever form asks for them (import, dynamic import, require, createRequire).
  describe("under Node with electron and vm refused at resolve", () => {
    // The CLI, which takes both the entry and the shell's code.
    const cli = path.join(__dirname, "../../cli");
    const BLOCK = `import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    if (/^(node:)?vm$/.test(specifier) || /^electron(\\/|$)/.test(specifier)) throw new Error("blocked: " + specifier);
    return next(specifier, context);
  },
});
`;
    /** Runs `code` (an ES module) in a fresh Node from the CLI's package with the hook on; its stdout, or the throw. */
    const node = async (code: string) => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hh-tool-cli-entry-"));
      try {
        const block = path.join(dir, "block.mjs");
        await fs.writeFile(block, BLOCK);
        await fs.writeFile(path.join(dir, "uses-vm.ts"), 'import { createRequire } from "node:module";\nexport const vm: unknown = createRequire(import.meta.url)("vm");\n');
        return execFileSync(process.execPath, ["--import", "tsx", "--import", block, "--input-type=module", "-e", code.replaceAll("$DIR", dir)], { cwd: cli, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    };

    it("the hook works: electron, node:vm and a TS file's require of vm are refused", async () => {
      const out = await node(`
for (const load of [() => import("electron"), () => import("node:vm"), () => import("$DIR/uses-vm.ts")]) {
  try { await load(); console.log("loaded"); } catch (e) { console.log(String(e.message).match(/blocked: \\S+/)?.[0] ?? e.message); }
}`);
      expect(out.trim().split("\n")).toEqual(["blocked: electron", "blocked: node:vm", "blocked: vm"]);
    }, 60_000);

    it("@humanharness/mod-tools/cli loads with the shell's code bound, and exports the registry's parts", async () => {
      const out = await node(`const m = await import("@humanharness/mod-tools/cli"); m.bindShellCode((await import("@humanharness/shell/tool-code")).toolsShellCode); console.log(Object.keys(m).filter((k) => typeof m[k] === "function").sort().join(","));`);
      for (const name of ["ToolRegistry", "ToolBroker", "ToolTrace", "toolFiles", "runPreSteps", "preparedSection", "prepareTask", "readToolsJson", "readToolRecordings", "recordedToolTransport"]) expect(out.trim().split(","), name).toContain(name);
    }, 60_000);
  });
});
