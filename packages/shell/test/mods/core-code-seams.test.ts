// The core-only seams a mod that runs the harness's own code needs (mods step 6a, job api-agent): one fixture core mod
// per seam, and an app with no mod as before.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CoreMainCtx, CorePreparedTask, CoreTaskServer } from "@humanharness/mod-sdk/core";
import { TOOL_SCHEME } from "../../../mods/tools/src/tool-protocol";
import { type CoreAppParts, coreAppFor } from "../../src/main/mods/core-app";
import { CORE_MOD_LIST } from "../../src/main/mods/core-mod-list";
import { type HostDeps, ModHost } from "../../src/main/mods/host";
import { withModSchemes } from "../../src/main/mods/mod-scheme";
import { withModTaskServer } from "../../src/main/mods/wiring";

async function loaded(parts: Partial<CoreAppParts> = {}, over: Partial<HostDeps> = {}) {
  const h = new ModHost({
    config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) },
    services: () => ({}),
    notice: vi.fn(),
    changed: vi.fn(),
    hookMs: 5,
    coreApp: (id) => coreAppFor({ harness: { name: "Demo" }, ...parts } as unknown as CoreAppParts, id),
    ...over,
  });
  await h.start([]);
  const mod = (id: string): CoreMainCtx<unknown> => {
    let ctx!: CoreMainCtx<unknown>;
    h.registerForTest(id, id, (c) => void (ctx = c as CoreMainCtx<unknown>), { core: true });
    return ctx;
  };
  return { h, mod };
}

const later = <T>(value: T, ms = 40) => new Promise<T>((r) => setTimeout(() => r(value), ms));
const state = (h: ModHost, id: string) => h.view().find((m) => m.id === id)!;

describe("the task sessions' separate MCP server (ctx.app.taskServer)", () => {
  const server: CoreTaskServer = { catalogue: "/tmp/catalogue.json", request: async () => "ok", entry: "/tmp/server.js" };

  /** The server the options carry, and what a request through it answers. */
  const offered = async (h: ModHost) => {
    const { tools } = await withModTaskServer(() => h);
    return { ...tools, answer: await tools?.request({}, { key: "main" }) };
  };

  it("adds nothing without a provider, or without a mod host (D0)", async () => {
    const { h, mod } = await loaded();
    mod("quiet");
    expect(await withModTaskServer(() => h)).toEqual({});
    expect(await withModTaskServer(() => null)).toEqual({});
  });

  it("feeds the runtime's `tools` option while the mod is on", async () => {
    const { h, mod } = await loaded();
    let on = false;
    mod("runner").app.taskServer(async () => (on ? server : undefined));
    expect(await withModTaskServer(() => h)).toEqual({});
    on = true;
    expect(await offered(h)).toEqual({ ...server, request: expect.any(Function), answer: "ok" });
    await h.stop();
    expect(await withModTaskServer(() => h)).toEqual({});
  });

  it("is one mod's at a time, and a provider that throws adds nothing", async () => {
    const { h, mod } = await loaded();
    const off = mod("runner").app.taskServer(async () => {
      throw new Error("no catalogue");
    });
    const other = mod("other");
    expect(() => other.app.taskServer(async () => server)).toThrow("Another mod already provides");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await withModTaskServer(() => h)).toEqual({});
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    off();
    other.app.taskServer(async () => server);
    expect(await offered(h)).toEqual({ ...server, request: expect.any(Function), answer: "ok" });
  });

  it("is what the runtime's options spread after the core's own, so only task and job slots get it", () => {
    // runtime/src/workspace.ts opens `RuntimeOptions.tools` for task and job slots only.
    const wiring = fs.readFileSync(path.resolve(__dirname, "../../src/main/runtime-wiring.ts"), "utf8");
    expect(wiring).toContain("      // A core mod's own server (`ctx.app.taskServer`).\n      ...(await withModTaskServer(() => d.modHost())),\n");
    expect(wiring).not.toMatch(/\btools \? \{ tools \}/);
  });
});

const prepared: CorePreparedTask = { text: "## Prepared data", items: [], views: [] };
const info = { action: "study", scope: "main", task: "t1" };

describe("a new task's preparation (ctx.app.prepareTask and phaseEnded)", () => {
  it("is absent with no mod that registered it", async () => {
    const { h, mod } = await loaded();
    mod("quiet");
    expect(h.preparer()).toBeUndefined();
    expect(h.phaseEnder()).toBeUndefined();
  });

  it("answers what the mod answers, with no time limit and no strikes", async () => {
    const { h, mod } = await loaded();
    const seen: unknown[] = [];
    mod("runner").app.prepareTask(async (o) => {
      seen.push(o);
      return later(prepared);
    });
    expect(await h.preparer()!(info)).toEqual(prepared);
    expect(seen).toEqual([info]);
    expect(state(h, "runner")).toMatchObject({ on: true });
  });

  it("never throws: a throw refuses the start with the app's own words", async () => {
    const { h, mod } = await loaded();
    mod("runner").app.prepareTask(async () => {
      throw new Error("secret-value-in-here");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 5; i++) expect(await h.preparer()!(info)).toEqual({ text: "", items: [], views: [], failed: "the pre-steps could not run" });
    // The thrown text may hold anything: it is not logged.
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-value-in-here");
    log.mockRestore();
    expect(state(h, "runner")).toMatchObject({ on: true });
    expect(h.preparer()).toBeDefined();
  });

  it("passes the mod's own refusal through", async () => {
    const { h, mod } = await loaded();
    mod("runner").app.prepareTask(async () => ({ ...prepared, failed: "weather failed" }));
    expect((await h.preparer()!(info)).failed).toBe("weather failed");
  });

  it("runs phaseEnded to its end, whatever the task did meanwhile; a throw is only logged", async () => {
    const { h, mod } = await loaded();
    const done: string[] = [];
    const ctx = mod("runner");
    const off = ctx.app.phaseEnded(async (o) => {
      await later(null);
      done.push(o.phase);
    });
    await h.phaseEnder()!({ ...info, phase: "one" });
    expect(done).toEqual(["one"]);
    off();
    expect(h.phaseEnder()).toBeUndefined();
    ctx.app.phaseEnded(async () => {
      throw new Error("no");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 5; i++) await expect(h.phaseEnder()!({ ...info, phase: "two" })).resolves.toBeUndefined();
    log.mockRestore();
    expect(state(h, "runner")).toMatchObject({ on: true });
  });

  it("is one mod's at a time, and goes with its mod", async () => {
    const { h, mod } = await loaded();
    mod("runner").app.prepareTask(async () => prepared);
    mod("runner2").app.phaseEnded(async () => {});
    const other = mod("other");
    expect(() => other.app.prepareTask(async () => prepared)).toThrow("Another mod already provides");
    expect(() => other.app.phaseEnded(async () => {})).toThrow("Another mod already provides");
    await h.stop();
    expect(h.preparer()).toBeUndefined();
    expect(h.phaseEnder()).toBeUndefined();
  });

  it("is what the task manager's deps ask first", () => {
    const deps = fs.readFileSync(path.resolve(__dirname, "../../src/main/task-deps.ts"), "utf8");
    expect(deps).toContain("const seam = d.modHost()?.preparer();");
    expect(deps).toContain("d.modHost()?.phaseEnder()");
  });
});

describe("provided(id): a mod's service, for the core", () => {
  it("is read at each use: undefined before the mod, and after it goes", async () => {
    const { h, mod } = await loaded();
    const read = () => h.provided<{ n: number }>("runner");
    expect(read()).toBeUndefined();
    mod("runner").provide({ n: 1 });
    expect(read()).toEqual({ n: 1 });
    await h.stop();
    expect(read()).toBeUndefined();
  });
});

describe("the calls a mod makes for a task", () => {
  it("are the app's own parts: the chat, the tool actor's data writes, the inbox and the harness's code", async () => {
    const agent = {
      toolCall: vi.fn(),
      withTrailer: vi.fn(async <T>(_: unknown, fn: () => Promise<T>) => fn()),
      toolData: vi.fn(async () => ({ ok: true })),
      attention: { raise: vi.fn(async () => ({ shown: true, notify: true })), resolve: vi.fn(async () => {}) },
      code: { mockDir: null },
    };
    const { mod } = await loaded({ agent: agent as unknown as CoreAppParts["agent"] });
    const { app } = mod("runner");
    app.toolCall("t1", { id: "c1" });
    expect(agent.toolCall).toHaveBeenCalledWith("t1", { id: "c1" });
    expect(await app.withTrailer({ task: "t1" }, async () => 7)).toBe(7);
    expect(await app.toolData({ op: "get" }, { scope: null, tool: "weather" })).toEqual({ ok: true });
    expect(agent.toolData).toHaveBeenCalledWith({ op: "get" }, { scope: null, tool: "weather" });
    const origin = { kind: "tool" as const, id: "demo" };
    expect(await app.attention.raise(origin, { key: "off", severity: "action", title: "Off" })).toEqual({ shown: true, notify: true });
    await app.attention.resolve(origin, "off");
    expect(agent.attention.resolve).toHaveBeenCalledWith(origin, "off");
    expect(app.harnessCode()).toBe(agent.code);
  });

  it("say so when the app didn't wire them", async () => {
    const { mod } = await loaded();
    expect(() => mod("runner").app.harnessCode()).toThrow("not wired");
  });
});

describe("a core mod's privileged schemes", () => {
  const MOD = { scheme: "hh-mod", privileges: { standard: true } };
  const BOX = { scheme: "hh-box", privileges: { standard: true, secure: true } };
  const list = { boxes: { schemes: [BOX] }, plain: {} };
  const registered = (declared: Record<string, unknown> | undefined, base = [MOD]) => {
    const register = vi.fn();
    withModSchemes({ registerSchemesAsPrivileged: register }, declared, list).registerSchemesAsPrivileged(base);
    expect(register).toHaveBeenCalledTimes(1);
    return register.mock.calls[0][0];
  };

  it("join the one registration only when the harness declares the mod", () => {
    expect(registered(undefined)).toEqual([MOD]);
    expect(registered({ plain: {} })).toEqual([MOD]);
    expect(registered({ boxes: {} })).toEqual([MOD, BOX]);
    expect(registered({ boxes: false })).toEqual([MOD]);
  });

  it("never name a scheme twice", () => {
    expect(registered({ boxes: {} }, [MOD, BOX])).toEqual([MOD, BOX]);
  });

  it("are the tools mod's own, which the core's list repeats as plain data", () => {
    expect(CORE_MOD_LIST.tools).toEqual({ schemes: [TOOL_SCHEME] });
  });

  it("go through every registration the start-up makes", () => {
    const start = fs.readFileSync(path.resolve(__dirname, "../../src/main/app-lifecycle.ts"), "utf8");
    expect(start).toContain("protocol as electronProtocol");
    expect(start).toContain("const protocol = withModSchemes(electronProtocol, harness.mods);");
    expect(start).not.toMatch(/electronProtocol\.register/);
  });
});
