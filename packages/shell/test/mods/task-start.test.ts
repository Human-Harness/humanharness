import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { ModelProfile } from "@humanharness/engines";
import type { SavedNote, Tier } from "@humanharness/harness-sdk";
import { MOD_ID } from "@humanharness/mod-sdk";
import type { Event } from "@humanharness/runtime";
import { MOD_ID as TRAILER_MOD_ID } from "@humanharness/workspace";
import { ModHost } from "../../src/main/mods/host";
import { resolveMods } from "../../src/main/mods/resolve";
import { buildServices } from "../../src/main/mods/services";
import { modTaskStart } from "../../src/main/mods/task-start";
import { type TaskDeps, TaskManager } from "../../src/main/task-manager";
import { QUESTION_PROMPT, fillPrompt } from "../../src/main/task-prompts";
import { QUESTION_MAX, TaskStore, type TasksFile, emptyTasks } from "../../src/main/task-store";
import type { TurnOptions } from "../../src/main/turn-controller";

const fx = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/mods");
const ok: Event = { type: "done", ok: true };
const NOTE: SavedNote = { title: "Event", summary: ["An event."], decisions: [], files: [], open: [] };
const saveNote: Event = { type: "block", name: "save_note", data: NOTE };
const profileOf = (tier: Tier): ModelProfile => ({ engine: "claude", tier, model: "sonnet", effort: "medium", cap: 200_000 });
const PROMPT = "Explain this event from 1913 for someone curious: Sample event.";
const EXPLAIN = { title: "Explain", prompt: PROMPT, tier: "light" as const };

/** The app's task manager over memory, and a host running the `starter` fixture mod wired to it. */
async function setup(o: { state?: TasksFile; script?: Event[][]; gate?: Promise<void>; blocked?: () => string | null; fixtures?: boolean; extra?: Partial<TaskDeps> } = {}) {
  let state = o.state ?? emptyTasks();
  const script = [...(o.script ?? [])];
  const turns: { message: string; options: TurnOptions }[] = [];
  const trailers: unknown[] = [];
  /** What the window gets, in order: the turn notices and the events. */
  const sent: unknown[] = [];
  let busy = false;
  let gate = o.gate;
  let n = 0;
  const manager = new TaskManager({
    store: { load: async () => structuredClone(state), save: async (s) => void (state = structuredClone(s)) },
    turns: {
      isBusy: () => busy,
      cancel: () => {},
      send: async (message, options) => {
        busy = true;
        turns.push({ message, options });
        const g = gate;
        gate = undefined;
        await g;
        for (const e of script.shift() ?? [ok]) {
          // As the turn controller: a quiet turn's events stay out of the window.
          if (!options.quiet) sent.push(e);
          options.onEvent?.(e);
        }
        busy = false;
      },
    },
    actions: { study: { label: "Study" } },
    path: ["study"],
    readPrompt: async (action) => `# Task: ${action}\n\n{{notesIndex}}`,
    language: async () => "en",
    engine: async () => "claude",
    notes: async () => [],
    writeNote: async () => {},
    endSession: async () => {},
    saveHistory: async (_message, trailer) => void trailers.push(trailer),
    changed: () => {},
    taskTurn: (notice) => void sent.push(notice),
    emit: (e) => void sent.push(e),
    ...o.extra,
    profileFor: async (...args: [string | undefined, Tier?, Tier?]) => profileOf(args[2] ?? args[1] ?? "standard"),
    newId: () => `t${++n}`,
  });
  const { mods } = await resolveMods({ declared: { starter: {} }, harnessModsDir: fx, local: [], core: {} });
  const log = vi.fn();
  const startTask = modTaskStart({ tasks: () => manager, blocked: o.blocked ?? (() => null), log });
  const host = new ModHost({
    config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) },
    services: buildServices({
      harnessId: "demo",
      userData: "/nowhere",
      base: async () => null,
      engineRun: async () => ({ ok: false, text: "" }),
      runningTask: async () => null,
      noteTitles: async () => [],
      notify: () => {},
      startTask,
      ...(o.fixtures !== undefined ? { fixtures: o.fixtures } : {}),
    }),
    notice: vi.fn(),
    changed: vi.fn(),
    hookMs: 5_000,
  });
  await host.start(mods);
  const explain = (task: unknown) => host.call("starter", "explain", task);
  return { host, manager, explain, startTask, turns, trailers, sent, log, state: () => state };
}

describe("ctx.tasks.start", () => {
  it("opens a new free question with the prompt on the tier, showing the title, and the mod in the trailer", async () => {
    const t = await setup();
    expect(await t.explain(EXPLAIN)).toBe("started");
    await t.manager.idle();
    expect(t.turns[0].message).toBe(fillPrompt(QUESTION_PROMPT, { language: "en", notesIndex: "", question: PROMPT }));
    expect(t.turns[0].options.display).toBe("Explain");
    expect(t.turns[0].options.mod).toBe("starter");
    expect(t.state().current).toMatchObject({ id: "t1", question: PROMPT, mod: "starter", status: "waiting", profile: { tier: "light" } });
    expect(t.state().current).not.toHaveProperty("action");
    expect(await t.manager.trailerNow()).toEqual({ task: "t1", mod: "starter" });
  });

  it("tells the window about the new task, with its title and never the prompt, before the turn's first event", async () => {
    const state: TasksFile = { ...emptyTasks(), current: { id: "t0", action: "study", status: "waiting", startedAt: "", turns: 1 } };
    const text: Event = { type: "text", delta: "In 1913." };
    const t = await setup({ state, script: [[saveNote, ok], [text, ok]] });
    await t.explain(EXPLAIN);
    await t.manager.idle();
    expect(t.sent).toEqual([{ task: "t1", kind: "start", title: "Explain" }, text, ok]);
  });

  it("a plugin's prepared task sends no notice: its window draws the line itself", async () => {
    const t = await setup();
    await t.manager.startPrepared({ prompt: PROMPT, display: "Explain", plugin: "on-this-day" });
    expect(t.sent).toEqual([ok]);
  });

  it("a parallel harness's lane sends the notice too: its window shows another task's chat until then", async () => {
    const t = await setup({ extra: { successor: async () => {} } });
    await t.explain(EXPLAIN);
    await t.manager.idle();
    expect(t.sent).toEqual([{ task: "t1", kind: "start", title: "Explain" }, ok]);
  });

  it("a turn that never starts ends the one the window shows, with a failed done", async () => {
    const t = await setup({ extra: { turns: { isBusy: () => false, cancel: () => {}, send: () => Promise.reject(new Error("The app is closing")) } } });
    await t.explain(EXPLAIN);
    await t.manager.idle();
    await vi.waitFor(() => expect(t.log).toHaveBeenCalled());
    expect(t.sent).toEqual([
      { task: "t1", kind: "start", title: "Explain" },
      { type: "done", ok: false, error: { code: "agent-crashed", detail: "The app is closing" } },
    ]);
    expect(t.state().current).toBeNull();
  });

  it("without a tier it runs where a typed question would", async () => {
    const t = await setup();
    await t.explain({ title: "Explain", prompt: PROMPT });
    await t.manager.idle();
    expect(t.state().current?.profile?.tier).toBe("standard");
  });

  it("closes the open task first: its closing turn writes the note", async () => {
    const state: TasksFile = { ...emptyTasks(), current: { id: "t0", action: "study", status: "waiting", startedAt: "", turns: 1 } };
    const t = await setup({ state, script: [[saveNote, ok]] });
    await t.explain(EXPLAIN);
    await t.manager.idle();
    expect(t.turns.map((x) => x.options.phase)).toEqual(["close", "run"]);
    expect(t.trailers).toEqual([{ task: "t0", action: "study" }]);
    expect(t.state().current).toMatchObject({ id: "t1", mod: "starter" });
  });

  it("resolves once the app took the task, not when its first turn ends (a mod's call has a time limit)", async () => {
    let release!: () => void;
    const t = await setup({ gate: new Promise<void>((r) => (release = r)) });
    expect(await t.explain(EXPLAIN)).toBe("started");
    await expect(t.explain(EXPLAIN)).rejects.toThrow(/A turn is already running/);
    release();
    await t.manager.idle();
    expect(t.turns).toHaveLength(1);
  });

  it("a mod that is off can't call it, nor by a ctx it kept", async () => {
    const t = await setup();
    const kept = (globalThis as unknown as { __hhStarter: (task: unknown) => Promise<void> }).__hhStarter;
    await t.host.set("starter", false);
    await expect(t.explain(EXPLAIN)).rejects.toThrow(/is off/);
    await expect(kept(EXPLAIN)).rejects.toThrow(/is off/);
    await t.manager.idle();
    expect(t.turns).toEqual([]);
    expect(t.state().current).toBeNull();
  });

  it("refuses a prompt over the question limit with a message, ending nothing", async () => {
    const state: TasksFile = { ...emptyTasks(), current: { id: "t0", status: "waiting", startedAt: "", turns: 1 } };
    const t = await setup({ state });
    await expect(t.explain({ ...EXPLAIN, prompt: "x".repeat(QUESTION_MAX + 1) })).rejects.toThrow(`The prompt is too long: at most ${QUESTION_MAX} characters`);
    expect(t.turns).toEqual([]);
    expect(t.state().current).toMatchObject({ id: "t0", status: "waiting" });
  });

  it("takes a prompt of exactly the limit, whole", async () => {
    const t = await setup();
    await t.explain({ ...EXPLAIN, prompt: "x".repeat(QUESTION_MAX) });
    await t.manager.idle();
    expect(t.state().current?.question).toHaveLength(QUESTION_MAX);
    expect(t.state().current).not.toHaveProperty("questionCut");
  });

  it("refuses a malformed task", async () => {
    const t = await setup();
    const bad = [undefined, null, "go", {}, { title: "T" }, { prompt: "p" }, { title: " ", prompt: "p" }, { title: "T", prompt: "  " }, { title: "x".repeat(201), prompt: "p" }, { title: "T", prompt: "p", tier: "huge" }];
    for (const task of bad) await expect(t.startTask("starter", task as never)).rejects.toThrow(/ctx\.tasks\.start/);
    expect(t.turns).toEqual([]);
  });

  it("is refused while the app holds turns, before anything closes", async () => {
    const state: TasksFile = { ...emptyTasks(), current: { id: "t0", status: "waiting", startedAt: "", turns: 1 } };
    const t = await setup({ state, blocked: () => "The app is closing" });
    await expect(t.explain(EXPLAIN)).rejects.toThrow(/The app is closing/);
    expect(t.turns).toEqual([]);
    expect(t.state().current).toMatchObject({ id: "t0" });
  });

  it("logs a failure after the task was taken, which the mod no longer hears about", async () => {
    const startTask = (fail: Error) => {
      const log = vi.fn();
      const start = modTaskStart({
        tasks: () => ({ startPrepared: async (p) => { p.taken?.(); throw fail; } }),
        blocked: () => null,
        log,
      });
      return { log, start };
    };
    const t = startTask(new Error("disk full"));
    await expect(t.start("starter", EXPLAIN)).resolves.toBeUndefined();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.log).toHaveBeenCalledWith("starter", expect.any(Error));
  });

  it("ctx.fixtures is the app's flag, false without it", async () => {
    for (const [fixtures, want] of [[true, true], [false, false], [undefined, false]] as const) {
      const t = await setup(fixtures === undefined ? {} : { fixtures });
      expect(await t.host.call("starter", "fixtures", null)).toBe(want);
    }
  });

  it("tasks.json and the history keep a mod id of mod.json's shape", () => {
    expect(TRAILER_MOD_ID.source).toBe(MOD_ID.source);
    expect(TRAILER_MOD_ID.flags).toBe(MOD_ID.flags);
  });

  it("tasks.json keeps a task's mod, and drops an invalid id", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hh-mod-start-"));
    const store = new TaskStore(dir);
    const current = (mod: string) => ({ id: "t1", status: "waiting" as const, startedAt: "", turns: 1, question: "q", mod });
    try {
      await store.save({ ...emptyTasks(), current: current("on-this-day") });
      expect((await store.load()).current?.mod).toBe("on-this-day");
      await store.save({ ...emptyTasks(), current: current("Bad Id/..") });
      expect((await store.load()).current).not.toHaveProperty("mod");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
