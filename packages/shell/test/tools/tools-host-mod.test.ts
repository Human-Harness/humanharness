import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ModService, type ToolsHostDeps, createToolsHost } from "../../src/main/tools/tools-host";
import { ToolTrace, type TraceEntry } from "../../src/main/tools/tool-trace";

const TASK = "3f0c8a1e-2b4d-4c6f-8a9b-0c1d2e3f4a5b";
let base: string;

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "hh-tools-mod-")));
});
afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true });
});

const entry = (over: Partial<TraceEntry>): TraceEntry => ({
  tool: "count",
  caller: "pre",
  task: TASK,
  args: {},
  ok: true,
  ms: 1,
  resultSummary: "2 items",
  accesses: [],
  logs: [],
  at: new Date().toISOString(),
  ...over,
});

/** The mod's service, its calls traced as the registry traces them. */
function service(answer: string) {
  const trace = new ToolTrace({ base, log: () => {} });
  const call = vi.fn(async (c: { tool: string; caller: TraceEntry["caller"]; task?: string }) => {
    if (c.task !== undefined) await trace.append(entry({ tool: c.tool, caller: c.caller, task: c.task, resultSummary: answer }));
    return { ok: true as const, result: answer, summary: answer };
  });
  const withRunTrailer = vi.fn(<T>(_t: unknown, fn: () => Promise<T>) => fn());
  return {
    registry: { call, meta: async () => null, note: async () => {} },
    meta: async () => null,
    descriptions: async () => ({ count: "Counts" }),
    withRunTrailer,
  } as unknown as ModService & { registry: { call: typeof call }; withRunTrailer: typeof withRunTrailer };
}

function wire(mod: ToolsHostDeps["mod"]) {
  const sandbox = { start: vi.fn(), stop: vi.fn(), call: vi.fn(), off: () => null };
  const t = createToolsHost({
    harness: {
      id: "notes",
      root: base,
      permissions: { edit: "folder", exec: false, web: false },
      data: {},
      tools: { count: "./tools/count.ts" },
      actions: {
        draft: { label: "Draft", pre: [{ tool: "count" }] },
        optional: { label: "Optional", pre: [{ tool: "count", optional: true }] },
        chat: { label: "Chat" },
      } as never,
    },
    base: async () => base,
    references: async () => [],
    userData: base,
    store: { harnessValues: async () => ({}) },
    data: async () => ({}),
    exec: { resolve: async () => null, run: (() => Promise.reject(new Error("no"))) as never, env: async () => ({}) },
    fetch: (() => Promise.reject(new Error("no network"))) as never,
    allowHost: async () => false,
    host: sandbox,
    openScope: async () => null,
    slotTask: async () => null,
    jobRun: () => null,
    emitToTask: () => {},
    log: () => {},
    mod,
  });
  return { t, sandbox };
}

const OFF = { ok: false, error: "Tools are off" };
const ui = { tool: "count", args: {}, caller: "ui" as const, scope: null };

describe("the core's tools host while the tools mod is loaded", () => {
  it("starts no sandbox and gives no tools server of its own", async () => {
    const s = service("mine");
    const { t, sandbox } = wire(() => ({ service: s }));
    await t.start();
    expect(await t.workspaceOptions()).toBeUndefined();
    expect(sandbox.start).not.toHaveBeenCalled();
    t.stop();
    expect(sandbox.stop).not.toHaveBeenCalled();
  });

  it("its call sites reach the mod's running tools, whichever load of the mod is current", async () => {
    let current = service("first");
    const { t } = wire(() => ({ service: current }));
    // A job runner takes the registry once.
    const registry = t.registry;
    expect(await registry.call(ui)).toMatchObject({ result: "first" });
    current = service("second");
    expect(await registry.call(ui)).toMatchObject({ result: "second" });
    expect(await t.uiCall("count", {})).toMatchObject({ result: "second" });
    const trailer = { task: TASK };
    await t.withRunTrailer(trailer, async () => 1);
    expect(current.withRunTrailer).toHaveBeenCalledWith(trailer, expect.any(Function));
  });

  it("shows a start's pre-steps from the mod's trace, that start's only", async () => {
    await new ToolTrace({ base, log: () => {} }).append(entry({ resultSummary: "an earlier start" }));
    const s = service("2 items");
    const { t, sandbox } = wire(() => ({ service: s }));
    const answer = await t.prepare({ action: "draft", scope: "main", task: TASK });
    expect(s.registry.call).toHaveBeenCalledWith(expect.objectContaining({ tool: "count", caller: "pre", task: TASK }));
    expect(answer.views.map((v) => v.summary)).toEqual(["2 items"]);
    expect((await t.trace(TASK)).map((v) => v.summary)).toEqual(["an earlier start", "2 items"]);
    expect(sandbox.start).not.toHaveBeenCalled();
  });

  it("switched off or failed, nothing runs the tools: not even while the mods restart", async () => {
    let view: ReturnType<NonNullable<ToolsHostDeps["mod"]>> = {};
    const { t, sandbox } = wire(() => view);
    const check = async () => {
      await t.start();
      expect(await t.registry.call(ui)).toEqual(OFF);
      expect(await t.uiCall("count", {})).toEqual(OFF);
      expect(await t.workspaceOptions()).toBeUndefined();
      // An action with pre-steps (optional ones too) refuses to start; one without them is as before.
      const empty = { text: "", items: [], views: [] };
      for (const action of ["draft", "optional"]) expect(await t.prepare({ action, scope: "main", task: TASK })).toEqual({ ...empty, failed: "Tools are off" });
      expect(await t.prepare({ action: "chat", scope: "main", task: TASK })).toEqual(empty);
      await t.phaseEnded({ task: TASK, action: "draft", scope: "main", phase: "outline" });
      expect(t.info()).toEqual({ ids: ["count"], off: "Tools are off" });
    };
    await check();
    // No mod host for a moment (a restart): the mod was there, so the core still starts nothing.
    view = undefined;
    await check();
    expect(sandbox.start).not.toHaveBeenCalled();
  });
});
