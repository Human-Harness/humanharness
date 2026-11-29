import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ToolMeta } from "@humanharness/harness-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Broker } from "../../../shell/src/main/broker/broker";
import * as brokerChecks from "../../../shell/src/main/broker/broker-checks";
import { readFixtureFiles } from "../../../shell/src/main/plugin-fixture-files";
import * as pluginProtocol from "../../../shell/src/main/plugin-protocol";
import { plainLine } from "../../../shell/src/main/jobs/one-line";
import { expectsMissRecord, preRecord } from "../../../shell/src/main/usage-log";
import mod from "../src/main";

const resources = path.resolve(__dirname, "../../../shell/resources");
let root: string;
let base: string;
let userData: string;

const META: ToolMeta = { description: "Counts things for you", agent: "call", uses: {}, params: { type: "object", properties: {} }, timeout: 30, file: "tools/count.js" };

beforeEach(async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "hh-tools-main-")));
  root = path.join(tmp, "harness");
  base = path.join(tmp, "base");
  userData = path.join(tmp, "user-data");
  await fs.mkdir(path.join(root, "dist", "tools"), { recursive: true });
  await fs.writeFile(path.join(root, "dist", "tools.json"), JSON.stringify({ version: 1, tools: { count: META } }));
  await fs.writeFile(path.join(root, "dist", "tools", "count.js"), "export default {};\n");
  await fs.mkdir(base);
});
afterEach(async () => {
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

/** Electron as strict as the real one about a second handler: it throws. */
function fakeElectron() {
  const handlers = new Set<string>();
  const schemes = new Map<string, Set<string>>();
  const windows: { destroyed: boolean }[] = [];
  const sessions = new Map<string, unknown>();
  const sessionNamed = (name: string) => {
    let s = sessions.get(name);
    if (!s) {
      const mine = new Set<string>();
      schemes.set(name, mine);
      s = {
        protocol: {
          handle: (scheme: string) => {
            if (mine.has(scheme)) throw new Error(`Attempted to register a second handler for '${scheme}'`);
            mine.add(scheme);
          },
          unhandle: (scheme: string) => void mine.delete(scheme),
        },
        webRequest: { onBeforeRequest: () => {} },
        setPermissionRequestHandler: () => {},
        setPermissionCheckHandler: () => {},
        setDevicePermissionHandler: () => {},
        on: () => {},
      };
      sessions.set(name, s);
    }
    return s;
  };
  class BrowserWindow {
    destroyed = false;
    webContents = { id: 1, mainFrame: { url: "" }, setWindowOpenHandler: () => {}, on: () => {}, loadURL: async () => {} };
    constructor() {
      windows.push(this);
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  const ipcMain = {
    handle: (channel: string) => {
      if (handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
      handlers.add(channel);
    },
    removeHandler: (channel: string) => void handlers.delete(channel),
  };
  return { electron: { BrowserWindow, session: { fromPartition: sessionNamed }, ipcMain }, handlers, schemes, windows };
}

function wire(o: { actions?: Record<string, unknown>; tools?: Record<string, string>; base?: () => Promise<string | null>; electron?: ReturnType<typeof fakeElectron>; windowOpen?: () => Promise<void> } = {}) {
  const electron = o.electron ?? fakeElectron();
  const seen = {
    handles: new Map<string, (payload: unknown) => unknown>(),
    pushed: [] as { channel: string; value: unknown }[],
    provided: [] as unknown[],
    dispose: [] as (() => unknown)[],
    taskServer: [] as (() => Promise<unknown>)[],
    toolsInfo: [] as (() => unknown)[],
    toolCalls: [] as unknown[],
    prepare: [] as ((info: unknown) => Promise<unknown>)[],
    phaseEnded: [] as ((info: unknown) => Promise<void>)[],
    rows: [] as Record<string, unknown>[],
  };
  const app = {
    userData,
    mock: false,
    mainEntry: (name: string) => `/app/out/main/${name}.js`,
    usage: { append: async (line: Record<string, unknown>) => void seen.rows.push(line) },
    secrets: { values: async () => ({}) },
    taskServer: (p: () => Promise<unknown>) => (seen.taskServer.push(p), () => {}),
    prepareTask: (fn: (info: unknown) => Promise<unknown>) => (seen.prepare.push(fn), () => {}),
    phaseEnded: (fn: (info: unknown) => Promise<void>) => (seen.phaseEnded.push(fn), () => {}),
    toolsInfo: (p: () => unknown) => (seen.toolsInfo.push(p), () => {}),
    toolCall: (task: string, view: unknown) => void seen.toolCalls.push({ task, view }),
    toolData: async () => ({}),
    attention: { raise: async () => ({ shown: false, notify: false }), resolve: async () => {} },
    harnessCode: () => ({
      harness: { id: "notes", root, permissions: { edit: "folder", exec: false, web: false }, actions: o.actions ?? {}, tools: o.tools ?? { count: "./tools/count.ts" } },
      base: o.base ?? (async () => base),
      references: async () => [],
      scoped: () => false,
      openScope: async () => null,
      slotTask: async () => null,
      jobRun: () => null,
      engine: async () => "claude",
      mockDir: null,
      shellResources: resources,
      devTools: false,
      electron: electron.electron,
      windowOpen: o.windowOpen ?? (() => Promise.resolve()),
      exec: { resolve: async () => null, run: () => Promise.reject(new Error("no")), env: async () => ({ PATH: "", HOME: "", LANG: "" }) },
      fetch: () => Promise.reject(new Error("no network")),
      isPublicHost: async () => false,
      shell: { Broker, brokerChecks, pluginProtocol, readFixtureFiles, plainLine, preRecord, expectsMissRecord },
    }),
  };
  const ctx = {
    config: o.tools ?? { count: "./tools/count.ts" },
    app,
    ipc: (name: string, fn: (payload: unknown) => unknown) => void seen.handles.set(name, fn),
    push: (channel: string, value: unknown) => void seen.pushed.push({ channel, value }),
    provide: (service: unknown) => void seen.provided.push(service),
    on: { dispose: (fn: () => unknown) => void seen.dispose.push(fn) },
  };
  const run = () => (mod as unknown as { main(ctx: unknown): unknown }).main(ctx);
  return { run, ctx, seen, electron };
}

type Server = { catalogue: string; entry?: string; request(r: unknown, slot: { key: string }): Promise<unknown> } | undefined;

describe("the tools mod's main", () => {
  it("does nothing in a headless run (no app)", async () => {
    const touched = vi.fn();
    const ctx = new Proxy({}, { get: (_t, key) => (key === "app" || key === "then" ? undefined : (touched(key), () => {})) });
    await (mod as unknown as { main(ctx: unknown): unknown }).main(ctx);
    expect(touched).not.toHaveBeenCalled();
  });

  it("registers nothing for a harness without tools", async () => {
    const { run, seen, electron } = wire({ tools: {} });
    await run();
    expect([seen.handles.size, seen.provided.length, seen.taskServer.length, seen.toolsInfo.length]).toEqual([0, 0, 0, 0]);
    expect(electron.windows).toEqual([]);
  });

  it("registers its own names, the tools server, AppState's tools and its service, and pushes the change", async () => {
    const { run, seen, electron } = wire();
    const ran = run();
    // Registered as main runs, before anything is awaited: the window may call at once.
    expect([...seen.handles.keys()].sort()).toEqual(["call", "trace"]);
    await ran;
    // The window's arguments travel as one list.
    expect(await seen.handles.get("call")!([42, {}])).toEqual({ ok: false, error: "Invalid request" });
    expect(await seen.handles.get("trace")!(["../x"])).toEqual([]);
    expect(await seen.handles.get("call")!(undefined)).toEqual({ ok: false, error: "Invalid request" });
    expect(seen.provided).toHaveLength(1);
    const service = seen.provided[0] as Record<string, unknown>;
    expect(Object.keys(service).sort()).toEqual(["descriptions", "jobLimits", "lastCallOf", "meta", "registry", "runToolStep", "trace", "withRunTrailer"]);
    const server = (await seen.taskServer[0]!()) as Server;
    expect(server).toMatchObject({ catalogue: path.join(userData, "tools-catalogue", "notes.json"), entry: "/app/out/main/tools-server.js" });
    await expect(server!.request({ tool: "count", args: {} }, { key: "main" })).rejects.toThrow("No task is running in this session");
    await vi.waitFor(() => expect(seen.pushed).toContainEqual({ channel: "changed", value: { ids: ["count"] } }));
    expect(seen.toolsInfo[0]!()).toEqual({ ids: ["count"] });
    expect(await (service.descriptions as () => Promise<unknown>)()).toEqual({ count: META.description });
    expect(await (service.meta as (id: string) => Promise<unknown>)("count")).toMatchObject({ description: META.description });
    expect(electron.windows).toHaveLength(1);
  });

  it("registers prepareTask only when an action has pre, and phaseEnded only with expects", async () => {
    const counts = async (actions: Record<string, unknown>) => {
      const { run, seen } = wire({ actions, windowOpen: () => new Promise<void>(() => {}) });
      await run();
      return [seen.prepare.length, seen.phaseEnded.length];
    };
    expect(await counts({})).toEqual([0, 0]);
    expect(await counts({ plain: { label: "Plain", phases: [{ id: "one", label: "One" }] } })).toEqual([0, 0]);
    expect(await counts({ ready: { label: "Ready", pre: [{ tool: "count" }] } })).toEqual([1, 0]);
    expect(await counts({ checked: { label: "Checked", phases: [{ id: "one", label: "One", expects: ["count"] }] } })).toEqual([0, 1]);
  });

  it("writes the expects-miss row with the engine, through the app's usage log", async () => {
    const { run, seen } = wire({ actions: { checked: { label: "Checked", phases: [{ id: "one", label: "One", expects: ["count"] }] } }, windowOpen: () => new Promise<void>(() => {}) });
    await run();
    await seen.phaseEnded[0]!({ task: "t1", action: "checked", scope: "main", phase: "one" });
    expect(seen.rows).toEqual([expect.objectContaining({ engine: "claude", kind: "expects-miss", action: "checked", task: "t1", taskPhase: "one", tool: "count" })]);
    expect(seen.rows[0]).not.toHaveProperty("scope");
  });

  it("does not wait for the host's start, and a start that ends after dispose opens no window", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    // The Attention resolve and the trace wait for the base: the start can't end before it answers.
    const { run, seen, electron } = wire({ base: () => held.then(() => base) });
    await run();
    expect(seen.provided).toHaveLength(1);
    for (const fn of seen.dispose) await fn();
    release();
    await seen.taskServer[0]!();
    expect(electron.windows.every((w) => w.destroyed)).toBe(true);
    expect(electron.handlers.size).toBe(0);
  });

  it("opens no window of its own before the app's window is open", async () => {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    const { run, seen, electron } = wire({ windowOpen: () => opened });
    await run();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(electron.windows).toEqual([]);
    open();
    // The change is pushed last in the start: the window is open and nothing is still being written.
    await vi.waitFor(() => expect(seen.pushed).toHaveLength(1));
    expect(electron.windows).toHaveLength(1);
  });

  it("gives back its sandbox on dispose, so it can be switched on again in the same app", async () => {
    const electron = fakeElectron();
    const first = wire({ electron });
    await first.run();
    await first.seen.taskServer[0]!();
    expect([...electron.handlers]).toEqual(["hh-tools:rpc"]);
    expect([...electron.schemes.get("hh-tools-notes")!]).toEqual(["hh-tools"]);
    for (const fn of first.seen.dispose) await fn();
    expect(electron.windows.every((w) => w.destroyed)).toBe(true);
    expect(electron.handlers.size).toBe(0);
    expect(electron.schemes.get("hh-tools-notes")!.size).toBe(0);

    const second = wire({ electron });
    await second.run();
    expect(await second.seen.taskServer[0]!()).toBeDefined();
    await vi.waitFor(() => expect(second.seen.toolsInfo[0]!()).toEqual({ ids: ["count"] }));
    expect(electron.windows.filter((w) => !w.destroyed)).toHaveLength(1);
  });
});
