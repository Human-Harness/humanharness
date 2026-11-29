import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const main = path.resolve(__dirname, "../src/main");

async function sources(): Promise<[string, string][]> {
  const out: [string, string][] = [];
  for (const f of await fs.readdir(main, { recursive: true })) {
    if (!f.endsWith(".ts")) continue;
    out.push([f, await fs.readFile(path.join(main, f), "utf8")]);
  }
  return out;
}

/** The shell's main, and the tools mod: its host registers the one channel besides handle() and the plugins'. */
async function ipcSources(): Promise<[string, string][]> {
  const toolsMod = path.resolve(__dirname, "../../mods/tools/src");
  const out = await sources();
  for (const f of await fs.readdir(toolsMod, { recursive: true })) {
    if (f.endsWith(".ts")) out.push([`mods/tools/src/${f}`, await fs.readFile(path.join(toolsMod, f), "utf8")]);
  }
  return out;
}

/** B5: every app channel is registered through index.ts's handle(), which answers only the app's page. */
describe("the IPC surface (plugins spec B5)", () => {
  it("no ipcMain or webContents.ipc use outside handle() and the plugin channel", async () => {
    const uses: string[] = [];
    for (const [f, text] of await ipcSources()) {
      for (const m of text.matchAll(/\b(ipcMain|\.ipc)\s*\.\s*(handle|handleOnce|on|once|addListener|prependListener|prependOnceListener)\(\s*("[^"]*"|[A-Za-z_.]+)/g)) {
        uses.push(`${f}:${m[3]}`);
      }
    }
    expect(uses.sort()).toEqual(["index.ts:channel", 'mods/tools/src/tool-host.ts:"hh-tools:rpc"', 'plugin-host.ts:"hh-plugin:rpc"']);
  });

  it("ipcMain is named only where those channels are registered", async () => {
    const named = (await ipcSources()).filter(([, text]) => /\bipcMain\b/.test(text)).map(([f]) => f);
    // app-lifecycle.ts only hands ipcMain to the plugin and tool hosts it builds.
    expect(named.sort()).toEqual(["app-lifecycle.ts", "index.ts", "mods/tools/src/tool-host.ts", "plugin-host.ts"]);
    // An alias (`const x = wc.ipc; x.on(…)`) would pass the test above: name `.ipc` only where it is allowed too.
    // plugin-host.ts registers on ipcMain, not on a webContents' own `.ipc`: nothing names `.ipc`.
    // The one exception is not Electron's: the tools mod's call of `ctx.ipc`, its own channels on the mod host.
    const own = (f: string, text: string) => (f === "mods/tools/src/main.ts" ? text.replaceAll("ctx.ipc(", "") : text);
    const ipc = (await ipcSources()).filter(([f, text]) => /\.ipc\b/.test(own(f, text))).map(([f]) => f);
    expect(ipc.sort()).toEqual([]);
  });
});

/** The text from `start` to the end of the first balanced group `opener` finds: the block a call or a function opens. */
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

/**
 * B9/P6: a plugin's prepared task starts only from the person's Start, through one channel that carries only a token. The
 * one other way in is a mod's `ctx.tasks.start`, from its main: no channel of the app carries a prompt.
 */
describe("the prepared task's one way in (plugins spec P6)", () => {
  it("startPrepared is called only in the hh:pluginsStartPrepared handler, the deps registerPluginsIpc gets and a mod's tasks.start", async () => {
    const all = await sources();
    // A call by name, optional (`?.(`) or by bracket (`["startPrepared"](`) all count.
    const CALL = /(?:\bstartPrepared|\[\s*(["'`])startPrepared\1\s*\])\s*(?:\?\.\s*)?\(/g;
    const calling = all.filter(([, text]) => new RegExp(CALL.source).test(text)).map(([f]) => f);
    const modStart = path.join("mods", "task-start.ts");
    expect(calling.sort()).toEqual(["app-ipc.ts", modStart, "plugin-ipc.ts", "task-board.ts", "task-manager.ts"]);
    const text = (f: string) => all.find(([n]) => n === f)![1];
    const count = (t: string) => [...t.matchAll(CALL)].length;

    const ipc = text("plugin-ipc.ts");
    const handler = group(ipc, ipc.indexOf('handle("hh:pluginsStartPrepared"'));
    expect(count(handler)).toBeGreaterThan(0);
    expect(count(ipc)).toBe(count(handler));

    // app-ipc.ts registers the app's channels.
    const index = text("app-ipc.ts");
    const register = group(index, index.indexOf("registerPluginsIpc(d.handle, d.pluginsCtl"));
    expect(count(register)).toBe(1);
    expect(count(index)).toBe(1);
    // A mod's way in: one call, made only through the `startTask` app-mods.ts gives the mods' services. It registers no
    // channel, and nothing else builds it, so no channel of the app reaches it.
    expect(count(text(modStart))).toBe(1);
    expect(text(modStart)).not.toMatch(/\bipcMain\b|\bhandle\(|"hh:/);
    expect(all.filter(([n, t]) => n !== modStart && /\bmodTaskStart\b/.test(t)).map(([n]) => n)).toEqual([path.join("mods", "app-mods.ts")]);
    expect([...text(path.join("mods", "app-mods.ts")).matchAll(/\bmodTaskStart\(/g)].length).toBe(1);
    expect(text(path.join("mods", "app-mods.ts"))).toMatch(/startTask: modTaskStart\(/);
    // task-manager.ts only declares it.
    expect(count(text("task-manager.ts"))).toBe(1);
    // task-board.ts declares it too (board mode, parallel spec §6) and passes it on to a lane by name, never calling it.
    const board = text("task-board.ts");
    expect(count(board)).toBe(1);
    // Every mention of the name is pinned: the Forwarded union's entry, and the method (its name, its parameter type and
    // the one `need` that hands it to the new lane). A call any other way would add one.
    const literal = (t: string) => [...t.matchAll(/startPrepared/g)].length;
    expect(literal(board)).toBe(4);
    expect([...board.matchAll(/\| "startPrepared"\n/g)].length).toBe(1);
    const method = group(board, board.indexOf("\n  startPrepared("), /\{/);
    expect(literal(method)).toBe(3);
    expect(method).toMatch(/\{\s*return this\.begin\(\(l\) => need\(l, "startPrepared"\)\(p\)\);\s*\}$/);
  });

  it("D0: index.ts installs panels only through PluginPanelsOnDemand, needed by the controller, per window in createWindow's plugins block", async () => {
    const index = (await sources()).find(([n]) => n === "index.ts")![1];
    expect(index).not.toMatch(/\.installPanels\s*\(/);
    expect([...index.matchAll(/\binstallPluginPanels\s*\(/g)].length).toBe(1);
    expect(index).toMatch(/new PluginPanelsOnDemand<BrowserWindow>\(\s*\(win\) => installPluginPanels\(win, pluginHost, pluginsCtl\),/);
    // needed() only from the controller's deps (app-lifecycle.ts builds the controller): a plugin with panels starting.
    const lifecycle = (await sources()).find(([n]) => n === "app-lifecycle.ts")![1];
    expect(index).not.toMatch(/\bpluginPanels\.needed\s*\(/);
    expect([...lifecycle.matchAll(/\bpluginPanels\.needed\s*\(/g)].length).toBe(1);
    expect(lifecycle).toMatch(/panelsNeeded: \(\) => pluginPanels\.needed\(\),/);
    // window.ts holds createWindow; index.ts hands it pluginPanels and a getter over pluginsCtl.
    const win = (await sources()).find(([n]) => n === "window.ts")![1];
    const create = group(win, win.indexOf("export async function createWindow(d: WindowDeps)"), /\{/);
    const at = create.indexOf("if (plugins) {");
    expect(at).toBeGreaterThan(0);
    expect(create.slice(0, create.indexOf("if (plugins) {"))).toMatch(/const plugins = d\.pluginsCtl;\s*$/);
    expect(index).not.toMatch(/\bpluginPanels\.window\s*\(/);
    expect([...win.matchAll(/\bpluginPanels\.window\s*\(/g)].length).toBe(1);
    expect(group(create, at, /\{/)).toMatch(/pluginPanels\.window\(win\)/);
  });

  it("profileFor passes a prepared task's tier on as the manifest tier", async () => {
    // task-deps.ts holds the TaskManager's deps.
    const deps = (await sources()).find(([n]) => n === "task-deps.ts")![1];
    const profileFor = group(deps, deps.indexOf("profileFor: async (action, floor, tier, policies)"), /\{/);
    expect(profileFor).toMatch(/manifestTier: manifestTier\(d\.harness\(\), action, tier\)/);
  });
});

/** Settings › Mods (minimal-core spec §4, §6): mods-ipc.ts registers every hh:mod* channel, and none carries a path. */
describe("the Settings › Mods channels", () => {
  it("are exactly the protocol's hh:mod* invoke channels, registered in mods-ipc.ts", async () => {
    const channels = await fs.readFile(path.resolve(__dirname, "../../protocol/src/channels.ts"), "utf8");
    const declared = [...channels.matchAll(/^\s*"(hh:mods?[A-Z]?[A-Za-z]*)":\s*Mods\[/gm)].map((m) => m[1]).sort();
    expect(declared).toEqual(["hh:modAddLocal", "hh:modRemoveLocal", "hh:modReviewLocal", "hh:modSet", "hh:mods"]);
    const ipc = (await sources()).find(([f]) => f === path.join("mods", "mods-ipc.ts"))![1];
    const registered = [...ipc.matchAll(/handle\("(hh:[A-Za-z]+)"/g)].map((m) => m[1]).sort();
    expect(registered).toEqual(declared);
  });
  it("the renderer adds a local mod with a token only: the preload sends no path", async () => {
    const preload = await fs.readFile(path.resolve(__dirname, "../src/preload/index.ts"), "utf8");
    expect(preload).toContain('addLocal: (token) => invoke("hh:modAddLocal", token)');
    // With an id (0b2): a mod already in the home folder; main checks the id against its own folder, never a path.
    expect(preload).toContain('reviewLocal: (id) => (id === undefined ? invoke("hh:modReviewLocal") : invoke("hh:modReviewLocal", id))');
  });
  it("hh:modReloaded is a channel the preload only listens on (minimal-core 0b2)", async () => {
    const channels = await fs.readFile(path.resolve(__dirname, "../../protocol/src/channels.ts"), "utf8");
    expect(channels).toMatch(/^\s*"hh:modReloaded": ModReloaded;/m);
    const preload = await fs.readFile(path.resolve(__dirname, "../src/preload/index.ts"), "utf8");
    expect(preload).toContain('onReloaded: (fn) => subscribe("hh:modReloaded", fn)');
    expect(preload).not.toMatch(/invoke\("hh:modReloaded"/);
  });
});

/** The home history and safe mode (minimal-core 0b2): invoke channels handled in main, pushes the preload only listens on. */
describe("the home history and safe-mode channels", () => {
  it("are declared, sent by the preload and handled in main", async () => {
    const channels = await fs.readFile(path.resolve(__dirname, "../../protocol/src/channels.ts"), "utf8");
    const preload = await fs.readFile(path.resolve(__dirname, "../src/preload/index.ts"), "utf8");
    // app-ipc.ts registers the app's channels.
    const index = (await sources()).find(([n]) => n === "app-ipc.ts")![1];
    for (const [ch, call] of [
      ["hh:homeHistory", 'homeHistory: () => invoke("hh:homeHistory")'],
      ["hh:homeUndo", 'homeUndo: () => invoke("hh:homeUndo")'],
      ["hh:safeMode", 'safeMode: () => invoke("hh:safeMode")'],
    ] as const) {
      expect(channels).toMatch(new RegExp(`^\\s*"${ch}":`, "m"));
      expect(preload).toContain(call);
      expect(index).toContain(`handle("${ch}"`);
    }
    for (const [ch, call] of [
      ["hh:homeHistoryChanged", 'onHomeHistory: (fn) => subscribe("hh:homeHistoryChanged", fn)'],
      ["hh:safeModeEntered", 'onSafeMode: (fn) => subscribe("hh:safeModeEntered", () => fn())'],
    ] as const) {
      expect(channels).toMatch(new RegExp(`^\\s*"${ch}":`, "m"));
      expect(preload).toContain(call);
      expect(preload).not.toContain(`invoke("${ch}"`);
    }
  });
});

/** The layout the screen shows (minimal-core spec §5.2): one invoke channel, in the table, the preload and main. */
describe("the hh:layout channel", () => {
  it("is declared in channels.ts, sent by the preload and handled in main", async () => {
    const channels = await fs.readFile(path.resolve(__dirname, "../../protocol/src/channels.ts"), "utf8");
    expect(channels).toMatch(/^\s*"hh:layout":/m);
    const preload = await fs.readFile(path.resolve(__dirname, "../src/preload/index.ts"), "utf8");
    expect(preload).toContain('layout: () => invoke("hh:layout")');
    // app-ipc.ts registers the app's channels.
    const index = (await sources()).find(([n]) => n === "app-ipc.ts")![1];
    expect(index).toMatch(/handle\("hh:layout", \(\) => shownLayout\(/);
  });
  it("hh:layoutPick is an invoke channel and hh:layoutChanged one the preload only listens on (0b2)", async () => {
    const channels = await fs.readFile(path.resolve(__dirname, "../../protocol/src/channels.ts"), "utf8");
    expect(channels).toMatch(/^\s*"hh:layoutPick":/m);
    expect(channels).toMatch(/^\s*"hh:layoutChanged": LayoutView;/m);
    const preload = await fs.readFile(path.resolve(__dirname, "../src/preload/index.ts"), "utf8");
    expect(preload).toContain('layoutPick: (name) => invoke("hh:layoutPick", name)');
    expect(preload).toContain('onLayoutChanged: (fn) => subscribe("hh:layoutChanged", fn)');
    expect(preload).not.toMatch(/invoke\("hh:layoutChanged"/);
    const all = await sources();
    const index = all.find(([n]) => n === "app-ipc.ts")![1];
    expect(index).toMatch(/handle\("hh:layoutPick", /);
    // mods/app-mods.ts holds the layouts' watch and safe mode, which send the layout.
    const mods = all.find(([n]) => n === path.join("mods", "app-mods.ts"))![1];
    expect(mods).toContain('sendToWindow("hh:layoutChanged"');
  });
});
