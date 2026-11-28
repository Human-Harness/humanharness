// A core mod's setup step kind and its section after a new task's brief (mods step 5, job api-setup-step).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { type HarnessSetupStep, defineHarness, z } from "@humanharness/harness-sdk";
import type { CoreAfterBriefInfo, CoreMainCtx, CoreSetupStepKind } from "@humanharness/mod-sdk/core";
import { DataStore } from "@humanharness/workspace";
import { type CoreAppParts, coreAppFor } from "../../src/main/mods/core-app";
import { type HostDeps, ModHost } from "../../src/main/mods/host";
import { SetupSteps, afterBriefWith, setupStepViews } from "../../src/main/setup-steps";
import { emptyTasks } from "../../src/main/task-store";
import { setup as taskSetup } from "../task-manager-fixture";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hh-kind-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

async function loaded(over: Partial<HostDeps> = {}) {
  const h = new ModHost({
    config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) },
    services: () => ({}),
    notice: vi.fn(),
    changed: vi.fn(),
    coreApp: (id) => coreAppFor({ harness: { name: "Demo" } } as unknown as CoreAppParts, id),
    ...over,
  });
  await h.start([]);
  const mod = (id: string): CoreMainCtx<unknown> => {
    let ctx!: CoreMainCtx<unknown>;
    h.registerForTest(id, id, (c) => void (ctx = c as CoreMainCtx<unknown>), { core: true });
    return ctx;
  };
  return { h, mod, ctx: mod("words") };
}

/** A `quiz` step: a kind no manifest schema knows, which only a mod serves. */
const STEP = { id: "level", kind: "quiz", label: "Your level", action: "conocerte", writes: "profile", required: true } as unknown as HarnessSetupStep;
const harness = defineHarness({
  id: "tutor",
  name: "Tutor",
  core: "^0.1.0",
  engines: ["claude"],
  folder: { suggested: "Documents/Tutor" },
  instructions: "./AGENTS.md",
  permissions: { edit: "none", exec: false, web: false },
  blocks: {},
  actions: { conocerte: { label: "Get to know you", prompt: "t.md", cost: "medium" } },
  data: { profile: { scoped: false, single: true, schema: z.object({ name: z.string().min(1) }), agent: "write" } },
  author: "t",
});
const withStep = { ...harness, setup: [STEP] };

function steps(h: ModHost | null, open: () => string | undefined = () => undefined) {
  const base = fs.mkdtempSync(path.join(root, "f-"));
  const store = new DataStore(base, harness.data);
  const ctl = new SetupSteps({
    steps: [STEP],
    data: harness.data,
    actions: harness.actions,
    kind: (kind) => h?.setupStep(kind),
    base: async () => base,
    store: async () => store,
    write: async () => {},
    openAction: async () => open(),
    ranBefore: async () => false,
    quitting: () => false,
    changed: () => {},
    log: () => {},
  });
  return { ctl, store };
}

const view: CoreSetupStepKind["view"] = (step, s) => ({ action: step.action, cost: s.action?.cost, component: s.action?.label });
const quiz = (seen: unknown[] = []): CoreSetupStepKind => ({
  view,
  complete: async (step, s) => {
    seen.push({ id: step.id, action: s.action, open: await s.taskOpen(), written: await s.written() });
    if (await s.taskOpen()) return { ok: false, reason: "open" };
    return (await s.written()) ? { ok: true } : { ok: false, reason: "incomplete" };
  },
});
const BARE = { id: "level", kind: "quiz", label: "Your level", required: true };

describe("ctx.app.setupStep: a mod's kind", () => {
  it("decides when the step is complete, from the step and what the app tells it", async () => {
    const { h, ctx } = await loaded();
    const seen: unknown[] = [];
    ctx.app.setupStep("quiz", quiz(seen));
    let open: string | undefined = "conocerte";
    const { ctl, store } = steps(h, () => open);
    expect(await ctl.complete("level")).toEqual({ ok: false, reason: "open" });
    open = undefined;
    expect(await ctl.complete("level")).toEqual({ ok: false, reason: "incomplete" });
    await store.put("profile", { name: "Sofi" }, { who: "person", scope: "_app" });
    expect(await ctl.complete("level")).toMatchObject({ ok: true, state: { steps: { level: "done" } } });
    const action = { label: "Get to know you", cost: "medium" };
    expect(seen).toEqual([
      { id: "level", action, open: true, written: false },
      { id: "level", action, open: false, written: false },
      { id: "level", action, open: false, written: true },
    ]);
  });

  it("adds its fields to the step's view, never over the app's own", async () => {
    const { h, ctx } = await loaded();
    ctx.app.setupStep("quiz", { ...quiz(), view: (step, s) => ({ ...view(step, s), id: "other", required: false }) });
    expect(setupStepViews(withStep, (kind) => h.setupStep(kind))).toEqual([{ ...BARE, action: "conocerte", cost: "medium", component: "Get to know you" }]);
  });

  it("a kind no mod provides is an unknown kind: the step alone, and nothing completes it", async () => {
    const { h, ctx } = await loaded();
    const off = ctx.app.setupStep("quiz", quiz());
    off();
    for (const host of [h, null]) {
      expect(setupStepViews(withStep, (kind) => host?.setupStep(kind))).toEqual([BARE]);
      const { ctl } = steps(host);
      expect(await ctl.complete("level")).toEqual({ ok: false, reason: "unknown" });
      expect((await ctl.state()).steps.level).toBe("missing");
    }
  });

  it("a mod turned off provides nothing, and a second mod can't take a kind that is served", async () => {
    const { h, mod, ctx } = await loaded();
    ctx.app.setupStep("quiz", quiz());
    const other = mod("other");
    expect(() => other.app.setupStep("quiz", quiz())).toThrow(/Another mod/);
    await h.set("words", false);
    expect(h.setupStep("quiz")).toBeUndefined();
    other.app.setupStep("quiz", quiz());
    expect(h.setupStep("quiz")).toBeDefined();
  });

  it("a kind that throws completes nothing, keeps the step's own view and counts a strike", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { h, ctx } = await loaded();
    const broken = (): never => {
      throw new Error("broken");
    };
    ctx.app.setupStep("quiz", { complete: broken, view: broken });
    expect(setupStepViews(withStep, (kind) => h.setupStep(kind))).toEqual([BARE]);
    const { ctl } = steps(h);
    for (let i = 0; i < 3; i++) expect(await ctl.complete("level")).toEqual({ ok: false, reason: "unknown" });
    expect(h.setupStep("quiz")).toBeUndefined();
    quiet.mockRestore();
  });

  it("an answer that isn't one the app knows completes nothing", async () => {
    const { h, ctx } = await loaded();
    ctx.app.setupStep("quiz", { ...quiz(), complete: async () => ({}) as never });
    expect(await steps(h).ctl.complete("level")).toEqual({ ok: false, reason: "unknown" });
  });
});

describe("on.afterBrief", () => {
  const info: CoreAfterBriefInfo = { action: "conocerte", language: "en" };

  it("answers each mod's section; null, empty and a wrong shape add nothing, a throw counts a strike", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { h, mod, ctx } = await loaded();
    expect(h.registered("afterBrief")).toBe(false);
    const seen: unknown[] = [];
    ctx.on.afterBrief((i) => {
      seen.push(i);
      return "## One";
    });
    ctx.on.afterBrief(() => null);
    ctx.on.afterBrief(() => "  ");
    ctx.on.afterBrief(() => 4 as never);
    mod("other").on.afterBrief(async () => "## Two");
    mod("broken").on.afterBrief(() => {
      throw new Error("broken");
    });
    expect(h.registered("afterBrief")).toBe(true);
    expect(await h.afterBrief(info)).toEqual(["## One", "## Two"]);
    expect(seen).toEqual([info]);
    expect(quiet).toHaveBeenCalledWith(expect.stringContaining("Mod broken failed (1/3)"));
    await h.set("words", false);
    expect(await h.afterBrief(info)).toEqual(["## Two"]);
    quiet.mockRestore();
  });

  it("needs no ctx.app: a headless host serves it", async () => {
    const { h, ctx } = await loaded({ coreApp: undefined });
    expect(ctx.app).toBeUndefined();
    ctx.on.afterBrief(() => "## One");
    expect(await h.afterBrief(info)).toEqual(["## One"]);
  });

  it("is told the setup step the task's action runs, when it runs one", async () => {
    const { h, ctx } = await loaded();
    const declared = [STEP, { id: "tone", kind: "form", label: "Tone", settings: ["tone"] } as unknown as HarnessSetupStep];
    expect(afterBriefWith(h, declared)).toBeUndefined();
    expect(afterBriefWith(null, declared)).toBeUndefined();
    const seen: unknown[] = [];
    ctx.on.afterBrief((i) => {
      seen.push(i);
      return null;
    });
    await afterBriefWith(h, declared)!(info);
    await afterBriefWith(h, declared)!({ action: "practice", language: "es" });
    await afterBriefWith(h, undefined)!(info);
    expect(seen).toEqual([{ ...info, step: STEP }, { action: "practice", language: "es" }, info]);
  });

  const AFTER = "## After the brief\n\nSay hello.";

  it("sits right after the brief on a new task, before everything else, with no context item", async () => {
    // `session` has phases, whose sections follow the brief.
    const plain = taskSetup();
    await plain.manager.start("session");
    const asked: unknown[] = [];
    const t = taskSetup({
      extra: {
        afterBrief: async (i: unknown) => {
          asked.push(i);
          return [AFTER];
        },
      },
    });
    await t.manager.start("session");
    expect(asked).toEqual([{ action: "session", language: "en" }]);
    const { message } = t.turns[0];
    expect(message.replace(`${AFTER}\n\n`, "")).toBe(plain.turns[0].message);
    expect(message.indexOf(AFTER)).toBeGreaterThan(message.indexOf("# Task: session"));
    expect(message.indexOf(AFTER)).toBeLessThan(message.indexOf("Brief of warmup"));
    expect(message.slice(0, message.indexOf(AFTER))).not.toContain("Warm-up");
    expect(t.state().current?.start?.map((i) => i.id)).toEqual(plain.state().current?.start?.map((i) => i.id));
  });

  it("is absent from a resumed task's message", async () => {
    const state = emptyTasks();
    state.current = { id: "t9", action: "quiz", status: "waiting", startedAt: "2026-10-26T09:00:00.000Z", turns: 2, resume: true };
    const afterBrief = vi.fn(async () => [AFTER]);
    const t = taskSetup({ state, extra: { afterBrief } });
    await t.manager.ask("Go on");
    expect(t.turns[0].message).not.toContain(AFTER);
    expect(afterBrief).not.toHaveBeenCalled();
  });
});
