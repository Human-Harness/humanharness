import type {
  EngineApproveResult,
  EngineConfigClient,
  EngineConfigView,
  BackendClient,
  BackendState,
  AppConfig,
  AppState,
  AttentionTarget,
  AttentionView,
  ChatEntry,
  ChoiceOption,
  ConnectionLastTest,
  ConnectionResult,
  ToolCallResult,
  ToolCallView,
  ToolsInfo,
  ConnectionsView,
  ContextApi,
  ContextPick,
  ContextResult,
  DataChangeView,
  DataDiffView,
  DataKey,
  DataQuery,
  DataRecord,
  DocumentRead,
  LinkRefusalView,
  LinkedHistoryView,
  LinkedView,
  EngineError,
  FileDiffResult,
  FileRestoreAnswer,
  FileRestorePrompt,
  FocusState,
  EngineStatus,
  Event,
  FolderPick,
  GeneratedStrings,
  HarnessClient,
  HistoryItem,
  HistoryTaskView,
  LanguageChoose,
  LanguageStart,
  LanguageState,
  MaterialAddResult,
  MaterialChoice,
  MaterialResult,
  MaterialView,
  ModeChoice,
  ModeResult,
  ModeSwitch,
  ModReview,
  ModsView,
  MoveResult,
  PanelAnswer,
  PanelCall,
  PhaseResult,
  PluginDataChange,
  PluginDetail,
  PluginPick,
  PluginResult,
  PluginSurfaceView,
  PluginsView,
  PluginTestResult,
  PluginWorkHours,
  ProfileResult,
  ProfilesState,
  ProfileView,
  RespondResult,
  Review,
  ReviewResult,
  ReviewSendResult,
  ReviewSummary,
  RunningSetup,
  ScopeView,
  ScopesView,
  SendOptions,
  SettingsResult,
  SettingsState,
  SetupOutput,
  SetupResult,
  SetupStep,
  SetupStepResult,
  SetupStepsState,
  SearchAnswer,
  SearchClient,
  SearchFilters,
  SearchHitView,
  SearchStatus,
  TaskContext,
  TaskTurnNotice,
  TasksClient,
  TasksState,
  JobsClient,
  JobSummary,
  TaskView,
  TestResult,
  TextSize,
  UndoRefusal,
  TimelineEntry,
  UsageSummary,
} from "../src/client";
import type { LanguageApi } from "../../mods/language/src/api";
import type { MoveApi } from "../../mods/move-folder/src/api";
// prettier-ignore
import type { SidekickApproveCheck, SidekickDraftDef, SidekickImportInput, SidekickImportResult, SidekickInScope, SidekickInfo, SidekickOriginal, SidekickPlaceAnswer, SidekickPreset, SidekickLearned, SidekickOutcome, SidekickReview, SidekickSetResult, SidekickSettingsPatch, SidekickState, SidekickView } from "../../mods/sidekick/src/types";
import { type Mock, vi } from "vitest";
import { hearsDataChange } from "../src/client";
import { anchorForSelection, answerQuestion, nextCommentId, summarizeReview } from "@humanharness/harness-sdk/review";

/** A stand-in blob id (40 hex characters) that changes with the text, like a real one. */
export function fakeBlob(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0").repeat(5);
}

/** The token FakeClient's sidekick.pickFiles answers. */
export const FAKE_PICK_TOKEN = "0".repeat(32);

/** `client.tasks` with spies on the person's actions, and `set` to change what `list` answers and tell `onChange`. */
export interface FakeTasks extends TasksClient {
  focus: Mock<TasksClient["focus"]>;
  cancelQueued: Mock<TasksClient["cancelQueued"]>;
  resumeQueues: Mock<TasksClient["resumeQueues"]>;
  set(state: TasksState): void;
}

/** `client.jobs` with a spy on "Run now", and `set` to change what `list` answers and tell `onChange`. */
export interface FakeJobs extends JobsClient {
  run: Mock<JobsClient["run"]>;
  set(jobs: JobSummary[]): void;
}

/** `client.engineConfig` with spies on approvals and revokes. */
export interface FakeEngineConfig extends EngineConfigClient {
  approve: Mock<EngineConfigClient["approve"]>;
  revoke: Mock<EngineConfigClient["revoke"]>;
}

/** `client.backend` with a spy on calls and restarts. */
export interface FakeBackend extends BackendClient {
  call: Mock<BackendClient["call"]>;
  restart: Mock<BackendClient["restart"]>;
}

/** The client built last: the test stand-in for the mod ipc a core mod's ui reaches its main by (see `context-panel-mod.tsx`). */
let newest: FakeClient | null = null;
export const newestFakeClient = (): FakeClient | null => newest;

export class FakeClient implements HarnessClient {
  state: AppState;
  sent: string[] = [];
  sentOptions: SendOptions[] = [];
  restored: string[] = [];
  /** What historyTasks answers: one task, newest first. */
  historyGroups: HistoryTaskView[] = [
    {
      taskId: "t1",
      actionId: null,
      start: "s0",
      end: "abc",
      date: "2026-10-10T12:00:00.000Z",
      changes: [{ path: "notes.md", kind: "modified" }],
      entries: [{ sha: "abc", message: "Turn: hi", date: "2026-10-10T12:00:00.000Z" }],
    },
  ];
  /** Tasks undone. */
  restoredTasks: string[] = [];
  cancelled = 0;
  chat: ChatEntry[] = [];
  switchedFrom: string | undefined;
  sendError: Error | null = null;
  saveError: Error | null = null;
  restoreError: Error | null = null;
  /** What historyTasks throws, if anything. */
  historyError: Error | null = null;
  /** Board mode: restoreTask answers with this refusal instead of going back. */
  restoreTaskRefusal: UndoRefusal | null = null;
  /** While set, restore and restoreTask wait for it. */
  restoreGate: Promise<void> | null = null;
  pickResult: FolderPick | null = { folder: "/Users/me/Elsewhere", problem: null };
  stateError: Error | null = null;
  getStateCalls = 0;
  loadChatGate: Promise<void> | null = null;
  /** Engine status returned by engineStatus (any engine id); setup steps update it. */
  status: EngineStatus = {
    engineId: "claude",
    installed: true,
    version: "2.1.296",
    minVersion: "2.1.296",
    outdated: false,
    loggedIn: true,
    noticeAccepted: true,
    verified: true,
  };
  /** Per-engine statuses that win over `status`. */
  statusFor: Record<string, EngineStatus> = {};
  /** Per-engine: engineStatus waits for it. */
  statusGates: Record<string, Promise<void>> = {};
  /** When set, engineStatus rejects with it. */
  statusError: Error | null = null;
  accepted: string[] = [];
  /** When set, acceptNotice rejects (e.g. ~/.humanharness/engines.json can't be written). */
  acceptError: Error | null = null;
  /** When set, testEngine rejects (e.g. the IPC failed). */
  testError: Error | null = null;
  /** The test passes but ~/.humanharness/engines.json can't record it. */
  testUnrecorded = false;
  /** The setup step running now (getSetup). */
  running: RunningSetup | null = null;
  sharedRevealed = 0;
  sharedReset = 0;
  /** Engines whose install command was copied. */
  copied: string[] = [];
  /** Commands copied for Terminal steps, as "engine:step". */
  setupCopied: string[] = [];
  /** When set, copyInstallCommand rejects with it. */
  copyError: Error | null = null;
  terminalOpened = 0;
  /** When set, resetSharedConfig waits for it. */
  resetGate: Promise<void> | null = null;
  /** When set, resetSharedConfig rejects with it. */
  resetError: Error | null = null;
  /** When set, getSetup waits for it. */
  getSetupGate: Promise<void> | null = null;
  setupRuns: { engineId: string; step: SetupStep }[] = [];
  setupResult: SetupResult = { ok: true };
  /** When set, runSetup waits for it (a login in progress). */
  setupGate: Promise<void> | null = null;
  setupInputs: string[] = [];
  setupCancelled = 0;
  tested: string[] = [];
  testResult: TestResult & { error?: EngineError } = { ok: true };
  usage: UsageSummary = { limits: null, estimates: {}, tokens: {} };
  revealed = 0;
  /** Places the move-folder mod's main was asked to move to. */
  moved: string[] = [];
  /** What a move answers; default: success with the current state. */
  moveResult: MoveResult | null = null;
  /** The move-folder mod's main; `./move-folder-mod` answers the mod's call with it. */
  folderMove: MoveApi = {
    move: async (to) => {
      this.moved.push(to);
      return this.moveResult ?? { ok: true, state: this.state };
    },
  };
  private taskView: TaskView = { current: null, actions: {}, notes: [] };
  /** What `tasks.list` answers (parallel spec §9.1); `tasks.set` changes it. */
  tasksState: TasksState = { tasks: [], caps: { tasks: 1, jobs: 1 } };
  private tasksStateListeners = new Set<(s: TasksState) => void>();
  /** Like main: without `state.parallel` every task call is refused (D0), so a UI that forgets its gate fails its test. */
  private needParallel() {
    if (!this.state.parallel) throw new Error("No parallel tasks");
  }
  private readonly tasksApi: FakeTasks = {
    list: async () => {
      this.needParallel();
      return this.tasksState;
    },
    onChange: (listener) => {
      this.tasksStateListeners.add(listener);
      return () => void this.tasksStateListeners.delete(listener);
    },
    focus: vi.fn(async (_id: string | null) => this.needParallel()),
    cancelQueued: vi.fn(async (_id: string): Promise<string | null> => {
      this.needParallel();
      return null;
    }),
    resumeQueues: vi.fn(async () => this.needParallel()),
    set: (state) => {
      this.tasksState = state;
      for (const l of this.tasksStateListeners) l(state);
    },
  };
  /**
   * The task view tests set and read (`getTasks`, `emitTasks`), which is also `client.tasks` (parallel spec §9.1): its
   * methods sit on the prototype, so spreading it copies only the view.
   */
  /** What `jobs.list` answers (parallel spec §9.1); `jobs.set` changes it. */
  jobsList: JobSummary[] = [];
  private jobsListeners = new Set<(jobs: JobSummary[]) => void>();
  /** Like main: without `state.jobs` every jobs call is refused (D0). */
  private needJobs() {
    if (!this.state.jobs) throw new Error("No jobs");
  }
  readonly jobs: FakeJobs = {
    list: async () => {
      this.needJobs();
      return this.jobsList;
    },
    run: vi.fn(async (_id: string, _scope?: string) => {
      this.needJobs();
      return true;
    }),
    onChange: (listener) => {
      this.jobsListeners.add(listener);
      return () => void this.jobsListeners.delete(listener);
    },
    set: (jobs) => {
      this.jobsList = jobs;
      for (const l of this.jobsListeners) l(jobs);
    },
  };
  /** The backend's state (hatches spec §4); `backendStateSet` changes it and tells `onState`. */
  backendState: BackendState = "running";
  /** What `backend.call` answers, by method; a method without one answers null. */
  backendAnswers: Record<string, unknown> = {};
  private backendListeners = new Set<(m: { event: string; data: unknown }) => void>();
  private backendStateListeners = new Set<(s: BackendState) => void>();
  /** Like main and the preload: without `state.hatches.backend` every backend call rejects (D0). */
  private needBackend() {
    if (!this.state.hatches?.backend) throw new Error("This harness has no backend");
  }
  readonly backend: FakeBackend = {
    call: vi.fn(async (method: string, _params?: unknown) => {
      this.needBackend();
      if (this.backendState !== "running") throw new Error("The backend isn't running");
      return (Object.hasOwn(this.backendAnswers, method) ? this.backendAnswers[method] : undefined) ?? null;
    }),
    on: (event, listener) => {
      const l = (m: { event: string; data: unknown }) => {
        if (m.event === event) listener(m.data);
      };
      this.backendListeners.add(l);
      return () => void this.backendListeners.delete(l);
    },
    state: async () => {
      this.needBackend();
      return this.backendState;
    },
    onState: (listener) => {
      this.backendStateListeners.add(listener);
      return () => void this.backendStateListeners.delete(listener);
    },
    restart: vi.fn(async () => {
      this.needBackend();
      if (this.backendState === "failed") this.backendStateSet("running");
    }),
  };
  /** The calls made to `backend.call`, as [method, params]. */
  get backendCalls(): unknown[][] {
    return this.backend.call.mock.calls;
  }
  /** The backend sends `event` (as the backend mod's event push would). */
  backendEmit(event: string, data: unknown): void {
    for (const l of this.backendListeners) l({ event, data });
  }
  backendStateSet(s: BackendState): void {
    this.backendState = s;
    for (const l of this.backendStateListeners) l(s);
  }
  /** Engine config views by scope (hatches spec §5.3); `engineConfigSet` replaces one and tells `onChanged`. */
  engineConfigs: Record<string, EngineConfigView> = {};
  private engineListeners = new Set<(scope: string | null) => void>();
  /** Like main and the preload: without `state.hatches.enginePresets` every call rejects (D0). */
  private needEngine() {
    if (!this.state.hatches?.enginePresets) throw new Error("This harness has no engine presets");
  }
  readonly engineConfig: FakeEngineConfig = {
    get: async (scope) => {
      this.needEngine();
      return Object.hasOwn(this.engineConfigs, scope) ? this.engineConfigs[scope] : null;
    },
    // As main: only the hash the view carries now, and never with refusals.
    approve: vi.fn(async (scope: string, hash: string): Promise<EngineApproveResult> => {
      this.needEngine();
      const v = Object.hasOwn(this.engineConfigs, scope) ? this.engineConfigs[scope] : undefined;
      if (!v || v.hash !== hash) return { ok: false, reason: "changed" };
      if (v.refusals.length > 0) return { ok: false, reason: "refused" };
      const view = { ...v, approved: true, approvedAt: "2026-10-28T10:00:00.000Z" };
      this.engineConfigSet(scope, view);
      return { ok: true, view };
    }),
    // As main: the approval is gone (not "changed"); null without engine config.
    revoke: vi.fn(async (scope: string): Promise<EngineConfigView | null> => {
      this.needEngine();
      const v = Object.hasOwn(this.engineConfigs, scope) ? this.engineConfigs[scope] : undefined;
      if (!v) return null;
      const { approvedAt: _at, changed: _changed, ...rest } = v;
      const view = { ...rest, approved: false };
      this.engineConfigSet(scope, view);
      return view;
    }),
    onChanged: (listener) => {
      this.engineListeners.add(listener);
      return () => void this.engineListeners.delete(listener);
    },
  };
  engineConfigSet(scope: string, view: EngineConfigView | null): void {
    if (view) this.engineConfigs[scope] = view;
    else delete this.engineConfigs[scope];
    for (const l of this.engineListeners) l(scope);
  }
  get tasks(): TaskView & FakeTasks {
    return Object.assign(Object.create(this.tasksApi) as FakeTasks, this.taskView);
  }
  set tasks(view: TaskView) {
    this.taskView = view;
  }
  chosen: ChoiceOption[] = [];
  /** The task each pick was sent for. */
  chosenTasks: string[] = [];
  /** When set, choose rejects with it. */
  chooseError: Error | null = null;
  opened: string[] = [];
  /** What openPath answers. */
  openResult = true;
  /** What settings.get answers. */
  settingsState: SettingsState = { values: {}, pending: [] };
  /** What settings.set was asked, in order. */
  settingsSets: { field: string; value: unknown }[] = [];
  settingsResets = 0;
  /** When set, settings.set and reset answer it instead of saving. */
  settingsFailure: SettingsResult | null = null;
  private settingsListeners = new Set<(s: SettingsState) => void>();
  private taskListeners = new Set<(v: TaskView) => void>();
  private listeners = new Set<(e: Event) => void>();
  private setupListeners = new Set<(o: SetupOutput) => void>();

  constructor(config: AppConfig = {}) {
    newest = this;
    this.state = {
      harness: {
        id: "demo",
        name: "Demo",
        tagline: "Test notes",
        author: "Marco Zanger",
        donate: "https://example.com/donate",
        version: "0.1.0",
      },
      config,
      suggestedFolder: "/Users/me/Documents/Demo",
      engines: [
        {
          id: "claude",
          name: "Claude",
          status: "allowed",
          provider: "Anthropic",
          requires: "Pro plan",
          dataLocation: "USA",
          trainsOnData: "Depends on your settings",
          termsUrl: "https://example.com/terms",
          privacyUrl: "https://example.com/privacy",
          reportsLimits: true,
          installCommand: "curl -fsSL https://claude.ai/install.sh | bash",
          installDocsUrl: "https://code.claude.com/docs/en/setup",
          logo: "data:image/svg+xml;base64,PHN2Zy8+",
        },
      ],
      actions: {},
    };
  }

  emit(e: Event) {
    for (const l of this.listeners) l(e);
  }
  emitSetup(o: SetupOutput) {
    if (o.kind === "url" && this.running) this.running = { ...this.running, url: this.running.url ?? o.url };
    for (const l of this.setupListeners) l(o);
  }

  async getState() {
    this.getStateCalls++;
    if (this.stateError) throw this.stateError;
    return this.state;
  }
  async pickFolder() {
    return this.pickResult;
  }
  async saveConfig(patch: AppConfig) {
    if (this.saveError) throw this.saveError;
    this.state = { ...this.state, config: { ...this.state.config, ...patch } };
    return this.state;
  }
  async loadChat() {
    if (this.loadChatGate) await this.loadChatGate;
    return { entries: this.chat, ...(this.switchedFrom ? { switchedFrom: this.switchedFrom } : {}) };
  }
  async send(message: string, options: SendOptions = {}) {
    this.sent.push(message);
    this.sentOptions.push(options);
    if (this.sendError) throw this.sendError;
  }
  async cancel() {
    this.cancelled++;
  }
  onEvent(listener: (e: Event) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  /** The History mod's main. */
  async historyModCall(name: "restore" | "restoreTask", payload: unknown) {
    const task = name === "restoreTask";
    const id = task ? (payload as { id: string }).id : (payload as string);
    if (!(await this.askGoBack(task ? { kind: "task", taskId: id } : { kind: "point", sha: id }))) return { ok: false, reason: "cancelled" } as const;
    await this.restoreGate;
    if (this.restoreError) throw this.restoreError;
    if (task && this.restoreTaskRefusal) return { refused: this.restoreTaskRefusal };
    (task ? this.restoredTasks : this.restored).push(id);
    return { ok: true as const };
  }
  async historyTasks() {
    if (this.historyError) throw this.historyError;
    return this.historyGroups;
  }
  async engineStatus(engineId: string) {
    await this.statusGates[engineId];
    if (this.statusError) throw this.statusError;
    return { ...(this.statusFor[engineId] ?? this.status), engineId };
  }
  async acceptNotice(engineId: string) {
    if (this.acceptError) throw this.acceptError;
    this.accepted.push(engineId);
    this.status = { ...this.status, noticeAccepted: true };
  }
  async runSetup(engineId: string, step: SetupStep) {
    this.setupRuns.push({ engineId, step });
    this.running = { engineId, step };
    this.emitSetup({ kind: "start", engineId, step });
    if (this.setupGate) await this.setupGate;
    if (this.setupResult.ok) {
      if (step === "install") this.status = { ...this.status, installed: true };
      if (step === "update") this.status = { ...this.status, outdated: false };
      if (step === "login") this.status = { ...this.status, loggedIn: true };
      if (step === "logout") this.status = { ...this.status, loggedIn: false };
    }
    this.running = null;
    this.emitSetup({ kind: "end", engineId, step, ...this.setupResult });
    return this.setupResult;
  }
  async setupInput(text: string) {
    this.setupInputs.push(text);
  }
  async cancelSetup() {
    this.setupCancelled++;
  }
  onSetupOutput(listener: (o: SetupOutput) => void) {
    this.setupListeners.add(listener);
    return () => this.setupListeners.delete(listener);
  }
  async testEngine(engineId: string) {
    this.tested.push(engineId);
    if (this.testError) throw this.testError;
    if (this.testResult.ok && this.testUnrecorded) return { ok: true, recorded: false };
    if (this.testResult.ok) this.status = { ...this.status, verified: true };
    return this.testResult;
  }
  async getSetup() {
    if (this.getSetupGate) await this.getSetupGate;
    return this.running;
  }
  async revealSharedConfig() {
    this.sharedRevealed++;
  }
  async copyInstallCommand(engineId: string) {
    if (this.copyError) throw this.copyError;
    this.copied.push(engineId);
  }
  async copySetupCommand(engineId: string, step: "login" | "logout") {
    if (this.copyError) throw this.copyError;
    this.setupCopied.push(`${engineId}:${step}`);
  }
  async openTerminal() {
    this.terminalOpened++;
  }
  async resetSharedConfig() {
    this.sharedReset++;
    if (this.resetGate) await this.resetGate;
    if (this.resetError) throw this.resetError;
    this.acceptError = null;
    // Every engine asks for its notice and test again.
    this.status = { ...this.status, noticeAccepted: false, verified: false };
    this.testUnrecorded = false;
  }
  async getUsage() {
    return this.usage;
  }
  async revealFolder() {
    this.revealed++;
  }
  emitTasks(view: TaskView) {
    this.taskView = view;
    for (const l of this.taskListeners) l(view);
  }
  async getTasks() {
    return this.taskView;
  }
  onTasks(listener: (v: TaskView) => void) {
    this.taskListeners.add(listener);
    return () => {
      this.taskListeners.delete(listener);
    };
  }
  async choose(option: ChoiceOption, task: string) {
    this.chosen.push(option);
    this.chosenTasks.push(task);
    if (this.chooseError) throw this.chooseError;
  }
  /** What respond was asked, in order. */
  responded: { blockId: string; value: Record<string, unknown> }[] = [];
  /** What respond answers; default: taken, with the line "answered" (a taken answer clears the task's pendingInput). */
  respondResult: RespondResult | null = null;
  /** When set, respond rejects with it. */
  respondError: Error | null = null;
  /** While set, respond waits for it before answering. */
  respondGate: Promise<void> | null = null;
  async respond(blockId: string, value: Record<string, unknown>): Promise<RespondResult> {
    this.responded.push({ blockId, value });
    if (this.respondGate) await this.respondGate;
    if (this.respondError) throw this.respondError;
    const result: RespondResult = this.respondResult ?? { ok: true, display: "answered", value, answeredAt: "2026-10-25T10:00:00.000Z" };
    // Like the main process: a taken answer clears the task's pending question before `accepted` resolves.
    const current = this.taskView.current;
    if (result.ok && current?.pendingInput === blockId) {
      const { pendingInput: _, ...rest } = current;
      this.emitTasks({ ...this.taskView, current: rest });
    }
    return result;
  }
  /** What chooseMode was asked, in order. */
  modeChoices: { mode: string; choice: ModeChoice }[] = [];
  /** What chooseMode answers; default: a switch turn runs. */
  modeResult: ModeResult | null = null;
  /** When set, chooseMode rejects with it. */
  modeError: Error | null = null;
  async chooseMode(mode: string, choice: ModeChoice = {}): Promise<ModeResult> {
    this.modeChoices.push({ mode, choice });
    if (this.modeError) throw this.modeError;
    const result: ModeResult = this.modeResult ?? { ok: true, switched: "turn" };
    // Like the preload: a switch is told before the result resolves.
    if (result.ok && result.switched !== "same") for (const l of this.modeSwitchListeners) l({ mode, switched: result.switched });
    return result;
  }
  modeSwitchListeners = new Set<(s: ModeSwitch) => void>();
  onModeSwitch(listener: (s: ModeSwitch) => void) {
    this.modeSwitchListeners.add(listener);
    return () => void this.modeSwitchListeners.delete(listener);
  }
  /** What setPhase was asked, in order. */
  phaseCalls: { taskId: string; phaseId: string }[] = [];
  /** What setPhase answers; default: a change turn runs. */
  phaseResult: PhaseResult | null = null;
  async setPhase(taskId: string, phaseId: string): Promise<PhaseResult> {
    this.phaseCalls.push({ taskId, phaseId });
    return this.phaseResult ?? { ok: true, changed: "turn" };
  }
  /** Calls to finishTask, pauseTask, resumeTask and extendTimeBox, in order. */
  taskCalls: string[] = [];
  async finishTask() {
    this.taskCalls.push("finish");
    return true;
  }
  async pauseTask() {
    this.taskCalls.push("pause");
    return true;
  }
  async resumeTask() {
    this.taskCalls.push("resume");
    return true;
  }
  async extendTimeBox() {
    this.taskCalls.push("extend");
    return true;
  }
  taskTurnListeners = new Set<(n: TaskTurnNotice) => void>();
  onTaskTurn(listener: (n: TaskTurnNotice) => void) {
    this.taskTurnListeners.add(listener);
    return () => void this.taskTurnListeners.delete(listener);
  }
  /** Tells the window a phase change or wrap-up turn starts, as main does before its events. */
  emitTaskTurn(n: TaskTurnNotice) {
    for (const l of this.taskTurnListeners) l(n);
  }
  /** Files revealPath was asked to show. */
  revealedFiles: string[] = [];
  async revealPath(file: string) {
    this.revealedFiles.push(file);
    return this.openResult;
  }
  /** Documents by path (relative to the folder); readDocument answers from here. */
  docTexts: Record<string, string> = {};
  documentMtime = "2026-10-27T10:00:00.000Z";
  /** Images by path, as data: URLs. */
  images: Record<string, string> = {};
  private documentWatchers = new Map<string, Set<() => void>>();
  private documentOpeners = new Set<(path: string, anchor?: string) => void>();
  async readDocument(file: string): Promise<DocumentRead> {
    if (file.startsWith("../") || file.startsWith("/")) return { ok: false, reason: "outside" };
    if (!Object.hasOwn(this.docTexts, file)) return { ok: false, reason: "missing" };
    const text = this.docTexts[file];
    return { ok: true, text, mtime: this.documentMtime, size: new TextEncoder().encode(text).length };
  }
  async readImage(file: string) {
    return Object.hasOwn(this.images, file) ? this.images[file] : null;
  }
  async documentsExist(paths: string[]) {
    return paths.map((p) => Object.hasOwn(this.docTexts, p));
  }
  watchDocument(file: string, listener: () => void) {
    const set = this.documentWatchers.get(file) ?? new Set();
    set.add(listener);
    this.documentWatchers.set(file, set);
    return () => void set.delete(listener);
  }
  /** Rewrites (or with null deletes) a document and tells its watchers, as main does after a change. */
  changeDocument(file: string, text: string | null) {
    if (text === null) delete this.docTexts[file];
    else this.docTexts[file] = text;
    for (const l of [...(this.documentWatchers.get(file) ?? [])]) l();
  }
  openDocument(file: string, anchor?: string) {
    for (const l of [...this.documentOpeners]) l(file, anchor);
  }
  onOpenDocument(listener: (path: string, anchor?: string) => void) {
    this.documentOpeners.add(listener);
    return () => void this.documentOpeners.delete(listener);
  }
  /** Review records by document path; the fake's `documents` answers from here like main. */
  reviews: Record<string, Review> = {};
  /** Every review call, in order. */
  reviewCalls: { op: string; args: unknown[] }[] = [];
  /** What `send` and `approve` answer when set (else they succeed). */
  sendResult: ReviewSendResult | null = null;
  approveResult: ReviewResult | null = null;
  approvedTexts: Record<string, string> = {};
  /** The current blob id by path; absent: the last approval's (an approved record reads as approved), else the text's. */
  currentBlobs: Record<string, string> = {};
  private reviewListeners = new Set<(path: string) => void>();
  private focusOpeners = new Set<(path: string) => void>();
  private focusListeners = new Set<(s: FocusState) => void>();
  private focusState: FocusState = { on: false };
  /** Tells every `documents.onChange` listener, as main does after a change. */
  emitReviewChanged(path: string) {
    for (const l of [...this.reviewListeners]) l(path);
  }
  private blobOf(path: string): string {
    return this.currentBlobs[path] ?? this.reviews[path]?.approvals.at(-1)?.blob ?? fakeBlob(this.docTexts[path] ?? "");
  }
  private summaryOf(path: string): ReviewSummary {
    return summarizeReview(this.reviews[path] ?? null, this.blobOf(path));
  }
  documents: HarnessClient["documents"] = {
    view: async (path) => {
      this.reviewCalls.push({ op: "view", args: [path] });
      if (!Object.hasOwn(this.docTexts, path)) return { ok: false, reason: "missing" };
      return { ok: true, review: this.reviews[path] ?? null, blob: this.blobOf(path), summary: this.summaryOf(path) };
    },
    review: async (path) => (this.reviews[path] ? this.summaryOf(path) : null),
    summaries: async (paths) => {
      this.reviewCalls.push({ op: "summaries", args: [paths] });
      return paths.map((p) => (this.reviews[p] ? this.summaryOf(p) : null));
    },
    answer: async (path, id, pick) => {
      this.reviewCalls.push({ op: "answer", args: [path, id, pick] });
      const r = this.reviews[path];
      const c = r?.comments.find((x) => x.id === id);
      if (!r || !c || !Object.hasOwn(this.docTexts, path)) return { ok: false, reason: "unknown" };
      const a = answerQuestion(this.docTexts[path], c, pick);
      if (!a.ok) return { ok: false, reason: "bad-input" };
      if (a.text !== null) this.docTexts[path] = a.text;
      this.reviews[path] = { ...r, comments: r.comments.map((x) => (x.id === id ? a.comment : x)) };
      this.emitReviewChanged(path);
      return { ok: true, applied: a.text !== null };
    },
    comment: async (path, input) => {
      this.reviewCalls.push({ op: "comment", args: [path, input] });
      const anchor = anchorForSelection(this.docTexts[path] ?? "", input.selected, input.heading);
      if (!anchor) return { ok: false, reason: "not-found" };
      const r = this.reviews[path] ?? { path, task: null, comments: [], approvals: [] };
      const id = nextCommentId(r);
      this.reviews[path] = {
        ...r,
        comments: [...r.comments, { id, author: "person", kind: "comment", anchor, text: input.text, state: "draft", replies: [], at: "2026-10-28T10:00:00.000Z" }],
      };
      this.emitReviewChanged(path);
      return { ok: true, id };
    },
    editDraft: async (path, id, text) => {
      this.reviewCalls.push({ op: "editDraft", args: [path, id, text] });
      const r = this.reviews[path];
      if (!r) return { ok: false, reason: "unknown" };
      this.reviews[path] = { ...r, comments: text === null ? r.comments.filter((c) => c.id !== id) : r.comments.map((c) => (c.id === id ? { ...c, text } : c)) };
      this.emitReviewChanged(path);
      return { ok: true };
    },
    reopen: async (path, id) => {
      this.reviewCalls.push({ op: "reopen", args: [path, id] });
      return { ok: true };
    },
    send: async (path) => {
      this.reviewCalls.push({ op: "send", args: [path] });
      return this.sendResult ?? { ok: true, sent: 1, to: "open" };
    },
    approve: async (path, blob, opts) => {
      this.reviewCalls.push({ op: "approve", args: [path, blob, opts] });
      return this.approveResult ?? { ok: true };
    },
    approvedText: async (path) => (Object.hasOwn(this.approvedTexts, path) ? { ok: true, text: this.approvedTexts[path] } : { ok: false, reason: "missing" }),
    onChange: (listener) => {
      this.reviewListeners.add(listener);
      return () => void this.reviewListeners.delete(listener);
    },
    focus: (path) => {
      for (const l of [...this.focusOpeners]) l(path);
    },
    onFocus: (listener) => {
      this.focusOpeners.add(listener);
      return () => void this.focusOpeners.delete(listener);
    },
  };
  focus: HarnessClient["focus"] = {
    current: () => this.focusState,
    onChange: (listener) => {
      this.focusListeners.add(listener);
      return () => void this.focusListeners.delete(listener);
    },
    set: (s) => {
      this.focusState = s;
      for (const l of [...this.focusListeners]) l(s);
    },
  };
  /** Timelines by path, and diffs by `${path}|${from}|${to}`; the fake's `files` answers from here like main. */
  timelines: Record<string, TimelineEntry[]> = {};
  diffs: Record<string, FileDiffResult> = {};
  /** Every files call, in order. */
  fileCalls: { op: string; args: unknown[] }[] = [];
  /** What a confirmed restore answers. */
  restoreAnswer: FileRestoreAnswer = { ok: true };
  private fileListeners = new Map<string, Set<() => void>>();
  /** Main's native go-back dialog, for all three go-backs: true is "Go back". Every prompt it was asked, in order. */
  confirmGoBack: (ask: FileRestorePrompt | { kind: "point"; sha: string } | { kind: "task"; taskId: string }) => Promise<boolean> = async () => true;
  goBackAsks: unknown[] = [];
  private async askGoBack(ask: Parameters<FakeClient["confirmGoBack"]>[0]): Promise<boolean> {
    this.goBackAsks.push(ask);
    return (await this.confirmGoBack(ask)) === true;
  }
  /** As main does after a commit. */
  emitFileCommit(paths: string[]) {
    for (const p of paths) for (const l of [...(this.fileListeners.get(p) ?? [])]) l();
  }
  files: HarnessClient["files"] = {
    timeline: async (path) => {
      this.fileCalls.push({ op: "timeline", args: [path] });
      return Object.hasOwn(this.timelines, path) ? { ok: true, entries: this.timelines[path] } : { ok: false, reason: "untracked" };
    },
    diff: async (path, from, to) => {
      this.fileCalls.push({ op: "diff", args: [path, from, to] });
      return this.diffs[`${path}|${from}|${to}`] ?? { ok: false, reason: "not-found" };
    },
    restore: async (path, commit) => {
      this.fileCalls.push({ op: "restore", args: [path, commit] });
      const e = (this.timelines[path] ?? []).find((x) => x.to === commit);
      if (!e) return { refused: "not-found" };
      const yes = await this.askGoBack({ path, author: e.author, at: e.at, kind: e.kind, ...(e.version ? { version: e.version } : {}) });
      if (!yes) return "cancelled";
      if (this.restoreAnswer.ok) return "restored";
      return this.restoreAnswer.reason === "cancelled" ? "cancelled" : { refused: this.restoreAnswer.reason };
    },
    onChange: (path, listener) => {
      const set = this.fileListeners.get(path) ?? new Set();
      set.add(listener);
      this.fileListeners.set(path, set);
      return () => void set.delete(listener);
    },
  };
  /** What `context.get` answers, by task. */
  contexts: Record<string, TaskContext> = {};
  contextCalls: { op: "add" | "pick" | "pin" | "unpin" | "exclude" | "include"; args: unknown[] }[] = [];
  /** What every context write answers; `contextGate` holds `add` until it resolves (the panel's "Waiting"). */
  contextAnswer: ContextResult = { ok: true };
  contextGate: Promise<void> | null = null;
  pickAnswer: ContextPick = { ok: false, reason: "cancelled" };
  /** The mod ipc's `changed` push, as the context panel mod hears it (`contextApi` over `ctx.on`). */
  contextPushes = new Set<(m: unknown) => void>();
  private contextListeners = new Set<{ task: string; listener: (c: TaskContext) => void }>();

  /** As main's `hh:context`: the task's panel gets `c`. */
  emitContext(task: string, c: TaskContext): void {
    this.contexts[task] = c;
    for (const l of [...this.contextPushes]) l({ task, context: c });
    for (const l of [...this.contextListeners]) if (l.task === task) l.listener(c);
  }

  context: ContextApi = {
    get: async (taskId) => (Object.hasOwn(this.contexts, taskId) ? { ok: true, context: this.contexts[taskId] } : { ok: false, reason: "no-task" }),
    onChange: (task, listener) => {
      const entry = { task, listener };
      this.contextListeners.add(entry);
      return () => void this.contextListeners.delete(entry);
    },
    add: async (...args) => {
      this.contextCalls.push({ op: "add", args });
      if (this.contextGate) await this.contextGate;
      return this.contextAnswer;
    },
    pick: async () => {
      this.contextCalls.push({ op: "pick", args: [] });
      return this.pickAnswer;
    },
    pin: async (...args) => (this.contextCalls.push({ op: "pin", args }), this.contextAnswer),
    unpin: async (...args) => (this.contextCalls.push({ op: "unpin", args }), this.contextAnswer),
    exclude: async (...args) => (this.contextCalls.push({ op: "exclude", args }), this.contextAnswer),
    include: async (...args) => (this.contextCalls.push({ op: "include", args }), this.contextAnswer),
  };
  /** What `search.query` answers, by query; anything else answers an empty ok. */
  searchAnswers: Record<string, SearchAnswer> = {};
  searchCalls: { query: string; filters?: SearchFilters }[] = [];
  searchOpened: SearchHitView[] = [];
  private searchOpeners = new Set<(query?: string) => void>();
  private searchStatusListeners = new Set<(s: SearchStatus) => void>();
  private searchRecords = new Map<string, (key: string | number | null, scope: string) => void>();
  /** The search mod's ipc as its ui sees it (`searchApi`): what main answers in the app. */
  readonly searchApi = {
    query: async (query: string, filters?: SearchFilters): Promise<SearchAnswer> => {
      this.searchCalls.push({ query, ...(filters ? { filters } : {}) });
      return (
        this.searchAnswers[query] ?? {
          ok: true,
          query,
          groups: [],
          counts: { task: 0, note: 0, file: 0 },
          recent: [],
          partial: false,
          status: { state: "ready", done: 0, total: 0 },
          allScopes: false,
        }
      );
    },
    opened: async (hit: SearchHitView) => {
      this.searchOpened.push(hit);
      return { ok: true };
    },
    onStatus: (l: (s: SearchStatus) => void) => {
      this.searchStatusListeners.add(l);
      return () => void this.searchStatusListeners.delete(l);
    },
  };
  readonly search: SearchClient = {
    open: (query) => {
      for (const l of this.searchOpeners) l(query);
    },
    onOpen: (l) => {
      this.searchOpeners.add(l);
      return () => void this.searchOpeners.delete(l);
    },
    onOpenRecord: (collection, l) => {
      this.searchRecords.set(collection, l);
      return () => {
        if (this.searchRecords.get(collection) === l) this.searchRecords.delete(collection);
      };
    },
    openRecord: (collection, key, scope) => {
      const l = this.searchRecords.get(collection);
      if (!l) return false;
      l(key, scope);
      return true;
    },
    handlesRecord: (collection) => this.searchRecords.has(collection),
  };
  searchStatusEmit(s: SearchStatus): void {
    for (const l of this.searchStatusListeners) l(s);
  }
  async openPath(file: string) {
    this.opened.push(file);
    return this.openResult;
  }
  private textSizeListeners = new Set<(size: TextSize) => void>();
  /** What the main process does on ⌘+, ⌘− or ⌘0: saves the size, then tells the window. */
  emitTextSize(textSize: TextSize) {
    this.state = { ...this.state, config: { ...this.state.config, textSize } };
    for (const l of this.textSizeListeners) l(textSize);
  }
  onTextSize(listener: (size: TextSize) => void) {
    this.textSizeListeners.add(listener);
    return () => {
      this.textSizeListeners.delete(listener);
    };
  }
  /** The scope registry the fake answers with. */
  scopeList: ScopeView[] = [];
  /** The open scope. */
  openScope: string | null = null;
  private scopeListeners = new Set<(v: ScopesView) => void>();
  emitScopes() {
    const view = { open: this.openScope, list: this.scopeList };
    for (const l of this.scopeListeners) l(view);
  }
  private changeScope(id: string, change: Partial<ScopeView>): ScopeView {
    const i = this.scopeList.findIndex((s) => s.id === id);
    if (i < 0) throw new Error(`Unknown scope: "${id}"`);
    const next = { ...this.scopeList[i], ...change };
    this.scopeList = this.scopeList.map((s, j) => (j === i ? next : s));
    return next;
  }
  /** Linked folders by scope id (hatches spec §3.2); `linkedSet` replaces a scope's. */
  linkedFolders: Record<string, LinkedView[]> = {};
  linkedUnsupported = false;
  linkedSet(scope: string, folders: LinkedView[]) {
    this.linkedFolders = { ...this.linkedFolders, [scope]: folders };
  }
  /** What `linkedHistory` answers (the History panel's linked-folder lines). */
  linkedHistoryAnswer: LinkedHistoryView = { uncovered: [], tasks: {} };
  /** What the next `linkFolder` "picks": a folder (linked as read and write, tracked), a refusal, or null (cancelled). */
  linkPickAnswer: { path: string; label?: string; mode?: "read" | "write"; tracked?: boolean } | { refused: LinkRefusalView } | null = null;
  scopes = {
    list: async () => this.scopeList,
    create: async (title: string) => {
      const s: ScopeView = { id: title.toLowerCase().replace(/[^a-z0-9]+/g, "-"), title, createdAt: "2026-10-25T10:00:00.000Z", archived: false };
      this.scopeList = [...this.scopeList, s];
      this.emitScopes();
      return s;
    },
    rename: async (id: string, title: string) => {
      const s = this.changeScope(id, { title });
      this.emitScopes();
      return s;
    },
    archive: async (id: string) => {
      if (this.openScope === id) this.openScope = null;
      this.changeScope(id, { archived: true });
      this.emitScopes();
    },
    unarchive: async (id: string) => {
      this.changeScope(id, { archived: false });
      this.emitScopes();
    },
    open: async (id: string | null) => {
      this.openScope = id;
      this.emitScopes();
      return true;
    },
    current: async () => this.openScope,
    onChange: (listener: (v: ScopesView) => void) => {
      this.scopeListeners.add(listener);
      return () => {
        this.scopeListeners.delete(listener);
      };
    },
    linked: vi.fn(async (scope: string) => ({ folders: this.linkedFolders[scope] ?? [], unsupported: this.linkedUnsupported })),
    linkFolder: vi.fn(async (scope: string, key: string): Promise<{ linked: LinkedView } | { refused: LinkRefusalView } | null> => {
      const a = this.linkPickAnswer;
      if (a === null || "refused" in a) return a;
      const linked: LinkedView = { key, label: a.label ?? key, path: a.path, mode: a.mode ?? "write", tracked: a.tracked ?? true };
      this.linkedSet(scope, [...(this.linkedFolders[scope] ?? []), linked]);
      return { linked };
    }),
    unlinkFolder: vi.fn(async (scope: string, key: string, path: string) => {
      const was = this.linkedFolders[scope] ?? [];
      if (!was.some((l) => l.key === key && l.path === path)) throw new Error("Unknown linked folder");
      this.linkedSet(scope, was.filter((l) => !(l.key === key && l.path === path)));
    }),
    confirmGit: vi.fn(async (scope: string, key: string, path: string, tracked: boolean) => {
      const was = this.linkedFolders[scope] ?? [];
      if (!was.some((l) => l.key === key && l.path === path)) throw new Error("Unknown linked folder");
      this.linkedSet(scope, was.map((l) => (l.key === key && l.path === path ? { key: l.key, label: l.label, path: l.path, mode: l.mode, tracked } : l)));
    }),
    linkedHistory: vi.fn(async () => this.linkedHistoryAnswer),
  };
  /** The fake's data: records by collection, in the order they were put; `dataKey` names the key field. */
  records: Record<string, DataRecord[]> = {};
  dataKey = "id";
  private dataListeners = new Set<(c: DataChangeView) => void>();
  private dataChanged(change: DataChangeView) {
    for (const l of this.dataListeners) l(change);
  }
  dataDiffs: Record<string, DataDiffView[]> = {};
  dataDiff = async (taskId: string) => this.dataDiffs[taskId] ?? [];
  data = {
    get: async (collection: string, key?: DataKey) => (this.records[collection] ?? []).find((r) => key === undefined || r[this.dataKey] === key) ?? null,
    query: async (collection: string, query: DataQuery = {}) => {
      const all = (this.records[collection] ?? []).filter((r) => Object.entries(query.where ?? {}).every(([f, v]) => r[f] === v));
      return { records: all.slice(0, query.limit ?? 50), total: all.length, invalid: 0 };
    },
    put: async (collection: string, record: DataRecord) => {
      const key = record[this.dataKey] as DataKey | undefined;
      this.records[collection] = [...(this.records[collection] ?? []).filter((r) => key === undefined || r[this.dataKey] !== key), record];
      this.dataChanged({ collection, scope: this.openScope ?? "main", who: "person", op: "put", ...(key !== undefined ? { key } : {}) });
      return record;
    },
    patch: async (collection: string, key: DataKey | undefined, patch: DataRecord) => {
      const prev = (this.records[collection] ?? []).find((r) => key === undefined || r[this.dataKey] === key);
      if (!prev) throw new Error("not found");
      const next = { ...prev, ...patch };
      this.records[collection] = (this.records[collection] ?? []).map((r) => (r === prev ? next : r));
      this.dataChanged({ collection, scope: this.openScope ?? "main", who: "person", op: "patch", ...(key !== undefined ? { key } : {}) });
      return next;
    },
    delete: async (collection: string, key?: DataKey) => {
      const before = this.records[collection] ?? [];
      this.records[collection] = before.filter((r) => key !== undefined && r[this.dataKey] !== key);
      this.dataChanged({ collection, scope: this.openScope ?? "main", who: "person", op: "delete", ...(key !== undefined ? { key } : {}) });
      return before.length !== this.records[collection].length;
    },
    subscribe: (collection: string, scope: string | null, listener: (c: DataChangeView) => void) => {
      const l = (c: DataChangeView) => {
        if (hearsDataChange(c, collection, scope)) listener(c);
      };
      this.dataListeners.add(l);
      return () => {
        this.dataListeners.delete(l);
      };
    },
  };
  /** A write the agent made (for tests of harness UIs that subscribe). */
  emitDataChange(change: DataChangeView) {
    this.dataChanged(change);
  }
  /** The main process sent new settings (a pending field applied, another window's change). */
  emitSettings(state: SettingsState) {
    this.settingsState = state;
    for (const l of this.settingsListeners) l(state);
  }
  settings = {
    get: async () => this.settingsState,
    set: async (field: string, value: unknown): Promise<SettingsResult> => {
      this.settingsSets.push({ field, value });
      if (this.settingsFailure) return this.settingsFailure;
      this.emitSettings({ ...this.settingsState, values: { ...this.settingsState.values, [field]: value } });
      return { ok: true, state: this.settingsState };
    },
    reset: async (): Promise<SettingsResult> => {
      this.settingsResets++;
      if (this.settingsFailure) return this.settingsFailure;
      const defaults = Object.fromEntries((this.state.settings?.fields ?? []).map((f) => [f.name, f.default]));
      this.emitSettings({ values: defaults, pending: [] });
      return { ok: true, state: this.settingsState };
    },
    onChange: (listener: (s: SettingsState) => void) => {
      this.settingsListeners.add(listener);
      return () => {
        this.settingsListeners.delete(listener);
      };
    },
  };
  /** sidekick.get answers; null: off. */
  sidekickState: SidekickState | null = null;
  /** sidekick.review answers, in order; then `send`. */
  sidekickReviews: SidekickReview[] = [];
  /** sidekick.learned answers; forget, forgetAll and editLearned change it. */
  sidekickLearned: SidekickLearned[] = [];
  /** When set, forget, forgetAll and editLearned reject. */
  sidekickLearnedFails: string | null = null;
  /** sidekick.beforeApprove answers; null: `approve`. */
  sidekickApprove: SidekickApproveCheck | null = null;
  /** sidekick.ask answers; null: `{ ok: false }`. */
  sidekickPlace: SidekickPlaceAnswer | null = null;
  /** sidekick.presets answers. */
  sidekickPresets: SidekickPreset[] = [];
  /** sidekick.importDraft answers; null: failed. */
  sidekickImport: SidekickImportResult | null = null;
  /** sidekick.pickFiles' names (token FAKE_PICK_TOKEN); []: null. */
  sidekickPicked: string[] = [];
  /** sidekick.checkOriginal answers. */
  sidekickOriginal: SidekickOriginal = "none";
  /** sidekick.list answers; saveSidekick, remove and reorder change it. */
  sidekickList: SidekickView[] = [{ id: "sidekick", name: "Sidekick", mark: "coach", personality: "", purposes: [{ id: "prompt-coach" }, { id: "focus" }], order: 0 }];
  /** When set, sidekick.saveSidekick rejects. */
  sidekickSaveFails: string | null = null;
  /** sidekick.scope answers; setScope changes it. */
  sidekickScope: SidekickInScope[] = [];
  /** sidekick.scope reads. */
  sidekickScopeReads = 0;
  /** When set, sidekick.setScope fails with it. */
  sidekickScopeFails: string | null = null;
  /** When set, sidekick.setScope waits for it. */
  sidekickScopeGate: Promise<void> | null = null;
  /** What the sidekick fake was asked, in order (no reads). */
  readonly sidekickCalls: unknown[][] = [];
  private sidekickListeners = new Set<(s: SidekickState) => void>();
  /** Main sent a new Sidekick state. */
  emitSidekick(s: SidekickState) {
    this.sidekickState = s;
    for (const l of this.sidekickListeners) l(s);
  }
  sidekick = {
    get: async () => this.sidekickState,
    set: async (patch: SidekickSettingsPatch): Promise<SidekickSetResult> => {
      this.sidekickCalls.push(["set", patch]);
      if (!this.sidekickState) return { ok: false, message: "off" };
      const settings = { ...this.sidekickState.settings, ...patch };
      this.emitSidekick({ ...this.sidekickState, settings, status: settings.on ? "watching" : "off" });
      return { ok: true, settings };
    },
    review: async (req: { text: string; force?: boolean; attached?: boolean; block?: boolean }): Promise<SidekickReview> => {
      this.sidekickCalls.push(["review", req]);
      return this.sidekickReviews.shift() ?? { kind: "send" };
    },
    cancelReview: async () => void this.sidekickCalls.push(["cancel"]),
    resolve: async (id: string, outcome: SidekickOutcome) => void this.sidekickCalls.push(["resolve", id, outcome]),
    mute: async (id: string) => void this.sidekickCalls.push(["mute", id]),
    unmute: async (sidekick: string, kind: string) => void this.sidekickCalls.push(["unmute", sidekick, kind]),
    saveDecision: async (id: string) => {
      this.sidekickCalls.push(["saveDecision", id]);
      return { ok: true };
    },
    learned: async () => this.sidekickLearned.map((i) => ({ ...i })),
    forget: async (id: string) => {
      this.sidekickCalls.push(["forget", id]);
      if (this.sidekickLearnedFails) throw new Error(this.sidekickLearnedFails);
      this.sidekickLearned = this.sidekickLearned.filter((i) => i.id !== id);
    },
    forgetAll: async () => {
      this.sidekickCalls.push(["forgetAll"]);
      if (this.sidekickLearnedFails) throw new Error(this.sidekickLearnedFails);
      this.sidekickLearned = [];
    },
    editLearned: async (changes: { id: string; text: string }[]) => {
      this.sidekickCalls.push(["editLearned", changes]);
      if (this.sidekickLearnedFails) throw new Error(this.sidekickLearnedFails);
      const next = new Map(changes.map((c) => [c.id, c.text]));
      this.sidekickLearned = this.sidekickLearned.map((i) => (next.has(i.id) ? { ...i, text: next.get(i.id) ?? i.text, source: "person" } : i));
    },
    beforeApprove: async (doc: { title: string; text: string }): Promise<SidekickApproveCheck> => {
      this.sidekickCalls.push(["beforeApprove", doc]);
      return this.sidekickApprove ?? { kind: "approve" };
    },
    cancelApprove: async () => void this.sidekickCalls.push(["cancelApprove"]),
    ask: async (place: string, content: string): Promise<SidekickPlaceAnswer> => {
      this.sidekickCalls.push(["ask", place, content]);
      return this.sidekickPlace ?? { ok: false };
    },
    presets: async () => this.sidekickPresets.map((p) => ({ ...p })),
    adoptPreset: async (name: string) => {
      this.sidekickCalls.push(["adoptPreset", name]);
      this.sidekickPresets = this.sidekickPresets.map((p) => (p.name === name ? { ...p, adopted: true } : p));
    },
    pickFiles: async () => {
      this.sidekickCalls.push(["pickFiles"]);
      return this.sidekickPicked.length ? { token: FAKE_PICK_TOKEN, files: [...this.sidekickPicked] } : null;
    },
    importDraft: async (input: SidekickImportInput): Promise<SidekickImportResult> => {
      this.sidekickCalls.push(["importDraft", input]);
      return this.sidekickImport ?? { ok: false, reason: "failed" };
    },
    checkOriginal: async (id: string): Promise<SidekickOriginal> => {
      this.sidekickCalls.push(["checkOriginal", id]);
      return this.sidekickOriginal;
    },
    saveSidekick: async (def: SidekickDraftDef & { id?: string }, learned?: { text: string; level: "you" | "harness" }[]): Promise<SidekickInfo> => {
      this.sidekickCalls.push(["saveSidekick", def, learned]);
      if (this.sidekickSaveFails) throw new Error(this.sidekickSaveFails);
      const id = def.id ?? def.name.toLowerCase();
      const old = this.sidekickList.find((k) => k.id === id);
      const saved: SidekickView = { ...def, id, order: old?.order ?? this.sidekickList.length };
      this.sidekickList = old ? this.sidekickList.map((k) => (k.id === id ? saved : k)) : [...this.sidekickList, saved];
      return { id, name: def.name, mark: def.mark };
    },
    list: async () => structuredClone(this.sidekickList),
    remove: async (id: string) => {
      this.sidekickCalls.push(["remove", id]);
      if (this.sidekickList.length <= 1) return { ok: false, message: "Keep at least one sidekick" };
      this.sidekickList = this.sidekickList.filter((k) => k.id !== id);
      return { ok: true };
    },
    reorder: async (ids: string[]) => {
      this.sidekickCalls.push(["reorder", ids]);
      this.sidekickList = ids.flatMap((id, order) => this.sidekickList.filter((k) => k.id === id).map((k) => ({ ...k, order })));
    },
    scope: async (_scope: string) => {
      this.sidekickScopeReads++;
      return structuredClone(this.sidekickScope);
    },
    setScope: async (scope: string, sidekick: string, v: { on: boolean; purposeText?: string; places?: string[] }) => {
      this.sidekickCalls.push(["setScope", scope, sidekick, v]);
      if (this.sidekickScopeGate) await this.sidekickScopeGate;
      if (this.sidekickScopeFails) return { ok: false, message: this.sidekickScopeFails };
      this.sidekickScope = this.sidekickScope.map((k) => (k.id === sidekick ? { id: k.id, name: k.name, mark: k.mark, ...v } : k));
      return { ok: true };
    },
  };
  /** Settings › Mods: a no-op stub with no mods. */
  mods = {
    view: async (): Promise<ModsView> => ({ mods: [], problems: [] }),
    set: async (_id: string, _on: boolean): Promise<ModsView> => ({ mods: [], problems: [] }),
    reviewLocal: async (): Promise<{ review: ModReview; token: string } | { problem: string } | null> => null,
    addLocal: async (_token: string): Promise<ModsView> => ({ mods: [], problems: [] }),
    removeLocal: async (_id: string): Promise<ModsView> => ({ mods: [], problems: [] }),
    onChanged: (_fn: (v: ModsView) => void) => () => {},
    onReloaded: (_fn: (e: { id: string; version: number }) => void) => () => {},
    // Sidekick's, History's.
    call: (id: string, name: string, args?: unknown): Promise<unknown> => {
      if (id === "history-view") return this.historyModCall(name as never, args);
      const fn = id === "sidekick" && Object.hasOwn(this.sidekick, name) ? (this.sidekick as never)[name] : null;
      return fn ? (fn as (...a: unknown[]) => Promise<unknown>)(...(args as unknown[])) : Promise.reject(new Error(`No mod "${id}" channel "${name}"`));
    },
    on: (id: string, name: string, fn: (s: SidekickState) => void) => {
      if (id !== "sidekick" || name !== "state") return () => {};
      this.sidekickListeners.add(fn);
      return () => void this.sidekickListeners.delete(fn);
    },
  };
  /** What setupSteps.get answers; submit, complete and skip change it. */
  setupState: SetupStepsState = { steps: {}, blocking: [] };
  /** What setupSteps.values answers, by step id. */
  setupValues: Record<string, Record<string, unknown>> = {};
  /** Calls to setupSteps, in order: "get", "submit:<id>", "complete:<id>", "skip:<id>", "finish", "acknowledge". */
  setupCalls: string[] = [];
  /** What submit was sent, by step id. */
  setupSubmits: Record<string, Record<string, unknown>> = {};
  /** When set, submit, complete and skip answer it instead. */
  setupFailure: SetupStepResult | null = null;
  private setupStepListeners = new Set<(s: SetupStepsState) => void>();
  /** The main process sent the steps' state. */
  emitSetupSteps(state: SetupStepsState) {
    this.setupState = state;
    for (const l of this.setupStepListeners) l(state);
  }
  private markStep(id: string, status: "done" | "skipped"): SetupStepResult {
    if (this.setupFailure) return this.setupFailure;
    const blocking = status === "done" ? this.setupState.blocking.filter((b) => b !== id) : this.setupState.blocking;
    this.emitSetupSteps({ steps: { ...this.setupState.steps, [id]: status }, blocking });
    return { ok: true, state: this.setupState };
  }
  setupSteps = {
    get: async () => {
      this.setupCalls.push("get");
      return this.setupState;
    },
    values: async (id: string) => this.setupValues[id] ?? {},
    submit: async (id: string, value: Record<string, unknown>) => {
      this.setupCalls.push(`submit:${id}`);
      this.setupSubmits[id] = value;
      return this.markStep(id, "done");
    },
    complete: async (id: string) => {
      this.setupCalls.push(`complete:${id}`);
      return this.markStep(id, "done");
    },
    skip: async (id: string) => {
      this.setupCalls.push(`skip:${id}`);
      return this.markStep(id, "skipped");
    },
    finish: async () => {
      this.setupCalls.push("finish");
      return this.setupState;
    },
    acknowledge: async () => {
      this.setupCalls.push("acknowledge");
      return this.setupState;
    },
    onChange: (listener: (s: SetupStepsState) => void) => {
      this.setupStepListeners.add(listener);
      return () => {
        this.setupStepListeners.delete(listener);
      };
    },
  };
  /** The registry; `state.config.profile` is the active one. */
  profileList: ProfileView[] = [];
  /** Calls to profiles, in order: "create:<name>", "open:<id>", "edit:<name>", "archive:<id>", "unarchive:<id>", "delete:<id>". */
  profileCalls: string[] = [];
  /** When set, create, open and edit are refused with it. */
  profileRefusal: Exclude<ProfileResult, { ok: true }> | null = null;
  /** When set, create makes the profile but its switch fails (`failed` with `made`). */
  profileSwitchFails = false;
  private profileListeners = new Set<(s: ProfilesState) => void>();
  private profilesNow(): ProfilesState {
    return { active: this.state.config.profile ?? null, list: this.profileList };
  }
  private profileChanged(): ProfileResult {
    const s = this.profilesNow();
    for (const l of this.profileListeners) l(s);
    return { ok: true, state: this.state };
  }
  private setProfileArchived(id: string, archived: boolean): ProfileResult {
    this.profileCalls.push(`${archived ? "archive" : "unarchive"}:${id}`);
    if (id === this.state.config.profile) return { ok: false, reason: "active" };
    this.profileList = this.profileList.map((p) => (p.id === id ? { ...p, archived } : p));
    return this.profileChanged();
  }
  profiles = {
    get: async () => this.profilesNow(),
    create: async (values: Record<string, unknown>): Promise<ProfileResult> => {
      this.profileCalls.push(`create:${String(values.name)}`);
      if (!this.state.profiles) return { ok: false, reason: "not-ready" };
      if (this.profileRefusal) return this.profileRefusal;
      const title = String(values.name ?? "");
      const id = title
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-");
      const color = typeof values.color === "string" ? { color: values.color } : {};
      this.profileList = [...this.profileList, { id, title, ...color, createdAt: "2026-10-27T10:00:00.000Z", archived: false }];
      // The profile is made, but its switch fails: it is registered, not active, and the answer names it.
      if (this.profileSwitchFails) {
        this.profileChanged();
        return { ok: false, reason: "failed", made: id };
      }
      this.state = { ...this.state, config: { ...this.state.config, profile: id } };
      return this.profileChanged();
    },
    open: async (id: string): Promise<ProfileResult> => {
      this.profileCalls.push(`open:${id}`);
      if (this.profileRefusal) return this.profileRefusal;
      if (!this.profileList.some((p) => p.id === id && !p.archived)) return { ok: false, reason: "unknown" };
      this.state = { ...this.state, config: { ...this.state.config, profile: id } };
      return this.profileChanged();
    },
    // Like the main process: the form's fields come only from `values` (one left out is cleared); a blank name is refused.
    edit: async (values: Record<string, unknown>): Promise<ProfileResult> => {
      const id = this.state.config.profile;
      this.profileCalls.push(`edit:${String(values.name)}`);
      if (!this.state.profiles || id === undefined) return { ok: false, reason: "not-ready" };
      if (this.profileRefusal) return this.profileRefusal;
      const title = typeof values.name === "string" ? values.name.trim() : "";
      if (!title) return { ok: false, reason: "invalid", errors: [{ path: "name", message: "Enter a name" }] };
      const asked = this.state.profiles.form.fields.map((f) => f.name);
      const stored = (this.records.profile ?? []).at(-1) ?? {};
      const kept = Object.fromEntries(Object.entries(stored).filter(([k]) => !asked.includes(k)));
      const given = Object.fromEntries(Object.entries(values).filter(([k]) => asked.includes(k)));
      this.records.profile = [...(this.records.profile ?? []), { ...kept, ...given, name: title }];
      this.profileList = this.profileList.map((p) => (p.id === id ? { ...p, title } : p));
      return this.profileChanged();
    },
    archive: async (id: string) => this.setProfileArchived(id, true),
    unarchive: async (id: string) => this.setProfileArchived(id, false),
    delete: async (id: string): Promise<ProfileResult> => {
      this.profileCalls.push(`delete:${id}`);
      if (id === this.state.config.profile) return { ok: false, reason: "active" };
      this.profileList = this.profileList.filter((p) => p.id !== id);
      return this.profileChanged();
    },
    onChange: (listener: (s: ProfilesState) => void) => {
      this.profileListeners.add(listener);
      return () => {
        this.profileListeners.delete(listener);
      };
    },
  };

  /**
   * Calls to material, in order: "add:<scope>", "link:<scope>:<url>", "confirm:<id>", "grounding:<mode>", "retry:<id>",
   * "decide:<id>:<fragment or ->:<choice>", "remove:<id>", "open:<id>".
   */
  materialCalls: string[] = [];
  materialViews: Record<string, MaterialView> = {};
  /** The choices `confirm` got, in order. */
  materialChoices: unknown[] = [];
  /** What `add` and `addLink` answer; an Error rejects. */
  materialAddResult: MaterialAddResult | Error = { ok: true, added: [], refused: [] };
  /** What `confirm` answers; an Error rejects. */
  materialConfirmResult: MaterialResult | Error = { ok: true };
  /** What `decide` answers; an Error rejects. */
  materialDecideResult: MaterialResult | Error = { ok: true };
  /** What `remove` answers; an Error rejects. */
  materialRemoveResult: MaterialResult | Error = { ok: true };
  /** What `cite` answers per fragment id; absent: no such fragment. */
  citeLabels: Record<string, string> = {};
  /** The scope of every citation lookup, in order. */
  citeScopes: string[] = [];
  private materialListeners = new Set<(v: MaterialView) => void>();
  /** Pushes a view as the main process would. */
  pushMaterial(view: MaterialView) {
    this.materialViews[view.scope] = view;
    for (const l of this.materialListeners) l(view);
  }
  material = {
    list: async (scope: string) => (Object.hasOwn(this.materialViews, scope) ? this.materialViews[scope] : null),
    add: async (scope: string) => {
      this.materialCalls.push(`add:${scope}`);
      if (this.materialAddResult instanceof Error) throw this.materialAddResult;
      return this.materialAddResult;
    },
    addLink: async (scope: string, url: string) => {
      this.materialCalls.push(`link:${scope}:${url}`);
      if (this.materialAddResult instanceof Error) throw this.materialAddResult;
      return this.materialAddResult;
    },
    confirm: async (_scope: string, id: string, choice: unknown) => {
      this.materialCalls.push(`confirm:${id}`);
      this.materialChoices.push(choice);
      if (this.materialConfirmResult instanceof Error) throw this.materialConfirmResult;
      return this.materialConfirmResult;
    },
    setGrounding: async (_scope: string, mode: "strict" | "mixed") => {
      this.materialCalls.push(`grounding:${mode}`);
      return { ok: true as const };
    },
    retry: async (_scope: string, id: string) => {
      this.materialCalls.push(`retry:${id}`);
      return { ok: true as const };
    },
    decide: async (_scope: string, id: string, fragment: string | null, choice: MaterialChoice) => {
      this.materialCalls.push(`decide:${id}:${fragment ?? "-"}:${choice}`);
      if (this.materialDecideResult instanceof Error) throw this.materialDecideResult;
      return this.materialDecideResult;
    },
    remove: async (_scope: string, id: string): Promise<MaterialResult> => {
      this.materialCalls.push(`remove:${id}`);
      if (this.materialRemoveResult instanceof Error) throw this.materialRemoveResult;
      return this.materialRemoveResult;
    },
    open: async (_scope: string, id: string) => {
      this.materialCalls.push(`open:${id}`);
      return { ok: true as const };
    },
    cite: async (scope: string, id: string) => {
      this.citeScopes.push(scope);
      return Object.hasOwn(this.citeLabels, id) ? { label: this.citeLabels[id] } : null;
    },
    onChange: (l: (v: MaterialView) => void) => {
      this.materialListeners.add(l);
      return () => {
        this.materialListeners.delete(l);
      };
    },
  };

  /** What plugins.get and rescan answer: null (a main without plugins) unless a test sets it. */
  pluginsView: PluginsView | null = null;
  /** What plugins.detail answers per id; absent: null. */
  pluginDetails: Record<string, PluginDetail> = {};
  /** What attention.get answers: null unless a test sets it. */
  attentionView: AttentionView | null = null;
  /** What the change calls answer (setOn, add, approve…), in order; then `{ ok: false, message: "No plugins" }`. */
  pluginResults: PluginResult[] = [];
  /** What plugins.pick answers. */
  pluginPick: PluginPick = { ok: false, cancelled: true };
  /** What plugins.test answers. */
  pluginTests: PluginTestResult[] = [];
  /** What the plugins and attention namespaces were asked, in order (reads are not recorded). */
  readonly pluginCalls: unknown[][] = [];
  /** What plugins.surface answers (part 2); emitSurface sets it and tells the listeners. */
  surfaceView: PluginSurfaceView = { panels: [], chips: [], reloads: {} };
  /** How plugins.panel answers; a test sets it. Every call is recorded in pluginCalls either way. */
  panelAnswers: (plugin: string, panel: string, call: PanelCall, args: unknown) => PanelAnswer | Promise<PanelAnswer> = () => ({ ok: false, error: "Not running" });
  /** What attention.open answers. */
  attentionTarget: AttentionTarget = { kind: "none" };
  private pluginsListeners = new Set<(v: PluginsView) => void>();
  private attentionListeners = new Set<(v: AttentionView) => void>();
  private surfaceListeners = new Set<(v: PluginSurfaceView) => void>();
  private pluginDataListeners = new Set<(v: PluginDataChange) => void>();
  emitSurface(view: PluginSurfaceView) {
    this.surfaceView = view;
    for (const l of this.surfaceListeners) l(view);
  }
  emitPluginData(change: PluginDataChange) {
    for (const l of this.pluginDataListeners) l(change);
  }
  /** How many onPluginData listeners are subscribed (a frame unsubscribes on unmount). */
  get pluginDataListenerCount(): number {
    return this.pluginDataListeners.size;
  }
  emitPlugins(view: PluginsView) {
    this.pluginsView = view;
    for (const l of this.pluginsListeners) l(view);
  }
  emitAttention(view: AttentionView) {
    this.attentionView = view;
    for (const l of this.attentionListeners) l(view);
  }
  private pluginChange(...call: unknown[]): Promise<PluginResult> {
    this.pluginCalls.push(call);
    return Promise.resolve(this.pluginResults.shift() ?? { ok: false, message: "No plugins" });
  }
  plugins = {
    get: async () => this.pluginsView,
    rescan: async () => {
      this.pluginCalls.push(["rescan"]);
      return this.pluginsView;
    },
    setOn: (id: string, on: boolean) => this.pluginChange("setOn", id, on),
    pick: async () => {
      this.pluginCalls.push(["pick"]);
      return this.pluginPick;
    },
    add: (token: string) => this.pluginChange("add", token),
    approve: (id: string, distHash: string) => this.pluginChange("approve", id, distHash),
    remove: (id: string) => this.pluginChange("remove", id),
    detail: async (id: string) => (Object.hasOwn(this.pluginDetails, id) ? this.pluginDetails[id] : null),
    setSetting: (id: string, field: string, value: unknown) => this.pluginChange("setSetting", id, field, value),
    resetSettings: (id: string) => this.pluginChange("resetSettings", id),
    setWorkHours: (id: string, wh: PluginWorkHours) => this.pluginChange("setWorkHours", id, wh),
    setSecret: (id: string, secret: string, value: string) => this.pluginChange("setSecret", id, secret, value),
    deleteSecret: (id: string, secret: string) => this.pluginChange("deleteSecret", id, secret),
    setNotify: (id: string, on: boolean) => this.pluginChange("setNotify", id, on),
    test: async (id: string) => {
      this.pluginCalls.push(["test", id]);
      return this.pluginTests;
    },
    refresh: (id: string, source: string) => this.pluginChange("refresh", id, source),
    onChange: (l: (v: PluginsView) => void) => {
      this.pluginsListeners.add(l);
      return () => {
        this.pluginsListeners.delete(l);
      };
    },
    surface: async () => this.surfaceView,
    panel: async (plugin: string, panel: string, call: PanelCall, args?: unknown) => {
      this.pluginCalls.push(["panel", plugin, panel, call, args]);
      return this.panelAnswers(plugin, panel, call, args);
    },
    startPrepared: (token: string) => this.pluginChange("startPrepared", token),
    cancelPrepared: async (token: string) => {
      this.pluginCalls.push(["cancelPrepared", token]);
    },
    onSurface: (l: (v: PluginSurfaceView) => void) => {
      this.surfaceListeners.add(l);
      return () => {
        this.surfaceListeners.delete(l);
      };
    },
    onPluginData: (l: (v: PluginDataChange) => void) => {
      this.pluginDataListeners.add(l);
      return () => {
        this.pluginDataListeners.delete(l);
      };
    },
  };
  attention = {
    get: async () => this.attentionView,
    dismiss: async (plugin: string, key: string) => {
      this.pluginCalls.push(["attention.dismiss", plugin, key]);
    },
    read: async (plugin?: string, key?: string) => {
      this.pluginCalls.push(["attention.read", plugin, key]);
    },
    open: async (plugin: string, key: string) => {
      this.pluginCalls.push(["attention.open", plugin, key]);
      return this.attentionTarget;
    },
    onChange: (l: (v: AttentionView) => void) => {
      this.attentionListeners.add(l);
      return () => {
        this.attentionListeners.delete(l);
      };
    },
  };

  /** The secrets mod's calls (`connectionsApi`; tools spec §9): the declared secrets and which are set; values are never kept. */
  connectionsDeclared: { id: string; label: string; help?: string }[] = [];
  connectionsSet = new Set<string>();
  /** What connections was asked to do, in order, without values: ["set", id], ["delete", id], ["test", id]. */
  connectionsCalls: ["set" | "delete" | "test", string][] = [];
  /** Test connection (slice 2): what each key's test answers (by id); a key absent here has no test (D0). */
  connectionsTests: Record<string, ConnectionResult> = {};
  /** The last test per key, as main keeps it (cleared by set and delete). */
  connectionsLastTest: Record<string, ConnectionLastTest> = {};
  private connectionsListeners = new Set<(v: ConnectionsView) => void>();
  private connectionsView(): ConnectionsView {
    return {
      connections: this.connectionsDeclared.map(({ id, label, help }) => ({
        id,
        label,
        ...(help ? { help } : {}),
        set: this.connectionsSet.has(id),
        ...(Object.hasOwn(this.connectionsTests, id) ? { test: true as const } : {}),
        ...(Object.hasOwn(this.connectionsTests, id) && Object.hasOwn(this.connectionsLastTest, id) ? { lastTest: this.connectionsLastTest[id] } : {}),
      })),
    };
  }
  private connectionsTest(id: string): ConnectionResult {
    this.connectionsCalls.push(["test", id]);
    if (typeof id !== "string" || !/^[a-z][a-z0-9_-]{0,39}$/.test(id)) return { ok: false, message: "Invalid request" };
    if (!this.connectionsDeclared.some((s) => s.id === id)) return { ok: false, message: "This harness declares no such key" };
    if (!Object.hasOwn(this.connectionsTests, id)) return { ok: false, message: "This key has no test" };
    const answer = this.connectionsTests[id];
    this.connectionsLastTest[id] = { at: new Date().toISOString(), ok: answer.ok, ...(answer.ok ? {} : { message: answer.message }) };
    const view = this.connectionsView();
    for (const l of this.connectionsListeners) l(view);
    return answer;
  }
  /** Main's checks in order, with its texts: the IPC's id pattern, the controller's declared ids, the store's value rules. */
  private connectionsChange(op: "set" | "delete", id: string, value?: string): ConnectionResult {
    this.connectionsCalls.push([op, id]);
    if (typeof id !== "string" || !/^[a-z][a-z0-9_-]{0,39}$/.test(id)) return { ok: false, message: "Invalid request" };
    if (op === "set" && typeof value !== "string") return { ok: false, message: "Invalid request" };
    if (!this.connectionsDeclared.some((s) => s.id === id)) return { ok: false, message: "This harness declares no such key" };
    if (op === "set") {
      const v = value!.trim();
      if (v.length < 8) return { ok: false, message: "A key is at least 8 characters" };
      if (v.length > 8192) return { ok: false, message: "A key is at most 8192 characters" };
      if (/[\u0000-\u001f\u007f]/.test(v)) return { ok: false, message: "A key is one line" };
      this.connectionsSet.add(id);
    } else this.connectionsSet.delete(id);
    delete this.connectionsLastTest[id];
    const view = this.connectionsView();
    for (const l of this.connectionsListeners) l(view);
    return { ok: true };
  }
  connections = {
    get: async (): Promise<ConnectionsView | null> => this.connectionsView(),
    set: async (id: string, value: string) => this.connectionsChange("set", id, value),
    delete: async (id: string) => this.connectionsChange("delete", id),
    test: async (id: string) => this.connectionsTest(id),
    onChange: (l: (v: ConnectionsView) => void) => {
      this.connectionsListeners.add(l);
      return () => {
        this.connectionsListeners.delete(l);
      };
    },
  };

  /** client.tools (tools spec §5): what each call answers (by tool id), the calls made, and the traces by task or run id. */
  toolAnswers: Record<string, ToolCallResult> = {};
  toolCalls: { id: string; args: unknown }[] = [];
  toolTraces: Record<string, ToolCallView[]> = {};
  private toolsListeners = new Set<(info: ToolsInfo) => void>();
  /** Main pushes new tools info (the host went off). */
  toolsChanged(info: ToolsInfo): void {
    this.state.tools = info;
    for (const l of [...this.toolsListeners]) l(info);
  }
  tools = {
    call: async (id: string, args?: unknown): Promise<ToolCallResult> => {
      this.toolCalls.push({ id, args });
      return Object.hasOwn(this.toolAnswers, id) ? this.toolAnswers[id]! : { ok: false, error: `Unknown tool "${id}"` };
    },
    trace: async (id: string): Promise<ToolCallView[]> => (Object.hasOwn(this.toolTraces, id) ? this.toolTraces[id]! : []),
    onChange: (listener: (info: ToolsInfo) => void) => {
      this.toolsListeners.add(listener);
      return () => void this.toolsListeners.delete(listener);
    },
  };

  /** The language mod's calls as its ui sees them (`languageApi`): state()'s answer, calls made, listeners. */
  languageState: LanguageState = { language: "en", cached: [], missing: 0, canTranslate: true, engineName: "Claude Code", run: null };
  languageStrings: Record<string, GeneratedStrings> = {};
  languageCalls: { op: string; args: unknown[] }[] = [];
  chooseAnswer: LanguageChoose | null = null;
  translateAnswer: LanguageStart = { ok: true };
  /** Holds state() and strings() answers until it resolves (to test late answers). */
  languageGate: Promise<void> | null = null;
  languageListeners = new Set<(s: LanguageState) => void>();
  pushLanguage(s: Partial<LanguageState>) {
    this.languageState = { ...this.languageState, ...s };
    for (const l of this.languageListeners) l(this.languageState);
  }
  language: LanguageApi = {
    state: async (harness) => {
      this.languageCalls.push({ op: "state", args: [harness] });
      const answer = this.languageState;
      if (this.languageGate) await this.languageGate;
      return answer;
    },
    choose: async (tag, harness) => {
      this.languageCalls.push({ op: "choose", args: [tag, harness] });
      if (this.chooseAnswer) return this.chooseAnswer;
      const complete = tag === "en" || this.languageState.cached.some((c) => c.tag === tag && c.complete);
      if (!complete) return { ok: false, reason: "needs-translation" };
      this.languageState = { ...this.languageState, language: tag };
      return { ok: true, language: tag, strings: this.languageStrings[tag] ?? {} };
    },
    translate: async (tag, harness) => {
      this.languageCalls.push({ op: "translate", args: [tag, harness] });
      return this.translateAnswer;
    },
    cancel: async () => {
      this.languageCalls.push({ op: "cancel", args: [] });
      return { ok: true };
    },
    strings: async (tag, harness) => {
      this.languageCalls.push({ op: "strings", args: [tag, harness] });
      const answer = this.languageStrings[tag] ?? {};
      if (this.languageGate) await this.languageGate;
      return answer;
    },
    onChange: (l) => {
      this.languageListeners.add(l);
      return () => {
        this.languageListeners.delete(l);
      };
    },
  };
}
