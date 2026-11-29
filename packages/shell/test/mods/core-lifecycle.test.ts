// The core-only lifecycle and state seams (mods step 6a, job api-lifecycle): the base's moments a mod's own process
// follows (the harness backend), the live tools info, and AppState while a feature's mod is off. And an app with no
// mod as before.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CoreMainCtx } from "@humanharness/mod-sdk/core";
import type { AppState } from "@humanharness/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { whileModsOn } from "../../src/main/app-state";
import { type CoreAppParts, coreAppFor } from "../../src/main/mods/core-app";
import { createCoreEvents } from "../../src/main/mods/core-events";
import { type HostDeps, ModHost } from "../../src/main/mods/host";

afterEach(() => vi.restoreAllMocks());

const deps = (over: Partial<HostDeps> = {}): HostDeps => ({
  config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) },
  services: () => ({}),
  notice: vi.fn(),
  changed: vi.fn(),
  hookMs: 5,
  coreApp: (id) => coreAppFor({ harness: { name: "Demo" } } as unknown as CoreAppParts, id),
  ...over,
});

async function loaded(over: Partial<HostDeps> = {}) {
  const h = new ModHost(deps(over));
  await h.start([]);
  const mod = (id: string): CoreMainCtx<unknown> => {
    let ctx!: CoreMainCtx<unknown>;
    h.registerForTest(id, id, (c) => void (ctx = c as CoreMainCtx<unknown>), { core: true });
    return ctx;
  };
  return { h, mod };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const state = (h: ModHost, id: string) => h.view().find((m) => m.id === id)!;

/** A core mod from a file: it writes down each appReady it hears on `globalThis`. */
async function fileMod(id = "late") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hh-lifecycle-"));
  await fs.writeFile(path.join(dir, "main.mjs"), `export default { id: "${id}", main(ctx) { ctx.on.appReady(() => globalThis.__hhReady.push("${id}")); } };\n`);
  const heard: string[] = [];
  (globalThis as { __hhReady?: string[] }).__hhReady = heard;
  const list = [
    { json: { id, name: id, version: "1.0.0", apiVersion: 1 as const, requires: [], history: false, main: "main.mjs" }, dir, origin: "core" as const, shipped: "core" as const, config: undefined },
  ];
  return { list, heard };
}

describe("the base's moments for a core mod", () => {
  it("says appReady, baseRebase and scopesChanged to each mod that listens", async () => {
    const { h, mod } = await loaded();
    const heard: string[] = [];
    const ctx = mod("runner");
    ctx.on.appReady(() => void heard.push("ready"));
    ctx.on.baseRebase(() => void heard.push("rebase"));
    ctx.on.scopesChanged(() => void heard.push("scopes"));
    h.appReady();
    h.baseRebase();
    h.scopesChanged();
    await sleep(1);
    expect(heard).toEqual(["ready", "rebase", "scopes"]);
  });

  it("has no time limit and no strikes: a process may take as long as it does to start; a throw is only logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { h, mod } = await loaded();
    let done = 0;
    const ctx = mod("runner");
    ctx.on.appReady(() => sleep(20).then(() => void done++));
    ctx.on.baseRebase(() => Promise.reject(new Error("a path: /secret")));
    ctx.on.scopesChanged(() => {
      throw new Error("no");
    });
    for (let i = 0; i < 4; i++) {
      h.appReady();
      h.baseRebase();
      h.scopesChanged();
    }
    await sleep(40);
    expect(done).toBe(4);
    expect(state(h, "runner")).toMatchObject({ on: true });
    expect(state(h, "runner").problem).toBeUndefined();
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain("/secret");
  });

  it("awaits baseLeave, past the hook limit, and never rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { h, mod } = await loaded();
    const order: string[] = [];
    mod("slow").on.baseLeave(async () => {
      await sleep(20);
      order.push("stopped");
    });
    mod("broken").on.baseLeave(() => {
      throw new Error("no");
    });
    await expect(h.baseLeave()).resolves.toBeUndefined();
    order.push("left");
    expect(order).toEqual(["stopped", "left"]);
    expect(state(h, "slow")).toMatchObject({ on: true });
  });

  it("a listener taken back hears nothing more", async () => {
    const { h, mod } = await loaded();
    const heard = vi.fn();
    const off = mod("runner").on.baseRebase(heard);
    off();
    h.baseRebase();
    await sleep(1);
    expect(heard).not.toHaveBeenCalled();
  });

  it("tells a mod loaded after the app was ready (the host restarted, or the mod switched on)", async () => {
    const { list, heard } = await fileMod();
    // Restarted: the new host is built after the app said it.
    const restarted = new ModHost(deps({ hookMs: 5_000, appReady: () => true, coreOn: () => true }));
    await restarted.start(list);
    await sleep(1);
    expect(heard).toEqual(["late"]);
    // Switched on later in a host that heard it.
    heard.length = 0;
    const h = new ModHost(deps({ hookMs: 5_000, coreOn: () => false }));
    await h.start(list);
    h.appReady();
    await h.set("late", true);
    await sleep(1);
    expect(heard).toEqual(["late"]);
  });

  it("says nothing to a mod loaded before the app is ready", async () => {
    const { list, heard } = await fileMod();
    const h = new ModHost(deps({ hookMs: 5_000, coreOn: () => true, appReady: () => false }));
    await h.start(list);
    await sleep(1);
    expect(heard).toEqual([]);
    h.appReady();
    await sleep(1);
    expect(heard).toEqual(["late"]);
  });

  it("is a core mod's only: a harness or local mod has none", async () => {
    const h = new ModHost(deps());
    await h.start([]);
    let on!: object;
    h.registerForTest("local", "Local", (ctx) => void (on = ctx.on));
    for (const name of ["appReady", "baseLeave", "baseRebase", "scopesChanged"]) expect(on, name).not.toHaveProperty(name);
  });
});

describe("the core says the base's moments (CoreEvents)", () => {
  it("hands each to the mod host and remembers that the app is ready", async () => {
    const heard: string[] = [];
    const host = {
      appReady: () => void heard.push("ready"),
      baseLeave: async () => void heard.push("leave"),
      baseRebase: () => void heard.push("rebase"),
      scopesChanged: () => void heard.push("scopes"),
    };
    const events = createCoreEvents({ host: () => host });
    expect(events.wasReady()).toBe(false);
    events.appReady();
    await events.baseLeave();
    events.baseRebase();
    events.scopesChanged();
    expect(heard).toEqual(["ready", "leave", "rebase", "scopes"]);
    expect(events.wasReady()).toBe(true);
  });

  it("does nothing with no host (D0), and a failing host never reaches the call site", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const none = createCoreEvents({ host: () => null });
    none.appReady();
    none.baseRebase();
    none.scopesChanged();
    await expect(none.baseLeave()).resolves.toBeUndefined();
    const broken = createCoreEvents({
      host: () => ({
        appReady: () => {
          throw new Error("no");
        },
        baseLeave: async () => Promise.reject(new Error("no")),
      }),
    });
    expect(() => broken.appReady()).not.toThrow();
    await expect(broken.baseLeave()).resolves.toBeUndefined();
  });
});

describe("a tools mod's live info (ctx.app.toolsInfo)", () => {
  it("is what the mod gives while it is on; one mod's at a time", async () => {
    const { h, mod } = await loaded();
    expect(h.toolsInfo()).toBeUndefined();
    let off: string | undefined;
    const give = mod("runner").app.toolsInfo(() => ({ ids: ["a"], ...(off ? { off } : {}) }));
    expect(h.toolsInfo()).toEqual({ ids: ["a"] });
    off = "Tools are off";
    expect(h.toolsInfo()).toEqual({ ids: ["a"], off: "Tools are off" });
    expect(() => mod("other").app.toolsInfo(() => ({ ids: [] }))).toThrow("Another mod already provides toolsInfo");
    give();
    expect(h.toolsInfo()).toBeUndefined();
  });

  it("reads as none when the mod's answer throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { h, mod } = await loaded();
    mod("runner").app.toolsInfo(() => {
      throw new Error("no");
    });
    expect(h.toolsInfo()).toBeUndefined();
  });
});

describe("AppState while a feature's mod is off", () => {
  const full = { tools: { ids: ["a"] }, connections: { count: 1 }, hatches: { backend: true, enginePresets: true }, name: "App" } as unknown as AppState;
  const host = (off: string[], info?: { ids: string[]; off?: string }) => ({ switchedOff: (id: string) => off.includes(id), toolsInfo: () => info });

  it("is as before with no host, or with none of the three mods off (D0)", () => {
    expect(whileModsOn(full, null)).toEqual(full);
    expect(whileModsOn(full, undefined)).toEqual(full);
    expect(whileModsOn(full, {})).toEqual(full);
    expect(whileModsOn(full, host([]))).toEqual(full);
  });

  it("drops each field only with its own mod off", () => {
    expect(whileModsOn(full, host(["tools"]))).toEqual({ name: "App", connections: { count: 1 }, hatches: { backend: true, enginePresets: true } });
    expect(whileModsOn(full, host(["secrets"]))).toEqual({ name: "App", tools: { ids: ["a"] }, hatches: { backend: true, enginePresets: true } });
    expect(whileModsOn(full, host(["backend"]))).toEqual({ name: "App", tools: { ids: ["a"] }, connections: { count: 1 }, hatches: { enginePresets: true } });
  });

  it("drops `hatches` when the backend was the only one, and adds no field the harness has none of", () => {
    expect(whileModsOn({ hatches: { backend: true } } as unknown as AppState, host(["backend"]))).toEqual({});
    expect(whileModsOn({} as AppState, host(["tools", "secrets", "backend"]))).toEqual({});
  });

  it("takes the tools mod's live info in place of the core's", () => {
    expect(whileModsOn(full, host([], { ids: ["b"], off: "crashed" }))).toMatchObject({ tools: { ids: ["b"], off: "crashed" } });
    expect(whileModsOn({} as AppState, host([], { ids: ["b"] }))).toEqual({ tools: { ids: ["b"] } });
  });

  it("switchedOff: only a mod the app has, and has off", async () => {
    const { list } = await fileMod("tools");
    const h = new ModHost(deps({ hookMs: 5_000, coreOn: () => false }));
    await h.start(list);
    expect(h.switchedOff("tools")).toBe(true);
    expect(h.switchedOff("secrets")).toBe(false);
    await h.set("tools", true);
    expect(h.switchedOff("tools")).toBe(false);
  });
});
