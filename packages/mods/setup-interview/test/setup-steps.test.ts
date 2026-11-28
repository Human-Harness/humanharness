// The `interview` step kind over the app's setup steps controller (setup-steps spec §3).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type SetupFormStep, defineHarness, setupFormSpec, z } from "@humanharness/harness-sdk";
import type { SettingsResult, SetupStepsState } from "@humanharness/protocol";
import { APP_SCOPE, DataStore, runDataRequest } from "@humanharness/workspace";
import { SetupSteps, setupStepViews } from "../../../shell/src/main/setup-steps";
import { interviewHost } from "./host";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "hh-interview-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const host = await interviewHost();
const kind = (k: string) => host.setupStep(k);

const NOW = "2026-10-27T10:00:00.000Z";
const harness = defineHarness({
  id: "tutor",
  name: "Tutor",
  core: "^0.1.0",
  engines: ["claude"],
  folder: { suggested: "Documents/Tutor" },
  instructions: "./AGENTS.md",
  permissions: { edit: "none", exec: false, web: false },
  blocks: {},
  actions: { conocerte: { label: "Get to know you", prompt: "t.md", cost: "light" } },
  data: { profile: { scoped: false, single: true, schema: z.object({ name: z.string().min(1), goal: z.string().min(3), note: z.string().optional() }), agent: "write" } },
  settings: { tab: "How I learn", fields: { tone: { schema: z.enum(["patient", "demanding"]), default: "patient", control: "segmented", label: "Tone" } } },
  mods: { "setup-interview": {} },
  setup: [
    { id: "conocerte", kind: "interview", label: "Get to know you", action: "conocerte", writes: "profile", required: true },
    { id: "estilo", kind: "form", label: "How the AI talks", settings: ["tone"] },
    { id: "goal", kind: "form", label: "Your goal", collection: "profile", fields: ["goal"] },
    { id: "ready", kind: "component", label: "Ready check", component: "ReadyStep", required: true },
  ],
  author: "t",
});

function setup(opts: { ranBefore?: () => Promise<boolean> } = {}) {
  const folder = fs.mkdtempSync(path.join(root, "f-"));
  const store = new DataStore(folder, harness.data);
  const pushed: SetupStepsState[] = [];
  const values: Record<string, unknown> = { tone: "patient" };
  let open: string | undefined;
  const ctl = new SetupSteps({
    steps: harness.setup!,
    data: harness.data,
    settings: harness.settings,
    kind,
    base: async () => folder,
    store: async () => store,
    write: async (request) => runDataRequest(store, request, { who: "person", scope: APP_SCOPE }),
    setSetting: async (field, value): Promise<SettingsResult> => {
      values[field] = value;
      return { ok: true, state: { values, pending: [] } };
    },
    settingValues: async () => values,
    openAction: async () => open,
    ranBefore: async () => (await opts.ranBefore?.()) ?? false,
    quitting: () => false,
    changed: (s) => void pushed.push(s),
    now: () => new Date(NOW),
  });
  const file = () => JSON.parse(fs.readFileSync(path.join(folder, ".harness", "setup.json"), "utf8"));
  return { ctl, store, folder, pushed, file, setOpen: (a?: string) => (open = a) };
}

const person = { who: "person" as const, scope: APP_SCOPE };

describe("SetupSteps: state", () => {
  it("a fresh folder whose first task (the interview's) then writes tasks.json still has its required steps blocking", async () => {
    let ran = false;
    const t = setup({ ranBefore: async () => ran });
    expect((await t.ctl.state()).blocking).toEqual(["conocerte", "ready"]);
    ran = true;
    await t.store!.put("profile", { name: "Sofi", goal: "Pass" }, person);
    expect(await t.ctl.complete("conocerte")).toMatchObject({ ok: true, state: { blocking: ["ready"] } });
    expect((await t.ctl.state()).blocking).toEqual(["ready"]);
    expect(t.file().finishedAt).toBeUndefined();
  });
});

describe("SetupSteps: an interview (spec §3: the task closed and the record passes its schema)", () => {
  it("is refused while its task is open, and with no record; done once both hold", async () => {
    const t = setup();
    t.setOpen("conocerte");
    expect(await t.ctl.complete("conocerte")).toEqual({ ok: false, reason: "open" });
    t.setOpen(undefined);
    expect(await t.ctl.complete("conocerte")).toEqual({ ok: false, reason: "incomplete" });
    await t.store!.put("profile", { name: "Sofi", goal: "Pass maths" }, person);
    const r = await t.ctl.complete("conocerte");
    expect(r.ok && r.state.blocking).toEqual(["ready"]);
  });

  it("another task being open doesn't matter", async () => {
    const t = setup();
    await t.store!.put("profile", { name: "Sofi", goal: "Pass maths" }, person);
    t.setOpen("practice");
    expect((await t.ctl.complete("conocerte")).ok).toBe(true);
  });
});

describe("setupStepViews", () => {
  it("what the window draws: a form's fields, an interview's action and cost, a component's name; never a brief", () => {
    const views = setupStepViews(harness, kind);
    expect(views.map((v) => [v.id, v.kind, v.label, v.required])).toEqual([
      ["conocerte", "interview", "Get to know you", true],
      ["estilo", "form", "How the AI talks", false],
      ["goal", "form", "Your goal", false],
      ["ready", "component", "Ready check", true],
    ]);
    expect(views[0]).toEqual({ id: "conocerte", kind: "interview", label: "Get to know you", required: true, action: "conocerte", cost: "light" });
    const [, estilo] = harness.setup!;
    expect(views[1].form).toEqual(setupFormSpec(estilo as SetupFormStep, harness));
    expect(views[1].form?.fields.map((f) => [f.name, f.kind])).toEqual([["tone", "choice"]]);
    // `goal` is z.string().min(3) with no max: a long text field.
    expect(views[2].form?.fields.map((f) => [f.name, f.kind, f.min])).toEqual([["goal", "longText", 3]]);
    expect(views[3]).toEqual({ id: "ready", kind: "component", label: "Ready check", required: true, component: "ReadyStep" });
    expect(setupStepViews({ actions: {}, data: {} })).toEqual([]);
  });
});
