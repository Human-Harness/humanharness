// The core-only part of the mod API (minimal-core 1a): what a mod the app ships (`packages/mods/*`) gets beyond `MainCtx`.
// Not exported from the package's index, so hh.d.ts and the released contract never show it: a harness's or a local
// mod's ctx has no `app`, and its `push` reaches only its own ui (never an app channel).
import type { AgentInfo, Disposer, MainCtx, ModTokens, TaskRef, Tier } from "./types";

/** A model as Settings › Models resolves it: passed back to `sessions.open` as it is. */
export interface CoreModelProfile {
  readonly engine: string;
  readonly tier: string;
  readonly model?: string;
  readonly effort: string;
  readonly cap: number;
}

/** One turn's answer in a core session; never thrown: a crash, an abort or an engine error is `ok: false`. */
export interface CoreAnswer {
  ok: boolean;
  text: string;
  usage?: ModTokens & { costUsd?: number };
  limits?: unknown[];
  model?: string;
  error?: { code: string; detail?: string };
}

/** A tool-less session that lasts several turns (one at a time), in its own folder, on the engine and model the mod chose. */
export interface CoreEngineSession {
  readonly profile: CoreModelProfile;
  ask(prompt: string, signal: AbortSignal): Promise<CoreAnswer>;
  /** Waits for a running turn: abort its signal first to end it at once. */
  close(): Promise<void>;
}

export interface CorePhase {
  id: string;
  label: string;
  brief?: string;
}

/** What a daily summary reads about a local day (YYYY-MM-DD) in a base. */
export interface CoreDailyInput {
  day: string;
  notes: string[];
  tokens: { tasks: number; sidekick: number; jobs?: number };
  open: string[];
}

/** One part of what a task's first message carries, as the context panel lists it (the protocol's `ContextItem`). */
export interface CoreContextItem {
  id: string;
  kind: string;
  label: string;
  tokens: number;
  path?: string;
  scope?: string;
  count?: number;
  [extra: string]: unknown;
}

/**
 * What a core mod adds to a task's first and resume messages (`on.firstMessage`): a section placed where the person's
 * pins go (after the prepared results, before the material), and notes to leave out of both notes indexes.
 */
export interface FirstMessageSection {
  /** The section's text, cut to `budgetTokens` (about 4 characters each) when longer. */
  text: string;
  /** One item per part the text carries, for the task's context record. */
  items: readonly CoreContextItem[];
  budgetTokens: number;
  /** Note paths (relative to the base, as the notes index lists them) left out of the notes indexes. */
  excludeNotes?: readonly string[];
}

/** A task's context record: what its first message carried and what the agent read since. */
export interface CoreContextRecord {
  id: string;
  scope: string;
  start: CoreContextItem[];
  startTokens?: number;
  reads: unknown[];
}

/** The window a call came from. A mod keys what it holds for a window by `id`, and hands the sender back as it is. */
export interface CoreSender {
  readonly id: number;
}

/** The core's restore guard, handed to a mod only after the person's yes: `run` gets the history to write through. */
export type CoreRestoreGuard = (run: (history: unknown) => Promise<unknown>) => Promise<void>;

/**
 * A mod's own file go-back, as `ctx.app.history.restoreFile` runs it. The answers are the protocol's
 * `FileRestorePromptResult` and `FileRestoreAnswer`, typed loosely here.
 */
export interface CoreFileRestore {
  /** The mod's checks (shape, tracked, on the timeline, not busy): `prompt` is what the dialog says. */
  restorePrompt(file: unknown, commit: unknown): Promise<{ ok: true; prompt: unknown } | { ok: false; reason: string }>;
  /** The go-back itself, after the yes: it checks again and writes only through `guard`. */
  restore(file: unknown, commit: unknown, guard: CoreRestoreGuard): Promise<{ ok: true } | { ok: false; reason: string }>;
}

/** The set-up app's base folder. */
export interface CoreFolder {
  base: string;
  /** The folders a document may be opened under: the base and the open reference folders. Read when asked. */
  roots(): Promise<string[]>;
}

/** One round of a document's review: `open` when the open task is the one it belongs to, `new` when a task was opened. */
export interface CoreReviewRound {
  path: string;
  title: string;
  message: string;
  scope?: string;
  tier: Tier;
}

/** One of the harness's setup steps, as the manifest declares it. A kind a mod serves may carry its own keys. */
export interface CoreSetupStep {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  /** The action the step's task runs, if it runs one. */
  readonly action?: string;
  /** The collection the step's record goes to, if it writes one. */
  readonly writes?: string;
  readonly [key: string]: unknown;
}

/** What `view` reads: the step's action as the manifest declares it, if the step has one. */
export interface CoreSetupStepViewServices {
  readonly action?: { readonly label: string; readonly cost: string };
}

/** What `complete` reads of the app. */
export interface CoreSetupStepServices extends CoreSetupStepViewServices {
  /** The step's action is the open task's. */
  taskOpen(): Promise<boolean>;
  /** A valid record is in the collection the step writes. */
  written(): Promise<boolean>;
}

/** `open`: its task is still open. `incomplete`: what it must produce isn't there. `unknown`: nothing can say. */
export type CoreSetupStepAnswer = { ok: true } | { ok: false; reason: "open" | "incomplete" | "unknown" };

/** A setup step kind a core mod provides. */
export interface CoreSetupStepKind {
  /** Whether the step may be recorded as done. */
  complete(step: CoreSetupStep, services: CoreSetupStepServices): CoreSetupStepAnswer | Promise<CoreSetupStepAnswer>;
  /** What the window draws it with, beside its id, kind, label, description and `required`, which the app sets. */
  view(step: CoreSetupStep, services: CoreSetupStepViewServices): Record<string, unknown>;
}

/** What `on.afterBrief` is told of a new task. */
export interface CoreAfterBriefInfo {
  action: string;
  /** The app's language, as the brief takes it. */
  language: string;
  /** The harness's setup step that runs this action, if one does. */
  step?: CoreSetupStep;
}

/** What the shell hands the work running inside `folder.exclusive`, besides the folder. */
export interface CoreFolderTools {
  /** A base's key under `<appDir>/plugin-state`, from its real path. */
  pluginStateKey(realBase: string): string;
  /** Why `folder` can't be the app's folder (a `FolderProblem`); null when it can. */
  check(folder: string): Promise<string | null>;
  /** The files the folder's histories track, relative to it. Read only inside the work: the runtime is closed then. */
  tracked(): Promise<string[]>;
  /** With profiles: their folders' names, each with its own history. */
  subfolders?(): Promise<string[]>;
  /** Names `folder` as the app's folder in the config. */
  saveFolder(folder: string): Promise<void>;
  /** Where the history of `folder` is kept. */
  historyDir(folder: string): string;
  /** `<appDir>/plugin-state`; absent without plugins. */
  pluginStateRoot?: string;
  /** Puts `path` in the Trash. */
  trash(path: string): Promise<void>;
}

/**
 * How `folder.exclusive` ended: what the work answered and the folder it ran on, or why not (`busy`, or the code of the
 * error named `MoveFailed` thrown). `state` is the app's state afterwards; a refusal has none when it couldn't be read, or when
 * another run was already on.
 */
export type CoreExclusiveResult<R> = { ok: true; from: string; done: R; state: unknown } | { ok: false; error: string; state?: unknown };

/** What a call that names a key the harness doesn't declare is refused with. */
export const NO_SUCH_KEY = "This harness declares no such key";

export type CoreSecretAnswer = { ok: true } | { ok: false; message: string };

/**
 * The harness's own keys (tools spec §9), in the app's one encrypted store: only the ids its manifest declares, and
 * with none declared no store is built. A value goes to a mod's main process, never to the window or a log.
 */
export interface CoreSecrets {
  /** The key is stored. Rejects for an undeclared id. */
  has(id: string): Promise<boolean>;
  set(id: string, value: string): Promise<CoreSecretAnswer>;
  delete(id: string): Promise<CoreSecretAnswer>;
  /** The stored values of `ids` (one that isn't stored is left out). Rejects when any is undeclared. */
  values(ids: readonly string[]): Promise<Record<string, string>>;
  /**
   * Where Test connection's outcomes are kept, never a value: `connections.json` in the app's own folder for this
   * harness, beside the key store. Throws when the app has no such folder.
   */
  testsFile(): string;
}

/** A separate MCP server task and job sessions get, as the runtime takes it (`RuntimeOptions.tools`). */
export interface CoreTaskServer {
  /** The server's catalogue file. */
  catalogue: string;
  /** One request of the server's; `slot` names the asking session. */
  request(request: unknown, slot: { key: string }): Promise<unknown>;
  /** The server's built entry. */
  entry?: string;
}

/** A tool call as the chat shows it (the runtime's `ToolCallView`, typed loosely here). */
export type CoreToolCallView = object;

/** What `prepareTask` answers: what a new task's first message carries ahead of its first turn. */
export interface CorePreparedTask {
  /** The first message's part ("" for none). */
  text: string;
  /** Its start items in the task's context record. */
  items: CoreContextItem[];
  /** The calls made, as the chat shows them on the first turn. */
  views: CoreToolCallView[];
  /** The task does not start; the window shows this, so it must be safe to show. */
  failed?: string;
}

/** What the app shows when `prepareTask` threw: never the thrown text, which may hold anything. */
export const PREPARE_FAILED = "the pre-steps could not run";

/** A job run's slot key (`job:<run>`): what is asked on it is the run's, never the open task's. */
export const isJobSlot = (key: string): boolean => key.startsWith("job:");

/** What a call says when a key it needs isn't stored (tools spec §9, §10). */
export const missingSecretMessage = (label: string): string => `${label} is not set — Settings › Connections`;

/** What pre-steps and earlier recipe steps answered, by step name: what a `when` and a step's args read. */
export type StepValues = Map<string, { ok: true; value: unknown } | { ok: false; tool: string }>;

/**
 * What a job run's slot may reach (its `permissions` narrowed from the harness's, jobs J2): a tool it calls never
 * fetches with `web: false` or runs a command with `exec: false`, whatever the job runs. A task's or the UI's call has
 * none (the harness's permissions, which `uses` already sits inside).
 */
export interface JobLimits {
  job: string;
  web: boolean;
  exec: boolean;
}

/** The loaded harness, for a mod that runs its code: the manifest's keys as the loader fills them, typed loosely. */
export interface CoreLoadedHarness {
  readonly id: string;
  /** The harness's folder. */
  readonly root: string;
  readonly permissions: unknown;
  readonly actions: Readonly<Record<string, unknown>>;
  readonly jobs?: Readonly<Record<string, unknown>>;
  readonly tools?: Readonly<Record<string, string>>;
  readonly secrets?: readonly unknown[];
  readonly backend?: unknown;
}

/** The task a slot runs now, with its history trailer. */
export interface CoreSlotTask {
  id: string;
  scope: string;
  trailer?: unknown;
}

/**
 * What a mod that runs the harness's own code needs of the app, beside `secrets`, `toolData`, `toolCall`, `attention`,
 * `usage` and `mainEntry`. Typed loosely (the mod casts), so `mod-sdk` takes no dependency on the shell.
 */
export interface CoreHarnessCode {
  readonly harness: CoreLoadedHarness;
  /** The set-up app's base folder; null without one. */
  base(): Promise<string | null>;
  /** The reference folders the agent reads now. */
  references(): Promise<{ id: string; path: string }[]>;
  /** The harness has scopes. */
  scoped(): boolean;
  /** The open scope; null without one, and always without scopes. */
  openScope(): Promise<string | null>;
  /** The task slot `slot` runs now (in board mode, the lane's; otherwise the open task); null without one. */
  slotTask(slot: string): Promise<CoreSlotTask | null>;
  /** The job run whose slot is `slot`; null without one. */
  jobRun(slot: string): { id: string; job?: string; scope: string; trailer?: unknown } | null;
  /** The set-up engine's id as the config says it ("" without one), for a usage row. */
  engine(): Promise<string>;
  /** Mock mode replaying recordings: their folder; null when the real transport applies. */
  readonly mockDir: string | null;
  /** Where the shell's own files for a sandbox window are. */
  readonly shellResources: string;
  /** A development build: a sandbox window may open its dev tools. */
  readonly devTools: boolean;
  /**
   * What a sandbox window is built with: Electron's `BrowserWindow`, `session` and `ipcMain`. Handed over, since a mod
   * declares Electron for its types only (as a production dependency it would be packed into the app).
   */
  readonly electron: unknown;
  /**
   * Settles once the app's own window is open (at once, later on). A hidden window opened before it would be the app's
   * first one: what a mod's main opens by itself waits for this.
   */
  windowOpen(): Promise<void>;
  /** Commands: found on the login shell's PATH, run by the app's own `runFile`, with PATH, HOME and LANG. */
  readonly exec: {
    resolve(command: string): Promise<string | null>;
    /** The shell's `runFile`. */
    run: unknown;
    env(): Promise<{ PATH: string; HOME: string; LANG: string }>;
  };
  readonly fetch: typeof fetch;
  /** A public address: never this computer or its network. */
  isPublicHost(hostname: string): Promise<boolean>;
  /**
   * The shell's own code the mod's runs on, until it moves too: the broker and its checks, the sandbox protocol's and
   * fixtures' helpers, the token estimate, one-line text and the tools' usage rows.
   */
  readonly shell: Readonly<Record<"Broker" | "brokerChecks" | "pluginProtocol" | "readFixtureFiles" | "approxTokens" | "plainLine" | "preRecord" | "expectsMissRecord", unknown>>;
}

/** The app's Attention inbox, for an item a mod raises about itself. */
export interface CoreAttention {
  /** `shown`: visible after the call; `notify`: new or newly unread. Neither without an inbox (a plain app). */
  raise(
    origin: { kind: "plugin" | "task" | "job" | "tool"; id: string },
    item: { key: string; severity: "info" | "warn" | "action"; title: string; body?: string },
  ): Promise<{ shown: boolean; notify: boolean }>;
  /** The condition is over: the item goes. */
  resolve(origin: { kind: "plugin" | "task" | "job" | "tool"; id: string }, key: string): Promise<void>;
}

/** A tool call's data context: its scope (null: none), the tool, and the calling task's history trailer. */
export interface CoreToolDataCall {
  scope: string | null;
  tool: string;
  /** Absent: `withTrailer`'s, else none (the commit names the tool alone). */
  trailer?: unknown;
}

/** What a backend's `init` is built from, in the base the app is in now. */
export interface CoreBackendBase {
  base: string;
  language: string;
  /** With profiles, the active profile's id. */
  profile?: string;
  /** The base's scope entries (`@humanharness/workspace`'s `ScopeEntry`; the mod casts them); [] without scopes. */
  scopes: unknown[];
  /** Scope `id`'s entries as a turn would use their links now; absent without linked folders. */
  links?: (id: string) => Promise<unknown[]>;
}

/** What the mod that runs the harness's backend needs of the app, beside `harnessCode`, `userData` and `folder`. */
export interface CoreBackend {
  readonly coreVersion: string;
  /** How the backend's file is run (`@humanharness/blocks`'s `Launcher`): the app's own binary as Node. */
  readonly launcher: { command: string; args: string[]; env: Record<string, string> };
  /** Read once the pending scope writes have ended; null before setup. */
  base(): Promise<CoreBackendBase | null>;
}

/** The app's own services a core mod needs (Sidekick's main, moved out of the core). */
export interface CoreApp {
  readonly harness: {
    readonly name: string;
    readonly tagline?: string;
    /** The harness's raw `sidekick` key, as Sidekick's config; undefined when it declares none. */
    readonly sidekick?: unknown;
    /** The harness's `tone`, which a translation keeps. */
    readonly tone?: string;
    /** The phases of `action`, in order ([] without). */
    phases(action: string | undefined): readonly CorePhase[];
    /** The text of a phase's brief; null when it has none or can't be read. */
    phaseBrief(action: string, phase: string): Promise<string | null>;
    /** The data tables the task agent sees. */
    dataTables(): string[];
  };
  /** The set-up app's engine and base; null when it isn't set up. */
  setup(): Promise<{ engineId: string; base: string } | null>;
  /** The open task with its open phase, when it has one. */
  task(): Promise<TaskRef | null>;
  /** The tasks' context record and the "Add now" turn: the core keeps the one writer of `tasks.json`. */
  readonly tasks: {
    /** Task `taskId`'s record when it is open; null otherwise. */
    contextRecord(taskId: string): Promise<CoreContextRecord | null>;
    /** The "Add now" turn: `accepted` answers when the turn is accepted or refused; `done` when it ended. */
    addContext(taskId: string, path: string): { accepted: Promise<unknown>; done: Promise<void> };
    /** `fn(taskId)` runs when that task's record changed (its start, reads or compaction), while the mod is on. */
    onContextChanged(fn: (taskId: string) => void | Promise<void>): Disposer;
  };
  /**
   * What the context panel's mod needs of the app beyond the task's record: the folder's scopes, the pinned-text
   * budget, note titles, the history, the file dialog and whether the app lets writes run now.
   */
  readonly context: {
    /** Whether the harness has scopes. */
    scoped(): boolean;
    /** A registered, open scope (or `main` without scopes). */
    scopeExists(id: string): Promise<boolean>;
    /** Tokens of pinned text a new task gets whole: the person's, else the manifest's `context.pinnedTokens`, else the core's. */
    budget(): Promise<number>;
    /** Note path → title, for the notes of `scope` that are there. */
    noteTitles(scope: string): Promise<Map<string, string>>;
    /** The folder's local history; null when it has none. A commit takes the trailer of `trailer()`. */
    history(): Promise<{ save(message: string, trailer?: unknown): Promise<unknown> } | null>;
    /** The open task's history trailer, to tag a commit with. */
    trailer(): Promise<unknown>;
    /** Why writes can't run now (a restore, a move, an engine change, the app closing), or null. */
    blocked(): string | null;
    /** The system dialog at `base`: the absolute file picked, or null. */
    pickFile(base: string): Promise<string | null>;
  };
  /**
   * What global search's mod needs of the app: the places the index reads and the records it indexes. Typed loosely
   * (the mod casts to `@humanharness/search`'s types), so `mod-sdk` takes no dependency on the index library.
   */
  readonly search: {
    /** The app's private data folder; the index's cache lives under it. */
    userData(): string;
    /** The open task's scope; null when none. */
    openScope(): Promise<string | null>;
    /** Scope id → title. */
    scopeTitles(): Promise<Map<string, string>>;
    /** The harness's reference folders (absolute paths never leave main). */
    references(): Promise<{ id: string; label: string; path: string }[]>;
    /** What search finds among the tasks, read now: the actions, the open task and past tasks (the mod makes documents of them). */
    tasks(): Promise<{
      actions: { id: string; label: string; description?: string; tier?: string; status?: string; scope: string }[];
      open: { id: string; title: string; scope: string } | null;
      past: { id: string; title: string; scope: string; at: number }[];
    }>;
    /** The engine's generated instructions file, never indexed. */
    extraDenied(): Promise<string[]>;
    /** "Show in Finder" for `file`, checked inside `roots`. */
    reveal(file: string, roots: string[]): Promise<boolean>;
    /** The harness's data collections (raw), keyed by name. */
    collections(): Record<string, unknown>;
    /** The base's scopes that are not archived. */
    scopes(base: string): Promise<string[]>;
    /** The base's one data store (`readAll`, `changedAt`). */
    store(base: string): unknown;
    /** The plugins controller's search side; null without one. */
    plugins(): unknown;
  };
  readonly sessions: {
    /** Whether the person accepted the engine's notice. */
    hasNotice(engineId: string): Promise<boolean>;
    /** The engine's CLI; null when it can't be found. */
    command(engineId: string): Promise<{ command: string[]; env: Record<string, string> } | null>;
    /** The mod's own model (its process in Settings › Models, light by default); with `tier`, that tier's model. */
    profile(engineId: string, tier?: Tier): Promise<CoreModelProfile>;
    /** A session's working folder for `base`, outside it (the base's CLAUDE.md/AGENTS.md never load there). */
    workDir(base: string, id?: string): string;
    /** Writes the session's brief (AGENTS.md and the engine's own file) when it changed. */
    writeBrief(folder: string, text: string, engineId: string): Promise<unknown>;
    open(o: { engineId: string; command: string[]; env?: Record<string, string>; folder: string; profile: CoreModelProfile }): CoreEngineSession;
  };
  /** The app's UI language, by name. */
  uiLanguage(): Promise<string>;
  /** The app's language as config.json keeps it. */
  readonly language: {
    /** `language` is absent until one is saved; `offered`: the offer to translate was answered. */
    get(): Promise<{ language?: string; offered: boolean }>;
    /** Saves `config.language`. */
    save(tag: string): Promise<void>;
    /** Saves `config.languageOffered`. */
    answerOffer(): Promise<void>;
  };
  readonly strings: {
    /**
     * The core's own words in `language`, for what main shows itself (the go-back dialog): `fn` answers them as a
     * translation keeps them, flat and namespaced ("core:goBack.yes"). Without a provider, or when it throws, the core
     * uses what it has, else English.
     */
    provide(fn: (language: string) => Promise<Record<string, string>>): Disposer;
  };
  /** `fn` runs when the engine changes or its set-up is reset, before either is done, while the mod is on. */
  onEngineChange(fn: () => void | Promise<void>): Disposer;
  /**
   * Serves the harness's setup steps of `kind` while the mod is on: when one is done, and what the window draws it
   * with. One mod per kind: another's registration throws. A throw is a strike and completes nothing.
   */
  setupStep(kind: string, provider: CoreSetupStepKind): Disposer;
  /** Test mock mode: no real engine runs. */
  readonly mock: boolean;
  /** The set-up engine's id when a run could use it now (its notice accepted), else null; `fresh` checks it again. */
  engineReady(fresh?: boolean): Promise<string | null>;
  /** The set-up engine's id, whether or not it could run now; null when the app isn't set up. A profile isn't needed. */
  configuredEngine(): Promise<string | null>;
  /** The engine's CLI as the app starts it; null when it can't be found. */
  engineCommand(engineId: string): Promise<{ command: string[]; env?: Record<string, string> } | null>;
  /**
   * The model `policyId` picks for `input`, with the person's saved models. `policyId` undefined: the saved choice of
   * policy. `manifestTier` is the tier of `action` when Settings › Models says nothing; `tier` asks for that tier.
   */
  pickProfile(policyId: string | undefined, input: { engine: string; action?: string; manifestTier?: Tier; tier?: Tier }): Promise<CoreModelProfile>;
  /** The app's private data folder, outside every base. */
  readonly userData: string;
  /** A built entry beside the app's main one. */
  mainEntry(name: "translate-server" | "tools-server"): string;
  readonly usage: {
    /** Adds `line` to the current base's usage log; with no base (not set up, no active profile) nothing is written. */
    append(line: { at: string; engine: string; phase: string; ok: boolean; readonly [key: string]: unknown }): Promise<void>;
  };
  dailyInput(base: string, day: string): Promise<CoreDailyInput>;
  /** The system's file picker (text files): paths only, [] when cancelled; nothing is read. */
  pickImportFiles(): Promise<string[]>;
  /** The key that tags a files source (32 random bytes in userData, never in a base); made only when `create`. */
  tagKey(create: boolean): Promise<Uint8Array | null>;
  /**
   * The only way to go back in the history (core mods only; no `mod.json` grant). Each call asks with main's native
   * dialog first, and answers as the window's go-backs do: `{ ok: true }`, `{ ok: false, reason: "cancelled" }` or, by
   * paths, `{ refused }`; a blocked or invalid call rejects.
   */
  readonly history: {
    restorePoint(sha: string): Promise<unknown>;
    restoreTask(id: string, includeShared?: boolean): Promise<unknown>;
    /**
     * One file back to `commit`, asked on `sender`'s window. The core runs `service`'s checks, asks (one go-back
     * dialog at a time, these three together), and only after a yes calls `service.restore` with the restore guard,
     * which ends with that call. Answers the protocol's `FileRestoreAnswer`; every failure is data.
     */
    restoreFile(sender: CoreSender, file: unknown, commit: unknown, service: CoreFileRestore): Promise<unknown>;
  };
  /**
   * Gives task and job sessions (no other) a separate MCP server, while the mod is on. Asked each time a runtime is
   * built; undefined adds none. One mod's at a time: another's registration throws.
   */
  taskServer(provider: () => Promise<CoreTaskServer | undefined>): Disposer;
  /**
   * Runs before a new task's session opens, with no time limit and no strikes. A throw, or `failed`, refuses the start
   * with that message (a throw's is `PREPARE_FAILED`). One mod's at a time.
   */
  prepareTask(fn: (info: { action: string; scope: string; task: string; phase?: string }) => Promise<CorePreparedTask>): Disposer;
  /**
   * A task left a part (a move, or its close). It may run after the task ended; no strikes, and a throw is only logged.
   * One mod's at a time.
   */
  phaseEnded(fn: (info: { task: string; action: string; scope: string; phase: string }) => Promise<void>): Disposer;
  /** A call made during task `taskId`: in its chat, and saved on its reply when a turn is on. */
  toolCall(taskId: string, view: CoreToolCallView): void;
  /** Runs `fn` with `trailer` as the history trailer of the `toolData` calls it makes. */
  withTrailer<T>(trailer: unknown, fn: () => Promise<T>): Promise<T>;
  /** A data request as a tool makes it: the tool's checks, turns-blocked refusals and `Tool:` history commits. */
  toolData(request: unknown, call: CoreToolDataCall): Promise<unknown>;
  /**
   * What the window's state says of the harness's tools now (`AppState.tools`), in place of what the app derives from the
   * manifest, while the mod is on. Asked each time the state is read; one mod's at a time.
   */
  toolsInfo(provider: () => { ids: string[]; off?: string }): Disposer;
  readonly attention: CoreAttention;
  /** The rest of what a mod that runs the harness's own code needs. */
  harnessCode(): CoreHarnessCode;
  /** The harness backend's needs (`ctx.app.backend`). */
  readonly backend: CoreBackend;
  /** The harness's own keys. Core mods only: another mod has no `ctx.app`, so no key store. */
  readonly secrets: CoreSecrets;
  /** What the documents mod needs of the app: the folder, its history, the tasks' review rounds. */
  readonly documents: {
    /** The harness lets the agent edit the folder: only then does a document have a review. */
    canEdit(): boolean;
    /** The harness's document kinds, as `CoreAgentInfo.documentKinds`. */
    kinds(): Readonly<Record<string, unknown>>;
    /** Null when the app isn't set up. */
    folder(): Promise<CoreFolder | null>;
    /** The folder's local history (`@humanharness/workspace`'s `History`; the mod casts it); null when it has none. */
    history(): Promise<unknown>;
    /** The open task's history trailer, to tag a commit with. */
    trailer(): Promise<unknown>;
    /** The task whose turn or review is open, with its scope; null when none. */
    openTask(): Promise<{ id: string; scope: string } | null>;
    /** A task operation or a turn is under way. */
    busy(): boolean;
    /** Runs `read` once the running task operation has ended. */
    whenSettled<T>(read: () => Promise<T>): Promise<T>;
    /** Why writes can't run now (a restore, a move, an engine change, the app closing), or null. */
    blocked(): string | null;
    /** A review round as the app sends it; rejects when it can't start. */
    reviewRound(round: CoreReviewRound): Promise<"open" | "new">;
    /** Closes the review of the document at `path` as approved. */
    documentApproved(approval: { path: string; task: string | null; reason?: string }): Promise<void>;
    /** An action's label as a file's timeline names it; null is a question. */
    actionLabel(id: string | null): string;
    /** The built diff worker's entry file. */
    diffWorker(): string;
  };
  /** Writes as the person: their checks, turns-blocked refusals and history commits, as the window's own. */
  readonly person: {
    /** A data request, as the window's (`options.scope`, else the chat's scope). */
    data(request: unknown, options?: { scope?: string }): Promise<unknown>;
    /** A note in `scope`, never over another one, with its history commit. */
    note(o: { scope: string; action?: string; title: string; decision: string }): Promise<void>;
  };
  /** The person's folder, for a mod that changes where it is. */
  readonly folder: {
    /** The app started quitting: nothing on the folder starts. */
    quitting(): boolean;
    /**
     * Runs `work` on the app's folder with nothing else working in it, and answers `busy` while another one, a turn or
     * a restore runs, or the app quits. `precheck` refuses before the open task's checkpoint turn. The app then holds
     * turns, restores and history writes and closes the runtime, plugins and backend; `work` answers where the folder
     * went (`to`) once the config names it. Moved or not, the app opens again on whichever folder is its own; after a
     * success it drops what was keyed by the old bases (`on.baseGone`). Quit waits for it.
     */
    exclusive<R extends { to: string }>(
      work: (from: string, tools: CoreFolderTools) => Promise<R>,
      options?: { precheck?(from: string, tools: CoreFolderTools): Promise<unknown> },
    ): Promise<CoreExclusiveResult<R>>;
  };
}

/** What a core mod's `instructions()` and `agentTools()` get. Harness and local mods get `AgentInfo` alone. */
export interface CoreAgentInfo extends AgentInfo {
  /** The folder the runtime asking works in. */
  folder: string;
  /** The harness's document kinds (the protocol's `DocumentKind` by id); `{}` without. */
  documentKinds: Readonly<Record<string, unknown>>;
}

/** A core mod's ctx: `MainCtx`, with a push to the window on an existing app channel (`hh:…`) and the app's services. */
export type CoreMainCtx<C = undefined> = MainCtx<C> & {
  /**
   * With an app channel's name (`hh:…`): sends `value` to the window on that app push channel, and throws for any the
   * app doesn't push (or `hh:modPush`). Any other name is the mod's own, as `MainCtx.push`.
   */
  push(channel: `hh:${string}`, value: unknown): void;
  readonly app: CoreApp;
  /**
   * Answers the window's calls on app channel `channel` (`hh:…`, one the app lists for core mods; one mod's at a time),
   * while the mod is on. The handler gets the call's arguments; a throw reaches the window as is. With the mod off
   * the app answers the call itself, with a refusal.
   */
  handle(channel: `hh:${string}`, fn: (...args: unknown[]) => unknown): Disposer;
  /** `handle`, for a call whose answer depends on who asked: the handler gets the asking window, then the arguments. */
  handleFrom(channel: `hh:${string}`, fn: (sender: CoreSender, ...args: unknown[]) => unknown): Disposer;
  /** `MainCtx.on`, with the hooks only a core mod has. */
  readonly on: MainCtx<C>["on"] & {
    /**
     * Called when a task's first message (and a resumed task's) is built, in the pins' slot. A section is added within
     * its budget; null or a throw adds nothing (a throw counts a strike).
     */
    firstMessage(fn: (task: TaskRef) => FirstMessageSection | null | Promise<FirstMessageSection | null>): Disposer;
    /**
     * A section right after a new task's brief (never a resumed task's), with no budget and no context item. Null or
     * empty adds nothing; a throw too, and counts a strike. It needs no `ctx.app`.
     */
    afterBrief(fn: (info: CoreAfterBriefInfo) => string | null | Promise<string | null>): Disposer;
    /**
     * The base's data changed: a write to one of the harness's collections (`collection` is its name), or a plugin's
     * data or on/off state (`collection` null). A burst of writes is a burst of calls; the mod debounces.
     */
    dataChanged(fn: (change: { collection: string | null }) => void | Promise<void>): Disposer;
    /**
     * A history restore changed tracked files. `paths` are the base-relative files it touched; null when it
     * reconciled the whole folder.
     */
    restored(fn: (paths: readonly string[] | null) => void | Promise<void>): Disposer;
    /** A base is gone for good (a folder move left the old one, a profile was forgotten): drop what is keyed by it. */
    baseGone(fn: (base: string) => void | Promise<void>): Disposer;
    /** The history saved a commit: the base-relative files it touched, or null when it doesn't say which. */
    historyCommit(fn: (paths: readonly string[] | null) => void | Promise<void>): Disposer;
    /** Window `senderId` closed or reloaded: drop what was held for it. */
    windowClosed(fn: (senderId: number) => void | Promise<void>): Disposer;
    /** The base folder was moved, changed or switched with the profile: what was checked against it no longer holds. */
    folderChanged(fn: () => void | Promise<void>): Disposer;
    /**
     * The next four are what a process of the mod's own follows (it runs in the base). None has a time limit or counts a
     * strike, and what one throws is only said to have thrown.
     *
     * `appReady`: the app may be set up now, so start if not started yet. Said after the app's start, after a saved
     * setting that keeps the folder, and at once to a mod loaded after the start. It may come more than once.
     */
    appReady(fn: () => void | Promise<void>): Disposer;
    /** The base is about to be left (a folder move, a profile switch): stop what works in it. Awaited before it goes on. */
    baseLeave(fn: () => void | Promise<void>): Disposer;
    /**
     * Start again in whichever base is the app's now: after a folder move (moved or not), a profile switch or a new
     * folder in Settings. Check `app.folder.quitting()`: it is said while the app closes too.
     */
    baseRebase(fn: () => void | Promise<void>): Disposer;
    /** The scopes or their links changed. */
    scopesChanged(fn: () => void | Promise<void>): Disposer;
    /** The mod goes (turned off, or the app quits): release what no other moment does. Run at once, never awaited. */
    dispose?(fn: () => void): Disposer;
  };
  /**
   * Runs `fn` when the base or its data changed under the mod without a task opening or closing: a profile switch or
   * an undo. The mod reads its settings and the base again and sends its state.
   */
  onRefresh?(fn: () => void | Promise<void>): Disposer;
};
