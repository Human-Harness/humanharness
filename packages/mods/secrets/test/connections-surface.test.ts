import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const main = path.resolve(__dirname, "../../../shell/src/main");
const read = (f: string) => fs.readFile(path.join(main, f), "utf8");

/** The text from `start` to the end of the first balanced group `opener` finds (as hatches-surface.test.ts). */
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

describe("connections surface (tools spec §9, D0)", () => {
  it("D0: connections channels are registered only under hasSecrets", async () => {
    // index.ts and app-lifecycle.ts, which holds its start-up blocks.
    const index = (await Promise.all(["index.ts", "app-lifecycle.ts"].map(read))).join("\n");
    expect(count(index, /registerConnectionsIpc\(/)).toBe(1);
    expect(index).toContain("  if (hasSecrets(harness)) registerConnectionsIpc(handle, connections());\n");
    // The core's controller (and so its push) is built only there. A connect step's check is the secrets mod's: it
    // registers the kind, and only with a key (main.test.ts).
    expect(index).not.toMatch(/secretsSet|allSet\(/);
    expect(count(index, /\bconnections\(\)/)).toBe(2); // the definition and that call
    const mod = await fs.readFile(path.resolve(__dirname, "../src/main.ts"), "utf8");
    expect(count(mod, /setupStep\("connect",/)).toBe(1);
    expect(count(index, /new ConnectionsController\(/)).toBe(1);
    const ctl = group(index, index.indexOf("function connections(): ConnectionsController"), /\{/);
    expect(count(ctl, /new ConnectionsController\(/)).toBe(1);
    // The window hears of a change on one channel, named only in the controller's deps.
    expect(count(index, /"hh:connections[A-Za-z]*"/)).toBe(1);
    expect(count(ctl, /"hh:connectionsChange"/)).toBe(1);
    // No other main file registers or names a connections channel (in a string; a comment may mention one), but
    // mods/app-channels.ts, which lists them while they leave the core (it registers them only under hasSecrets: its tests).
    for (const f of (await fs.readdir(main, { recursive: true })).filter((f) => f.endsWith(".ts"))) {
      if (f === "index.ts" || f === "app-lifecycle.ts" || f === path.join("secrets", "connections-ipc.ts") || f === path.join("mods", "app-channels.ts")) continue;
      expect(await read(f), f).not.toMatch(/["'`]hh:connections/);
    }
  });

  it("D0: the SecretStore is built only for plugins or secrets", async () => {
    // index.ts and app-lifecycle.ts, which holds its start-up blocks.
    const index = (await Promise.all(["index.ts", "app-lifecycle.ts"].map(read))).join("\n");
    expect(count(index, /new SecretStore\(/)).toBe(1);
    const store = group(index, index.indexOf("function secretStore(): SecretStore | null"), /\{/);
    expect(store).toMatch(
      /^function secretStore\(\): SecretStore \| null \{\s*if \(!pluginsAccepted\(harness\) && \(hooks\.pluginDirs\?\.length \?\? 0\) === 0 && !hasSecrets\(harness\)\) return null;/,
    );
    expect(count(store, /new SecretStore\(/)).toBe(1);
    // Reached only through secretStore(): the plugins' controller, the connections' controller and the tools host
    // (built only under hasTools, tools-surface.test.ts).
    expect(count(index, /\bsecretStore\(\)/)).toBe(4); // the definition and those three
    // No other main file builds one.
    for (const f of (await fs.readdir(main, { recursive: true })).filter((f) => f.endsWith(".ts") && f !== "index.ts" && f !== "app-lifecycle.ts")) {
      expect(await read(f), f).not.toMatch(/new SecretStore\(/);
    }
  });

  it("appState carries connections only when the harness declares secrets (D0)", async () => {
    // index.ts and app-state.ts, which holds appState.
    const index = (await Promise.all(["index.ts", "app-state.ts"].map(read))).join("\n");
    const state = group(index, index.indexOf("async function appState(): Promise<AppState>"), /\{/);
    expect(state).toContain("...(hasSecrets(harness) ? { connections: { count: harness.secrets!.length } } : {}),");
    expect(count(index, /\bconnections: \{ count:/)).toBe(1);
  });
});
