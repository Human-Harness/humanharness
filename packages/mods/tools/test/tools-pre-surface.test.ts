import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const main = path.resolve(__dirname, "../../../shell/src/main");
const read = (f: string) => fs.readFile(path.join(main, f), "utf8");

/** The text from `start` to the end of the first balanced group `opener` finds (as tools-surface.test.ts). */
function group(text: string, start: number, opener = /[({]/): string {
  if (start < 0) throw new Error("not found");
  const open = text.slice(start).search(opener) + start;
  const close = text[open] === "(" ? ")" : "}";
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === text[open]) depth++;
    else if (text[i] === close && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error("unbalanced");
}

const count = (text: string, re: RegExp) => [...text.matchAll(new RegExp(re.source, "g"))].length;

describe("tools pre-steps surface (tools spec §6; D0)", () => {
  it("D0: with no mod that registers them, the core prepares and checks nothing but the refusal of a pre action", async () => {
    // task-deps.ts holds the TaskManager's deps. Each is a getter (board lanes copy its getters): the mod's, which it
    // registers only for a harness that declares pre or expects (main.test.ts).
    const index = (await Promise.all(["index.ts", "task-deps.ts"].map(read))).join("\n");
    const deps = group(index, index.indexOf("const taskDeps: TaskDeps = {"), /\{/);
    const prepare = group(deps, deps.indexOf("get prepare()"), /\{/);
    expect(prepare).toContain("const seam = d.modHost()?.preparer();");
    // Without one, only an action with pre is refused (tools-off.test.ts, shell/test/mods).
    expect(prepare).toContain("toolsOffPrepare(d.harness())");
    const ended = group(deps, deps.indexOf("get phaseEnded()"), /\{/);
    expect(ended).toContain("d.modHost()?.phaseEnder()");
    expect(count(index, /\bhasPre\(/)).toBe(0);
    expect(count(index, /\bhasExpects\(/)).toBe(0);
    // The task deps' `actions` are the loaded harness's, whose entries carry `pre` (the TaskManager's gate reads it).
    expect(deps).toContain("get actions() {\n      return d.harness().actions;\n    },");
  });

  it("the tools host gets the usage log, the engine and the scopes from the app", async () => {
    const mod = await read("../../../mods/tools/src/main.ts");
    const deps = group(mod, mod.indexOf("const host = createToolsHost("));
    expect(deps).toContain("usage: (record) => app.usage.append(");
    expect(deps).toContain("engine: () => code.engine(),");
    expect(deps).toContain("scoped: () => code.scoped(),");
    const parts = await read(path.join("mods", "code-parts.ts"));
    expect(parts).toContain('engine: async () => (await d.config.load()).engineId ?? "",');
    expect(parts).toContain("scoped: () => d.scoped(),");
  });

  it("the tools host emits no pre call live: pre calls go only to the first turn", async () => {
    const host = await read("../../../mods/tools/src/tools-host.ts");
    const called = group(host, host.indexOf("called: (e) =>"), /\{/);
    expect(called).toContain('if (e.caller === "pre")');
    expect(called.indexOf('if (e.caller === "pre")')).toBeLessThan(called.indexOf("d.emitToTask("));
  });
});
