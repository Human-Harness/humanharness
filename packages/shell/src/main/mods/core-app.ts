import type { EngineDef, ModelProfile } from "@humanharness/engines";
import type { TaskRef, Tier } from "@humanharness/mod-sdk";
import type { CoreApp, CoreContextRecord, CoreDailyInput, CorePhase } from "@humanharness/mod-sdk/core";
import type { PickInput } from "@humanharness/policies";
import type { EngineAnswer, EngineSessionOptions } from "@humanharness/runtime";
import type { UsageRecord } from "../usage-log";
import type { CodeParts } from "./code-parts";
import { type CoreSecretParts, coreSecrets } from "./core-secrets";

/** A session as the app opens it (EngineSession, or a fake in tests). */
export interface CoreSessionLike {
  readonly profile: ModelProfile;
  ask(prompt: string, signal: AbortSignal): Promise<EngineAnswer>;
  close(): Promise<void>;
}

/** What a core mod needs to translate the app: the language, the engine a run uses and where it writes. */
export interface CoreServiceParts {
  userData: string;
  mock: boolean;
  language: CoreApp["language"];
  /** The set-up engine when a run could use it now, else null (engine-change.ts's `translateEngine`). */
  engineReady(fresh?: boolean): Promise<EngineDef | null>;
  configuredEngine(): Promise<string | null>;
  /** With the saved models, cleaned; `policyId` undefined is the saved choice. */
  pickProfile(policyId: string | undefined, input: Omit<PickInput, "offer" | "models">): Promise<ModelProfile>;
  mainEntry(name: string): string;
  /** To the current base's log, or nowhere. */
  appendUsage(line: UsageRecord): Promise<void>;
}

/**
 * The app's parts behind a core mod's `ctx.app` (app-lifecycle.ts builds them once).
 * Engine-typed; `coreAppFor` gives a mod the same by engine id.
 */
export interface CoreAppParts {
  /** `mods`: the manifest's raw mod configs; Sidekick reads `mods.sidekick`. */
  harness: { name: string; tagline?: string; tone?: string; mods?: Readonly<Record<string, unknown>> };
  /** Absent only in tests of other parts: `mock` is then false, `userData` empty, and each call throws. */
  services?: CoreServiceParts;
  phases(action: string | undefined): readonly CorePhase[];
  phaseBrief(action: string, phase: string): Promise<string | null>;
  dataTables(): string[];
  setup(): Promise<{ engineId: string; base: string } | null>;
  task(): Promise<(TaskRef & { phase?: string }) | null>;
  /** The open task's context record and the "Add now" turn (the task manager's own). */
  tasks: {
    contextRecord(taskId: string): Promise<CoreContextRecord | null>;
    addContext(taskId: string, path: string): { accepted: Promise<unknown>; done: Promise<void> };
  };
  /** The context panel's needs (`ctx.app.context`). */
  context: CoreApp["context"];
  /** Global search's needs (`ctx.app.search`). */
  search: CoreApp["search"];
  hasNotice(engineId: string): Promise<boolean>;
  engine(engineId: string): EngineDef;
  command(engine: EngineDef): Promise<{ command: string[]; env: Record<string, string> } | null>;
  /** The `process`'s model in Settings › Models (light by default); with `tier`, that tier's. */
  profile(engine: EngineDef, tier: Tier | undefined, process: string): Promise<ModelProfile>;
  /** Session `id`'s working folder for core mod `mod` (`id` defaults to the mod's). */
  workDir(mod: string, base: string, id?: string): string;
  writeBrief(folder: string, text: string, engine: EngineDef): Promise<unknown>;
  open(o: EngineSessionOptions): CoreSessionLike;
  uiLanguage(): Promise<string>;
  dailyInput(base: string, day: string): Promise<CoreDailyInput>;
  pickImportFiles(): Promise<string[]>;
  /** The source-tag key of mod `id` (userData/<id>/source-key). */
  tagKey(id: string, create: boolean): Promise<Buffer | null>;
  /** A data request as the person. */
  personData(request: unknown, options: unknown): Promise<unknown>;
  /** The history go-backs: each asks with main's native dialog first and answers as `hh:restore`/`hh:restoreTask` do. */
  history: CoreApp["history"];
  /** The documents mod's needs (`ctx.app.documents`). */
  documents: CoreApp["documents"];
  /** A note written as the person, with its history commit. */
  saveDecision(o: { scope: string; action?: string; title: string; decision: string }): Promise<void>;
  /** The folder's exclusive service (folder-exclusive.ts). */
  folder: CoreApp["folder"];
  /** The harness backend's needs (`ctx.app.backend`). Absent only in tests of other parts: reading it throws. */
  backend?: CoreApp["backend"];
  /** The harness's keys (`ctx.app.secrets`, core-secrets.ts). Absent only in tests of other parts: none is declared. */
  secrets?: CoreSecretParts;
  /** What a mod that runs the harness's code calls (code-parts.ts). Absent only in tests of other parts: each call throws. */
  agent?: CodeParts;
}

/** The stand-in without backend parts: the host spreads `ctx.app`, so it throws only when used. */
function unwiredBackend(): CoreApp["backend"] {
  const missing = (): never => {
    throw new Error("The app's backend parts are not wired");
  };
  return {
    get coreVersion() {
      return missing();
    },
    get launcher() {
      return missing();
    },
    base: async () => missing(),
  };
}

/** Core mod `id`'s `ctx.app`: the app's parts, by engine id; its model is its own process's (`id`). */
export function coreAppFor(p: CoreAppParts, id: string): CoreApp {
  const services = (): CoreServiceParts => {
    if (!p.services) throw new Error("The app's services are not wired");
    return p.services;
  };
  const agent = (): CodeParts => {
    if (!p.agent) throw new Error("The app's agent parts are not wired");
    return p.agent;
  };
  return {
    harness: {
      name: p.harness.name,
      ...(p.harness.tagline !== undefined ? { tagline: p.harness.tagline } : {}),
      ...(p.harness.mods?.sidekick !== undefined ? { sidekick: p.harness.mods.sidekick } : {}),
      ...(p.harness.tone !== undefined ? { tone: p.harness.tone } : {}),
      phases: (action) => p.phases(action),
      phaseBrief: (action, phase) => p.phaseBrief(action, phase),
      dataTables: () => p.dataTables(),
    },
    setup: () => p.setup(),
    task: () => p.task(),
    tasks: {
      contextRecord: (taskId) => p.tasks.contextRecord(taskId),
      addContext: (taskId, file) => p.tasks.addContext(taskId, file),
      // The host replaces it with its own hook registration (mods/host.ts), so a restart drops the listeners.
      onContextChanged: () => () => {},
    },
    context: p.context,
    search: p.search,
    sessions: {
      hasNotice: (engineId) => p.hasNotice(engineId),
      command: (engineId) => p.command(p.engine(engineId)),
      profile: (engineId, tier) => p.profile(p.engine(engineId), tier, id),
      workDir: (base, sid) => p.workDir(id, base, sid),
      writeBrief: (folder, text, engineId) => p.writeBrief(folder, text, p.engine(engineId)),
      open: (o) =>
        p.open({ engine: p.engine(o.engineId), command: o.command, ...(o.env ? { env: o.env } : {}), folder: o.folder, profile: o.profile as unknown as ModelProfile }),
    },
    uiLanguage: () => p.uiLanguage(),
    language: {
      get: async () => services().language.get(),
      save: async (tag) => services().language.save(tag),
      answerOffer: async () => services().language.answerOffer(),
    },
    // The host replaces both with its own hook registrations (mods/host.ts), as `onContextChanged`.
    strings: { provide: () => () => {} },
    onEngineChange: () => () => {},
    setupStep: () => () => {},
    // And these: the host's own, one mod's at a time (code-seams.ts).
    taskServer: () => () => {},
    prepareTask: () => () => {},
    phaseEnded: () => () => {},
    toolsInfo: () => () => {},
    toolCall: (taskId, view) => agent().toolCall(taskId, view),
    withTrailer: (trailer, fn) => agent().withTrailer(trailer, fn),
    toolData: async (request, call) => agent().toolData(request, call),
    attention: {
      raise: async (origin, item) => agent().attention.raise(origin, item),
      resolve: async (origin, key) => agent().attention.resolve(origin, key),
    },
    harnessCode: () => agent().code,
    mock: p.services?.mock ?? false,
    engineReady: async (fresh) => (await services().engineReady(fresh))?.id ?? null,
    configuredEngine: async () => services().configuredEngine(),
    engineCommand: async (engineId) => p.command(p.engine(engineId)).catch(() => null),
    pickProfile: async (policyId, input) => services().pickProfile(policyId, input),
    userData: p.services?.userData ?? "",
    mainEntry: (name) => services().mainEntry(name),
    usage: { append: async (line) => services().appendUsage(line as unknown as UsageRecord) },
    dailyInput: (base, day) => p.dailyInput(base, day),
    pickImportFiles: () => p.pickImportFiles(),
    tagKey: (create) => p.tagKey(id, create),
    history: {
      restorePoint: (sha) => p.history.restorePoint(sha),
      restoreTask: (taskId, includeShared) => p.history.restoreTask(taskId, includeShared),
      restoreFile: (sender, file, commit, service) => p.history.restoreFile(sender, file, commit, service),
    },
    documents: p.documents,
    folder: p.folder,
    secrets: coreSecrets(p.secrets),
    backend: p.backend ?? unwiredBackend(),
    person: {
      data: (request, options) => p.personData(request, options ?? {}),
      note: (o) => p.saveDecision(o),
    },
  };
}
