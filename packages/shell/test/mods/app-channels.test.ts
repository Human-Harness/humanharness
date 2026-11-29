import type { CoreMainCtx } from "@humanharness/mod-sdk/core";
import type { InvokeChannel } from "@humanharness/protocol/channels";
import { describe, expect, it, vi } from "vitest";
import { type CoreAnswers, MOD_APP_CHANNELS, type MovedChannels, keepCoreAnswer, registerModAppChannels } from "../../src/main/mods/app-channels";
import { ModHost } from "../../src/main/mods/host";
import { backendClient } from "../../src/preload/backend";

async function host() {
  const h = new ModHost({ config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) }, services: () => ({}), notice: vi.fn(), changed: vi.fn() });
  await h.start([]);
  return h;
}

// The reader's five, reviews' nine and the file timeline's three are the documents mod's. The context panel's seven, search's two,
// language's five and the folder move left the app channels for their mods' own ipc (context-cleanup, search-cleanup,
// language-channels, folder-channels).
const READER = ["hh:readDocument", "hh:readImage", "hh:documentsExist", "hh:watchDocument", "hh:unwatchDocument"];
const WRITES = ["Answer", "Comment", "EditDraft", "Reopen", "Send", "Approve", "ApprovedText"].map((n) => `hh:review${n}`);
const FILES = ["hh:fileTimeline", "hh:fileDiff", "hh:fileRestore"];
const DOCUMENTS = [...READER, "hh:reviewView", "hh:reviewSummaries", ...WRITES, ...FILES];
// Tools', secrets' and the backend's (mods step 6a), until each takes the mod's own name.
const TOOLS = ["hh:toolsCall", "hh:toolsTrace"];
const CONNECTIONS = ["hh:connectionsGet", "hh:connectionsSet", "hh:connectionsDelete"];
const TEST = "hh:connectionsTest";
const BACKEND = ["hh:backendCall", "hh:backendState", "hh:backendRestart"];
const MOVED = [...TOOLS, ...CONNECTIONS, TEST, ...BACKEND];
const ALL = [...DOCUMENTS, ...MOVED];

function wired(h: ModHost) {
  const ipc = new Map<string, (sender: { id: number }, ...args: unknown[]) => unknown>();
  registerModAppChannels((channel, fn) => void ipc.set(channel, fn), () => h);
  return (channel: string, ...args: unknown[]) => ipc.get(channel)!({ id: 1 }, ...args);
}

describe("app channels a core mod answers", () => {
  it("lists the documents mod's channels and the moved ones; without a harness's feature only the former are registered (D0)", async () => {
    const h = await host();
    const handle = vi.fn();
    expect(MOD_APP_CHANNELS).toEqual(ALL);
    registerModAppChannels(handle, () => h);
    expect(handle.mock.calls.map(([channel]) => channel)).toEqual(DOCUMENTS);
    handle.mockClear();
    registerModAppChannels(handle, () => h, { harness: {}, core: new Map() });
    expect(handle.mock.calls.map(([channel]) => channel)).toEqual(DOCUMENTS);
  });

  it("with the mod off, answers each in the shape its caller handles", async () => {
    const call = wired(await host());
    expect(await call("hh:readDocument", "a.md")).toEqual({ ok: false, reason: "not-ready" });
    expect(await call("hh:readImage", "a.png")).toBeNull();
    expect(await call("hh:documentsExist", ["a.md", "b.md"])).toEqual([false, false]);
    expect(await call("hh:documentsExist", "a.md")).toEqual([]);
    expect(await call("hh:watchDocument", "a.md")).toBeNull();
    expect(await call("hh:unwatchDocument", 1)).toBeUndefined();
    for (const channel of ["hh:reviewView", ...WRITES]) expect(await call(channel, "a.md"), channel).toEqual({ ok: false, reason: "not-ready" });
    expect(await call("hh:reviewSummaries", ["a.md", "b.md"])).toEqual([null, null]);
    expect(await call("hh:reviewSummaries", "a.md")).toEqual([]);
    for (const channel of FILES) expect(await call(channel, "a.md"), channel).toEqual({ ok: false, reason: "not-ready" });
  });

  it("refuses a channel that is not listed, so the former search channels are not reachable through `handle`", async () => {
    const h = await host();
    let thrown: unknown;
    h.registerForTest("a", "A", (c) => {
      try {
        (c as CoreMainCtx<unknown>).handle("hh:search", () => 1);
      } catch (err) {
        thrown = err;
      }
    }, { core: true });
    expect(String(thrown)).toMatch(/Not an app channel a core mod answers/);
    expect(h.handles("hh:search")).toBe(false);
  });
});

/** A harness with all three features, its connect step naming a test. */
const FEATURES = {
  tools: { a: "./tools/a.ts" },
  secrets: [{}],
  backend: "backend.ts",
  setup: [{ id: "c", kind: "connect", label: "Connect", secrets: ["k"], test: "a" }],
};

describe("the channels tools, secrets and the backend move (mods step 6a)", () => {
  function moved(h: () => ModHost | null, harness: unknown = FEATURES, core: CoreAnswers = new Map()) {
    const ipc = new Map<string, (sender: { id: number }, ...args: unknown[]) => unknown>();
    registerModAppChannels(
      (channel, fn) => {
        // Electron throws on a second handler of a channel.
        if (ipc.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
        ipc.set(channel, fn);
      },
      h,
      { harness: harness as MovedChannels["harness"], core },
    );
    return { ipc, call: async (channel: string, ...args: unknown[]) => ipc.get(channel)!({ id: 1 }, ...args) };
  }
  const registered = (harness: unknown) => [...moved(() => null, harness).ipc.keys()].filter((c) => MOVED.includes(c));

  it("registers only a declared feature's, and Test only when a connect step names one (D0)", () => {
    expect(registered({})).toEqual([]);
    expect(registered({ tools: {} })).toEqual([]);
    expect(registered({ tools: { a: "a.ts" } })).toEqual(TOOLS);
    expect(registered({ secrets: [{}] })).toEqual(CONNECTIONS);
    expect(registered({ secrets: [{}], setup: [{ id: "c", kind: "connect", label: "C", secrets: ["k"] }] })).toEqual(CONNECTIONS);
    expect(registered({ backend: "b.ts" })).toEqual(BACKEND);
    expect(registered(FEATURES)).toEqual(MOVED);
  });

  it("keeps the core's own handler of a moved channel, and none of any other", () => {
    const core: CoreAnswers = new Map();
    expect(keepCoreAnswer(core, "hh:getState", () => 1)).toBe(false);
    expect(keepCoreAnswer(core, "hh:readDocument", () => 1)).toBe(false);
    for (const channel of MOVED) expect(keepCoreAnswer(core, channel as InvokeChannel, () => channel), channel).toBe(true);
    expect([...core.keys()]).toEqual(MOVED);
  });

  it("answers with the core's own while no mod serves the feature, and with the mod's once one does", async () => {
    const core: CoreAnswers = new Map();
    keepCoreAnswer(core, "hh:toolsCall", (id: unknown, args: unknown) => ({ ok: true, result: ["core", id, args] }));
    const h = await host();
    let current: ModHost | null = null;
    const t = moved(() => current, FEATURES, core);
    expect(await t.call("hh:toolsCall", "a", 1)).toEqual({ ok: true, result: ["core", "a", 1] });
    current = h;
    expect(await t.call("hh:toolsCall", "a", 2)).toEqual({ ok: true, result: ["core", "a", 2] });
    h.registerForTest("tools", "Tools", (c) => void (c as CoreMainCtx<unknown>).handle("hh:toolsCall", (id) => ({ ok: true, result: ["mod", id] })), { core: true });
    expect(await t.call("hh:toolsCall", "a", 3)).toEqual({ ok: true, result: ["mod", "a"] });
  });

  it("with the feature's mod off, answers as data and never reaches the core's own", async () => {
    const h = await host();
    vi.spyOn(h, "switchedOff").mockImplementation((id) => ["tools", "secrets", "backend"].includes(id));
    const core: CoreAnswers = new Map();
    const reached = vi.fn();
    for (const channel of MOVED) keepCoreAnswer(core, channel as InvokeChannel, reached);
    const t = moved(() => h, FEATURES, core);
    expect(await t.call("hh:toolsCall", "a", {})).toEqual({ ok: false, error: "Tools are off" });
    expect(await t.call("hh:toolsTrace", "task")).toEqual([]);
    expect(await t.call("hh:connectionsGet")).toBeNull();
    for (const channel of ["hh:connectionsSet", "hh:connectionsDelete", TEST]) {
      expect(await t.call(channel, "k", "v"), channel).toEqual({ ok: false, message: "Connections are off" });
    }
    for (const channel of BACKEND) await expect(t.call(channel), channel).rejects.toThrow(/^This harness has no backend$/);
    expect(reached).not.toHaveBeenCalled();
  });

  it("with no mod and no core handler left, answers as with the mod off", async () => {
    const t = moved(() => null);
    expect(await t.call("hh:toolsTrace", "task")).toEqual([]);
  });

  it("the preload keeps the message a harness reads: This harness has no backend", async () => {
    const t = moved(() => null);
    // As Electron hands a thrown error to the window.
    const invoke = ((channel: string) =>
      t.call(channel).catch((err: Error) => {
        throw new Error(`Error invoking remote method '${channel}': ${String(err)}`);
      })) as never;
    const client = backendClient(invoke, (() => () => {}) as never);
    for (const ask of [() => client.call("m", {}), () => client.state(), () => client.restart()]) {
      await expect(ask()).rejects.toThrow(/^This harness has no backend$/);
    }
  });
});
