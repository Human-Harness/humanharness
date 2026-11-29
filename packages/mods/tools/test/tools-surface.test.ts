import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const main = path.resolve(__dirname, "../../../shell/src/main");
const read = (f: string) => fs.readFile(path.join(main, f), "utf8");

/** The text from `start` to the end of the first balanced group `opener` finds (as connections-surface.test.ts). */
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

describe("tools surface (tools spec §4, §5; D0)", () => {
  it("D0: the core builds no tools host, channel or sandbox; its list names the mod's scheme as plain data", async () => {
    // index.ts and app-lifecycle.ts, the main entry's start-up. The tools mod builds them all, and only with tools (main.test.ts).
    const index = (await read("index.ts")) + (await read("app-lifecycle.ts"));
    for (const re of [/createToolsHost\(/, /registerToolsIpc\(/, /new ToolHost\(/, /\btoolsHost = /, /\bTOOL_SCHEME\b/]) expect(count(index, re), re.source).toBe(0);
    // The scheme is registered before ready through the mods' list (mods/mod-scheme.ts), only for a declared mod.
    expect(await read(path.join("mods", "core-mod-list.ts"))).toContain('scheme: "hh-tools"');
    // No main file names a tools channel or the scheme in a string, but the two lists: mods/app-channels.ts (registered
    // only under hasTools: its tests) and mods/core-mod-list.ts.
    for (const f of (await fs.readdir(main, { recursive: true })).filter((f) => f.endsWith(".ts"))) {
      if (f === path.join("mods", "app-channels.ts") || f === path.join("mods", "core-mod-list.ts")) continue;
      expect(await read(f), f).not.toMatch(/["'`](hh:tools|hh-tools)/);
    }
  });

  it("AppState.tools only under hasTools; the runtime's options take no tools of the core's", async () => {
    // app-state.ts holds appState: what the manifest declares, off until the mod answers (`ctx.app.toolsInfo`).
    const appState = await read("app-state.ts");
    const state = group(appState, appState.indexOf("async function appState(): Promise<AppState>"), /\{/);
    expect(state).toContain("...(hasTools(harness) ? { tools: { ids: Object.keys(harness.tools ?? {}).sort(), off: TOOLS_OFF } } : {}),");
    expect(count(appState, /\btools: \{ ids:/)).toBe(1);
    // The `tools` MCP server is the mod's, through `ctx.app.taskServer` (core-code-seams.test.ts).
    const wiring = await read("runtime-wiring.ts");
    expect(wiring).toContain("...(await withModTaskServer(() => d.modHost())),");
    expect(count((await read("index.ts")) + wiring, /workspaceOptions\(\)/)).toBe(0);
  });

  it("Decision 7: the tools' Attention item goes only to the shared store (board and single mode; plain mode has none, D0)", async () => {
    // app-lifecycle.ts, the main entry's start-up, builds the stores; the mod raises through `ctx.app.attention`.
    const start = await read("app-lifecycle.ts");
    expect(start).toContain('if (hasTools(harness)) stores.registerKnown("tool", (id) => id === harness.id);');
    // That answers only with the shared store, for the current base.
    const parts = await read(path.join("mods", "code-parts.ts"));
    expect(parts).toContain("return base && d.sharedAttention ? d.sharedAttention.forBase(base, create) : null;");
  });
});
