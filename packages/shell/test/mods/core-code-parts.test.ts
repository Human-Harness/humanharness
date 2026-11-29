// What the app gives behind `ctx.app.toolCall`, `toolData`, `withTrailer`, `attention` and `harnessCode`
// (mods step 6a, job api-agent): built from the start-up's own parts (mods/code-parts.ts).
import { describe, expect, it, vi } from "vitest";
import type { LoadedHarness } from "@humanharness/harness-sdk";
import { type CodeSources, codeParts, slotTaskOf } from "../../src/main/mods/code-parts";

const data = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock("../../src/main/data-requests", () => ({
  toolDataRequests: () => async (request: unknown, call: unknown) => {
    data.calls.push([request, call]);
    return "written";
  },
}));

const harness = { id: "demo", root: "/h", permissions: { web: false }, actions: {}, jobs: { daily: {} }, tools: { a: "a.ts" }, secrets: [{ id: "api" }] } as unknown as LoadedHarness;

function sources(over: Record<string, unknown> = {}, hooks: Record<string, unknown> = {}) {
  const d = {
    here: "/build",
    config: { load: async () => ({}) },
    host: null,
    jobsHost: null,
    sharedAttention: undefined,
    quitting: false,
    tasks: {
      currentScope: async () => "work",
      runningTask: async () => ({ id: "t1", scope: "work" }),
      trailerNow: async () => ({ task: "t1" }),
    },
    turns: { addToTurn: vi.fn(() => false) },
    emit: vi.fn(),
    currentBase: async () => "/base",
    validConfig: async () => ({ engineId: "claude" }),
    baseOf: () => "/base",
    workReferences: async () => [{ id: "r1", path: "/ref", label: "Ref" }],
    scoped: () => true,
    commandDeps: {},
    ...over,
  };
  return { d, parts: codeParts({ harness, hooks, shellResources: "/res", devTools: true, d } as unknown as CodeSources) };
}

describe("a call a mod shows on a task", () => {
  const event = { type: "tool-call", call: { id: "c1" } };

  it("is saved on the reply while a turn is on", () => {
    const { d, parts } = sources({ turns: { addToTurn: vi.fn(() => true) } });
    parts.toolCall("t1", { id: "c1" });
    expect(d.turns.addToTurn).toHaveBeenCalledWith("t1", event);
    expect(d.emit).not.toHaveBeenCalled();
  });

  it("is only shown otherwise, and only for the open task", async () => {
    const { d, parts } = sources();
    parts.toolCall("other", { id: "c1" });
    parts.toolCall("t1", { id: "c1" });
    await vi.waitFor(() => expect(d.emit).toHaveBeenCalledTimes(1));
    expect(d.emit).toHaveBeenCalledWith(event);
  });

  it("goes to the task's lane in board mode", () => {
    const lane = { controller: { addToTurn: vi.fn(() => false) }, emit: vi.fn() };
    const { d, parts } = sources({ host: { lane: (k: string) => (k === "t2" ? lane : undefined) } });
    parts.toolCall("t2", { id: "c1" });
    parts.toolCall("gone", { id: "c1" });
    expect(lane.emit).toHaveBeenCalledExactlyOnceWith(event);
    expect(d.emit).not.toHaveBeenCalled();
  });
});

describe("a slot's task", () => {
  it("carries its trailer only when the trailer is that task's", async () => {
    const task = { id: "t1", scope: "intro" };
    const of = (trailer: { task: string } | undefined) => slotTaskOf({ runningTask: async () => task, trailerNow: async () => trailer });
    expect(await of({ task: "t1" })).toEqual({ id: "t1", scope: "intro", trailer: { task: "t1" } });
    // Read a moment apart, the open task may have changed between the two reads: no trailer then, never another task's.
    expect(await of({ task: "other-task" })).toEqual({ id: "t1", scope: "intro" });
    expect(await of(undefined)).toEqual({ id: "t1", scope: "intro" });
    expect(await slotTaskOf({ runningTask: async () => null, trailerNow: async () => ({ task: "t1" }) })).toBeNull();
    expect(await slotTaskOf(undefined)).toBeNull();
  });
});

describe("a mod's data requests as the tool actor", () => {
  it("take the call's trailer, else withTrailer's, else none", async () => {
    const { parts } = sources();
    data.calls.length = 0;
    const call = { scope: "work", tool: "weather" };
    expect(await parts.toolData("r1", call)).toBe("written");
    await parts.withTrailer({ task: "run" }, async () => {
      await Promise.resolve();
      await parts.toolData("r2", call);
      await parts.toolData("r3", { ...call, trailer: { task: "own" } });
    });
    await parts.toolData("r4", call);
    expect(data.calls).toEqual([
      ["r1", call],
      ["r2", { ...call, trailer: { task: "run" } }],
      ["r3", { ...call, trailer: { task: "own" } }],
      ["r4", call],
    ]);
  });
});

describe("a mod's Attention item", () => {
  const origin = { kind: "tool" as const, id: "demo" };
  const item = { key: "off", severity: "action" as const, title: "Off" };

  it("goes nowhere without an inbox", async () => {
    const { parts } = sources();
    expect(await parts.attention.raise(origin, item)).toEqual({ shown: false, notify: false });
    await expect(parts.attention.resolve(origin, "off")).resolves.toBeUndefined();
  });

  it("goes to the current base's inbox; only a raise makes it", async () => {
    const store = { raise: vi.fn(async () => ({ shown: true, notify: false })), resolve: vi.fn(async () => {}) };
    const forBase = vi.fn(async () => store);
    // The inbox is made after the app's parts are: it is read at each use.
    const { d, parts } = sources();
    (d as { sharedAttention?: unknown }).sharedAttention = { forBase };
    expect(await parts.attention.raise(origin, item)).toEqual({ shown: true, notify: false });
    await parts.attention.resolve(origin, "off");
    expect(forBase.mock.calls).toEqual([
      ["/base", true],
      ["/base", false],
    ]);
    expect(store.resolve).toHaveBeenCalledWith(origin, "off");
  });
});

describe("the rest a mod that runs the harness's code needs", () => {
  it("is the loaded harness and the app's own task, job and reference reads", async () => {
    const run = { id: "run", scope: "work" };
    const jobs: { jobsHost: unknown } = { jobsHost: null };
    const { d, parts } = sources(jobs);
    const { code } = parts;
    expect(code.harness).toEqual({ id: "demo", root: "/h", permissions: harness.permissions, actions: {}, jobs: harness.jobs, tools: harness.tools, secrets: harness.secrets });
    expect(await code.base()).toBe("/base");
    expect(await code.references()).toEqual([{ id: "r1", path: "/ref" }]);
    expect(code.scoped()).toBe(true);
    expect(await code.openScope()).toBe("work");
    expect(await code.slotTask("main")).toEqual({ id: "t1", scope: "work", trailer: { task: "t1" } });
    // The jobs host is built after the app's parts are: it is read at each use.
    expect(code.jobRun("job:run")).toBeNull();
    (d as { jobsHost: unknown }).jobsHost = { runOf: () => run };
    expect(code.jobRun("job:run")).toBe(run);
    expect(await code.engine()).toBe("");
    expect(code.shellResources).toBe("/res");
    expect(code.devTools).toBe(true);
    expect(code.fetch).toBe(globalThis.fetch);
    expect(await code.isPublicHost("127.0.0.1")).toBe(false);
    expect(code.exec.run).toBeTypeOf("function");
    expect(Object.keys(code.shell).sort()).toEqual(["Broker", "approxTokens", "brokerChecks", "expectsMissRecord", "plainLine", "pluginProtocol", "preRecord", "readFixtureFiles"]);
    for (const value of Object.values(code.shell)) expect(value).toBeDefined();
  });

  it("reads no references before setup, and gives the mock tools' folder only to a mock run that replays", async () => {
    expect(await sources({ validConfig: async () => null }).parts.code.references()).toEqual([]);
    expect(sources().parts.code.mockDir).toBeNull();
    expect(sources({}, { mock: true, engines: { claude: { command: [], env: { HH_FAKE_MOCK_DIR: "/rec" } } } }).parts.code.mockDir).toBe("/rec/tools");
  });
});
