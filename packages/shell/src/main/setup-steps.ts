import { type ActionCost, type Collection, type HarnessSecret, type HarnessSettings, type HarnessSetupStep, setupFormSpec, type z } from "@humanharness/harness-sdk";
import type { CoreAfterBriefInfo, CoreSetupStep, CoreSetupStepKind, CoreSetupStepViewServices } from "@humanharness/mod-sdk/core";
import type { InputIssue, SettingsResult, SetupStepResult, SetupStepView, SetupStepsState } from "@humanharness/protocol";
import { APP_SCOPE, type DataContext, DataError, type DataRequest, type DataStore } from "@humanharness/workspace";
import { DataUnavailable } from "./data-requests";
import type { ModHost } from "./mods/host";
import { type SetupFile, SetupStore, type StepMark, emptySetup, setupState } from "./setup-store";
import { interviewSection } from "./task-prompts";

/** The person, app-wide: setup steps belong to no scope (setup-steps spec §3). */
const PERSON: DataContext = { who: "person", scope: APP_SCOPE };

/** The step kinds the core serves itself, each as a mod serves its own (`ctx.app.setupStep`). */
const CORE_KINDS: Record<string, CoreSetupStepKind> = {
  // An interview needs its task closed and a valid record (setup-steps spec §3).
  interview: {
    complete: async (_step, s) => {
      if (await s.taskOpen()) return { ok: false, reason: "open" };
      return (await s.written()) ? { ok: true } : { ok: false, reason: "incomplete" };
    },
    view: (step, s) => ({ action: step.action, cost: s.action?.cost }),
  },
};

/** The mod that serves a kind (`ModHost.setupStep`), if one does. */
type ProvidedKinds = (kind: string) => CoreSetupStepKind | undefined;
type Actions = Record<string, { label: string; cost: ActionCost }>;

function kindOf(kind: string, provided: ProvidedKinds | undefined): CoreSetupStepKind | undefined {
  return provided?.(kind) ?? (Object.hasOwn(CORE_KINDS, kind) ? CORE_KINDS[kind] : undefined);
}

function viewServices(actions: Actions | undefined, id: string | undefined): CoreSetupStepViewServices {
  if (id === undefined || !actions || !Object.hasOwn(actions, id)) return {};
  return { action: { label: actions[id].label, cost: actions[id].cost } };
}

export interface SetupStepsDeps {
  /** The manifest's `setup`. */
  steps: readonly HarnessSetupStep[];
  /** The manifest's collections. */
  data: Record<string, Collection>;
  settings?: HarnessSettings;
  /** The manifest's actions: a step kind is told of its step's own. */
  actions?: Actions;
  /** The step kinds mods serve. Absent: the core's own only. */
  kind?: ProvidedKinds;
  /** The folder `.harness/` is under (`baseOf`, the profile's folder from plan 7); null before the app is set up. */
  base(): Promise<string | null>;
  /** That folder's data store. */
  store(): Promise<DataStore | null>;
  /** Writes as the person, app-wide: `hh:data`'s handler, with its checks, its refusals and its `Data:` commit. */
  write(request: DataRequest): Promise<unknown>;
  /** SettingsController.set: one field, with its rules. Absent without settings. */
  setSetting?(field: string, value: unknown): Promise<SettingsResult>;
  /** SettingsController.values. */
  settingValues?(): Promise<Record<string, unknown>>;
  /** The open task's action, if a task is open. */
  openAction(): Promise<string | undefined>;
  /** The folder ran tasks before (`tasks.json` exists). */
  ranBefore(base: string): Promise<boolean>;
  /** ConnectionsController.allSet: every id is stored. Absent without `secrets`: a connect step is then never done. */
  secretsSet?(ids: readonly string[]): Promise<boolean>;
  quitting(): boolean;
  /** Tells the window. */
  changed(state: SetupStepsState): void;
  now?(): Date;
  log?(message: string, err?: unknown): void;
}

const invalid = (errors: InputIssue[]): SetupStepResult => ({ ok: false, reason: "invalid", errors });
/** Also when `setup.json` can't be read: saving would lose every recorded step. */
const NOT_READY: SetupStepResult = { ok: false, reason: "not-ready" };
const isRecord =(v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The harness's setup steps in the main process (setup-steps spec §3–§5). State lives in `.harness/setup.json`; what a
 * step produces lives in data or settings (D3). Every change runs one at a time and tells the window.
 */
export class SetupSteps {
  private writes: Promise<unknown> = Promise.resolve();
  private readonly ids: string[];

  constructor(private readonly d: SetupStepsDeps) {
    this.ids = d.steps.map((s) => s.id);
  }

  /** In line with the changes: a read can write the backfill (`read`), which must not land over a new mark. */
  state(): Promise<SetupStepsState> {
    return this.serial(() => this.current());
  }

  /**
   * The app just became set up (or started set up): the folder's first read records it at once, and the window hears
   * the state. A fresh folder is then on file as fresh before any task can write tasks.json (spec §8 Q3).
   */
  record(): Promise<SetupStepsState> {
    return this.serial(async () => {
      const base = await this.ready();
      const file = base ? await this.read(base) : null;
      return file ? this.push(file) : setupState(emptySetup(), this.d.steps);
    });
  }

  /** A form step's current values: the record's fields it asks for, or the settings' values. {} for anything else. */
  async values(id: unknown): Promise<Record<string, unknown>> {
    const step = this.find(id);
    if (step?.kind !== "form") return {};
    if (step.settings) {
      const all = (await this.d.settingValues?.().catch(() => null)) ?? {};
      return Object.fromEntries(step.settings.filter((n) => Object.hasOwn(all, n)).map((n) => [n, all[n]]));
    }
    const store = await this.d.store().catch(() => null);
    const record = store && step.collection ? await store.get(step.collection, undefined, PERSON).catch(() => null) : null;
    return record ? Object.fromEntries((step.fields ?? []).filter((f) => Object.hasOwn(record, f)).map((f) => [f, record[f]])) : {};
  }

  /** A form's Next (spec §3 `form`): the same checks as any write, then the step is done. */
  submit(id: unknown, value: unknown): Promise<SetupStepResult> {
    return this.serial(async () => {
      const step = this.find(id);
      if (step?.kind !== "form") return { ok: false, reason: "unknown" };
      const base = await this.ready();
      if (!base) return { ok: false, reason: "not-ready" };
      if (!isRecord(value)) return invalid([{ path: "", message: "Expected the form's fields" }]);
      // The step's state couldn't be kept: don't write its data either.
      if (!(await this.read(base))) return NOT_READY;
      const errors = step.settings ? await this.saveSettings(step.settings, value) : await this.saveRecord(step, value);
      if (errors.length > 0) return invalid(errors);
      return this.mark(base, step.id, "done");
    });
  }

  /**
   * The end of any step but a form. A connect step needs every secret it lists set (tools spec §9), a component's
   * ends here, and any other kind decides for itself (a mod's, else the core's); a kind nobody serves never ends.
   */
  complete(id: unknown): Promise<SetupStepResult> {
    return this.serial(async () => {
      const step = this.find(id);
      if (!step || step.kind === "form") return { ok: false, reason: "unknown" };
      const base = await this.ready();
      if (!base) return { ok: false, reason: "not-ready" };
      if (step.kind === "connect") {
        if (!(await this.secretsSet(step.secrets))) return { ok: false, reason: "incomplete" };
      } else if (step.kind !== "component") {
        const kind = kindOf(step.kind, this.d.kind);
        if (!kind) return { ok: false, reason: "unknown" };
        const answer = await this.ask(kind, step);
        if (!answer.ok) return answer;
      }
      return this.mark(base, step.id, "done");
    });
  }

  private async ask(kind: CoreSetupStepKind, step: CoreSetupStep) {
    return kind.complete(step, {
      ...viewServices(this.d.actions, step.action),
      taskOpen: async () => step.action !== undefined && (await this.d.openAction().catch(() => undefined)) === step.action,
      written: async () => step.writes !== undefined && (await this.hasRecord(step.writes)),
    });
  }

  /** Remembered, offered again from Settings (D5). A done step stays done. */
  skip(id: unknown): Promise<SetupStepResult> {
    return this.serial(async () => {
      const step = this.find(id);
      if (!step) return { ok: false, reason: "unknown" };
      if (step.required) return { ok: false, reason: "required" };
      const base = await this.ready();
      if (!base) return { ok: false, reason: "not-ready" };
      const file = await this.read(base);
      if (!file) return NOT_READY;
      if (Object.hasOwn(file.steps, step.id) && file.steps[step.id].state === "done") return { ok: true, state: setupState(file, this.d.steps) };
      return this.mark(base, step.id, "skipped");
    });
  }

  /** The setup screen reached "All set": the first time is kept, and every step now counts as seen. */
  finish(): Promise<SetupStepsState> {
    return this.serial(() => this.see(true));
  }

  /** Settings showed the list: steps added by an update count from now on (spec §8 Q3). */
  acknowledge(): Promise<SetupStepsState> {
    return this.serial(() => this.see(false));
  }

  private async see(finishing: boolean): Promise<SetupStepsState> {
    const base = await this.ready();
    if (!base) return this.current();
    const file = await this.read(base);
    if (!file) return setupState(emptySetup(), this.d.steps);
    const known = file.known ?? [];
    if ((!finishing || file.finishedAt) && this.ids.every((id) => known.includes(id))) return setupState(file, this.d.steps);
    const next: SetupFile = { ...file, ...(file.finishedAt || !finishing ? {} : { finishedAt: this.nowIso() }), known: [...this.ids] };
    await this.save(base, next);
    return this.push(next);
  }

  private find(id: unknown): HarnessSetupStep | undefined {
    return typeof id === "string" ? this.d.steps.find((s) => s.id === id) : undefined;
  }

  private async ready(): Promise<string | null> {
    if (this.d.quitting()) return null;
    return this.d.base().catch(() => null);
  }

  /** What the window sees: an unreadable file reads as empty (nothing is saved over it). Not serialized: callers are. */
  private async current(): Promise<SetupStepsState> {
    const base = await this.d.base().catch(() => null);
    return setupState((base ? await this.read(base) : null) ?? emptySetup(), this.d.steps);
  }

  /**
   * The folder's file; a folder with no file that ran tasks before counts as set up before these steps existed.
   * Either way the first read saves what it found. Null when the file is there but can't be read (EACCES, EIO, a
   * failed set-aside): no write may save over it.
   */
  private async read(base: string): Promise<SetupFile | null> {
    let stored: SetupFile | null;
    try {
      stored = await new SetupStore(base, this.ids).load();
    } catch (err) {
      this.log("Could not read setup.json", err);
      return null;
    }
    if (stored) return stored;
    // A fresh folder is recorded as fresh at once: its first task (the interview's) writes tasks.json, and a later
    // read must not then take it for a folder that predates these steps.
    const ran = await this.d.ranBefore(base).catch(() => false);
    const file: SetupFile = ran ? { ...emptySetup(), finishedAt: this.nowIso(), known: [] } : emptySetup();
    await this.save(base, file).catch((err: unknown) => this.log("Could not write setup.json", err));
    return file;
  }

  private async mark(base: string, id: string, state: StepMark): Promise<SetupStepResult> {
    const file = await this.read(base);
    if (!file) return NOT_READY;
    const next: SetupFile = { ...file, steps: { ...file.steps, [id]: { state, at: this.nowIso() } } };
    await this.save(base, next);
    return { ok: true, state: this.push(next) };
  }

  private save(base: string, file: SetupFile): Promise<void> {
    return new SetupStore(base, this.ids).save(file);
  }

  private push(file: SetupFile): SetupStepsState {
    const state = setupState(file, this.d.steps);
    try {
      this.d.changed(state);
    } catch (err) {
      this.log("Could not send the setup steps to the window", err);
    }
    return state;
  }

  private async secretsSet(ids: readonly string[]): Promise<boolean> {
    // An empty list is never "all set", whatever the schema lets through.
    if (!this.d.secretsSet || ids.length === 0) return false;
    return this.d.secretsSet(ids).then(
      (all) => all === true,
      () => false,
    );
  }

  private async hasRecord(collection: string): Promise<boolean> {
    const store = await this.d.store().catch(() => null);
    if (!store) return false;
    return store.readAll(collection, APP_SCOPE).then(
      (r) => r.records.length > 0,
      () => false,
    );
  }

  /** Each settings field through the settings controller; the first refusal stops the rest. */
  private async saveSettings(names: string[], value: Record<string, unknown>): Promise<InputIssue[]> {
    if (!this.d.setSetting) return [{ path: "", message: "This harness has no settings" }];
    for (const name of names) {
      if (!Object.hasOwn(value, name)) continue;
      const r = await this.d.setSetting(name, value[name]);
      if (!r.ok) return [{ path: name, message: r.message ?? "That didn't save" }];
    }
    return [];
  }

  /** The step's fields, each checked against its schema, merged into the record and written as the person with `put`. */
  private async saveRecord(step: Extract<HarnessSetupStep, { kind: "form" }>, value: Record<string, unknown>): Promise<InputIssue[]> {
    const collection = step.collection!;
    const shape = this.d.data[collection].schema.shape as Record<string, z.ZodType>;
    const picked: Record<string, unknown> = {};
    const errors: InputIssue[] = [];
    for (const f of step.fields ?? []) {
      if (!Object.hasOwn(value, f) || !Object.hasOwn(shape, f)) continue;
      const parsed = shape[f].safeParse(value[f]);
      if (parsed.success) picked[f] = parsed.data;
      else errors.push({ path: f, message: parsed.error.issues.map((i) => i.message).join("; ") });
    }
    if (errors.length > 0) return errors;
    const store = await this.d.store().catch(() => null);
    const stored = (store ? await store.get(collection, undefined, PERSON).catch(() => null) : null) ?? {};
    // The form's fields come only from its answer: one it sent no value for (an optional field cleared) is cleared.
    const asked = new Set(step.fields ?? []);
    const before = Object.fromEntries(Object.entries(stored).filter(([k]) => !asked.has(k)));
    try {
      await this.d.write({ op: "put", collection, record: { ...before, ...picked } });
      return [];
    } catch (err) {
      if (err instanceof DataError || err instanceof DataUnavailable) return [{ path: "", message: err.message }];
      this.log("Could not save the setup form", err);
      return [{ path: "", message: "Something went wrong with the data" }];
    }
  }

  private nowIso(): string {
    return (this.d.now?.() ?? new Date()).toISOString();
  }

  private log(message: string, err?: unknown): void {
    if (this.d.log) this.d.log(message, err);
    else console.error(message, err);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writes.then(fn, fn);
    this.writes = run.catch(() => undefined);
    return run;
  }
}

/**
 * Called when the config may have just become valid (its save, the app's start): with a valid config, the folder's
 * setup is recorded before any task starts. A harness with no `setup` has no controller and writes nothing (D0).
 */
export async function recordSetup(ctl: SetupSteps | null, configured: () => Promise<boolean>, log: (message: string, err: unknown) => void = console.error): Promise<void> {
  if (!ctl) return;
  try {
    if (await configured()) await ctl.record();
  } catch (err) {
    log("Could not record the setup steps", err);
  }
}

/** What a new task's message carries right after its brief (task-manager.ts). */
export interface BriefDeps {
  /** Each interview step's action and the collection it writes (setup-steps spec §3). Absent or empty: none (D0). */
  interviews?: Record<string, string>;
  /** The core mods' `on.afterBrief` sections (`afterBriefWith`). Absent: no mod registered one (D0). */
  afterBrief?(info: { action: string; language: string }): Promise<string[]>;
}

/** The sections right after a new task's brief: the mods', then the core's for a task of an interview step's action. */
export async function briefSections(d: BriefDeps, action: string, language: string): Promise<string[]> {
  const mods = d.afterBrief ? await d.afterBrief({ action, language }) : [];
  return d.interviews && Object.hasOwn(d.interviews, action) ? [...mods, interviewSection(d.interviews[action])] : mods;
}

/** `BriefDeps.afterBrief` over the mod host, which also tells each hook the setup step the task's action runs. */
export function afterBriefWith(mods: Pick<ModHost, "registered" | "afterBrief"> | null, steps: readonly HarnessSetupStep[] | undefined) {
  if (!mods?.registered("afterBrief")) return undefined;
  return (info: Omit<CoreAfterBriefInfo, "step">): Promise<string[]> => {
    const step = steps?.find((s) => "action" in s && s.action === info.action);
    return mods.afterBrief(step ? { ...info, step } : info);
  };
}

/**
 * What the window draws of each setup step (spec §3), in order: a form's fields, a connect step's secrets (ids, labels,
 * help; never a value), a component's name, and of any other kind what the one who serves it says (an interview's
 * action and cost). A kind nobody serves is the step alone: the window shows it as unknown.
 */
export function setupStepViews(
  h: {
    setup?: readonly HarnessSetupStep[];
    actions: Actions;
    data: Record<string, Collection>;
    settings?: HarnessSettings;
    secrets?: readonly HarnessSecret[];
  },
  kinds?: ProvidedKinds,
): SetupStepView[] {
  return (h.setup ?? []).map((s): SetupStepView => {
    const base = { id: s.id, kind: s.kind, label: s.label, required: s.required, ...(s.description ? { description: s.description } : {}) };
    if (s.kind === "form") return { ...base, form: setupFormSpec(s, h) };
    // The manifest guarantees each listed id is declared; the step's order is kept.
    if (s.kind === "connect") return { ...base, secrets: s.secrets.flatMap((id) => (h.secrets ?? []).filter((x) => x.id === id).map((x) => ({ id: x.id, label: x.label, ...(x.help ? { help: x.help } : {}) }))) };
    if (s.kind === "component") return { ...base, component: s.component };
    const step: CoreSetupStep = s;
    return { ...kindOf(step.kind, kinds)?.view(step, viewServices(h.actions, step.action)), ...base } as SetupStepView;
  });
}
