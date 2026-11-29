// What the core answers for the harness's tools (mods step 6a): the tools are a mod's, so the core only refuses what
// needs them while no mod runs them, and its job runner reaches them through the service the mod provides.
import { describe, expect, it, vi } from "vitest";
import type { LoadedHarness } from "@humanharness/harness-sdk";
import type { ModHost } from "../../src/main/mods/host";
import { type ProvidedTools, modRecipeTools } from "../../src/main/mods/tools-off";
import { type TaskDepsDeps, createTaskDeps } from "../../src/main/task-deps";

const harness = {
  tools: { count: "./tools/count.ts" },
  actions: {
    draft: { label: "Draft", pre: [{ tool: "count" }], phases: [{ id: "outline", expects: [{ tool: "count" }] }] },
    optional: { label: "Optional", pre: [{ tool: "count", optional: true }] },
    chat: { label: "Chat" },
  },
} as unknown as LoadedHarness;

const deps = (modHost: unknown, h: LoadedHarness = harness) =>
  createTaskDeps({
    harness: () => h,
    modHost: () => modHost as ModHost | null,
    hooks: {},
    settingsCtl: () => null,
    pluginsCtl: () => null,
    linked: () => null,
    jobsHost: () => null,
    tasks: () => ({ runningTask: async () => null }),
  } as unknown as TaskDepsDeps);

const none = { preparer: () => null, phaseEnder: () => null };
const start = { scope: "main", task: "t1" };

describe("a task's start while no mod runs the tools", () => {
  it("an action with pre-steps (optional ones too) refuses to start, mods restarting included", async () => {
    for (const host of [none, null]) {
      for (const action of ["draft", "optional"])
        expect(await deps(host).prepare!({ action, ...start })).toEqual({ text: "", items: [], views: [], failed: "Tools are off" });
      expect(await deps(host).prepare!({ action: "chat", ...start })).toEqual({ text: "", items: [], views: [] });
      expect(deps(host).phaseEnded).toBeUndefined();
    }
  });

  it("a harness without pre-steps starts its tasks as before (D0)", () => {
    const plain = { actions: { chat: { label: "Chat" } } } as unknown as LoadedHarness;
    expect(deps(null, plain).prepare).toBeUndefined();
    expect(deps(null, plain).phaseEnded).toBeUndefined();
  });

  it("the running mod's own take the core's place", () => {
    const prepare = async () => ({ text: "p", items: [], views: [] });
    const ended = async () => {};
    const d = deps({ preparer: () => prepare, phaseEnder: () => ended });
    expect(d.prepare).toBe(prepare);
    expect(d.phaseEnded).toBe(ended);
  });
});

describe("a recipe's tools, as the job runner reaches them", () => {
  const call = { tool: "count", args: {}, caller: "job" as const, scope: null };
  const OFF = { ok: false, error: "Tools are off" };

  function service(answer: string) {
    return {
      registry: { call: vi.fn(async () => ({ ok: true as const, result: answer })), meta: vi.fn(async () => null), note: vi.fn(async () => {}) },
      withRunTrailer: vi.fn(<T>(_t: unknown, fn: () => Promise<T>) => fn()),
      trace: vi.fn(async () => []),
      runToolStep: vi.fn(async () => ({ ok: true as const, value: answer })),
      jobLimits: vi.fn(() => ({ job: "daily", web: true, exec: false })),
      lastCallOf: vi.fn(() => ({ tool: "count", resultSummary: answer })),
    };
  }

  it("are the provided service's, looked up at each use", async () => {
    let now = service("first");
    const t = modRecipeTools(() => now as unknown as ProvidedTools);
    // The job runner takes the registry once.
    const registry = t.registry;
    expect(await registry.call(call)).toEqual({ ok: true, result: "first" });
    now = service("second");
    expect(await registry.call(call)).toEqual({ ok: true, result: "second" });
    await registry.meta("count");
    await registry.note({ tool: "count", caller: "job", text: "note" });
    expect(await t.withRunTrailer({ task: "run" } as never, async () => 7)).toBe(7);
    await t.trace("run");
    for (const fn of [now.registry.meta, now.registry.note, now.withRunTrailer, now.trace]) expect(fn).toHaveBeenCalledTimes(1);
    expect(t.service()).toBe(now);
  });

  it("while no mod provides it, every call answers that tools are off and a job reaches nothing", async () => {
    const t = modRecipeTools(() => undefined);
    expect(await t.registry.call(call)).toEqual(OFF);
    expect(await t.registry.meta("count")).toBeNull();
    await t.registry.note({ tool: "count", caller: "job", text: "note" });
    expect(await t.withRunTrailer({ task: "run" } as never, async () => 7)).toBe(7);
    expect(await t.trace("run")).toEqual([]);
    expect(await t.service().runToolStep(t.registry, { tool: "count" } as never, {} as never, call)).toEqual(OFF);
    expect(t.service().jobLimits({} as never, "daily")).toEqual({ job: "daily", web: false, exec: false });
    expect(t.service().jobLimits({} as never, undefined)).toEqual({ job: "(unknown)", web: false, exec: false });
    expect(t.service().lastCallOf([])).toBeNull();
  });
});
