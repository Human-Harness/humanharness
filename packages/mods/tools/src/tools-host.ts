import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { type ActionLike, type HarnessSecret, type JobStep, type PermissionsOverride, type ToolsManifest, narrowPermissions } from "@humanharness/harness-sdk";
import { hideSecrets } from "@humanharness/harness-sdk/plugin-fixtures";
import type { Event, ToolCallView } from "@humanharness/runtime";
import type { ToolsInfo } from "@humanharness/protocol";
import type { AttentionStore, HistoryTrailer } from "@humanharness/workspace";
import { PREPARE_FAILED, isJobSlot } from "@humanharness/mod-sdk/core";
// The shell's types only: nothing of it is built into the mod, which is handed its code (shell-code.ts).
import type { BrokerDataOp } from "../../../shell/src/main/broker/broker";
import type { ToolDataCall } from "../../../shell/src/main/data-requests";
import type { runFile } from "../../../shell/src/main/plugin-exec";
import type { SecretStore } from "../../../shell/src/main/secrets/secret-store";
import type { UsageRecord } from "../../../shell/src/main/usage-log";
import { expectsMisses } from "./expects";
import { type StepRegistry, runToolStep } from "./pre-steps";
import { type PreparedTask, prepareTask } from "./prepare-task";
import { shellCode } from "./shell-code";
import { type JobLimits, TOOL_BROKER_LIMITS, ToolBroker } from "./tool-broker";
import { recordedToolTransport, readToolRecordings } from "./recorded-transport";
import { toolFiles } from "./tool-files";
import type { ToolHost } from "./tool-host";
import { LOG_CHARS, TRACE_CUT, type ToolAnswer, type ToolCall, ToolRegistry } from "./tool-registry";
import { NOTE_CHARS, ToolTrace, type TraceEntry } from "./tool-trace";
import { type ToolsState, readToolsJson } from "./tools-json";

/**
 * The harness's tools in the app (tools spec §4, §5; Decisions 3, 7, 9, 14): built in index.ts only when the harness
 * declares `tools` (D0). It reads `dist/tools.json` once at start, starts the host window, and builds the registry with
 * one broker per tool, the trace of the base in use, and the person-side data path as the tool. Three ways in:
 * - the agent, through the core `tools` MCP server (`workspaceOptions().request`): the caller comes from the asking
 *   slot, never from the request (a task's slot: that task, its scope and phase; a job's slot: the job and its run,
 *   whatever the job runs), and an `agent: "none"` tool is unknown to it (T7);
 * - the harness UI (`uiCall`): caller "ui", the open scope, no task (T9, Decision 14);
 * - `trace(id)`: a task's or a job run's calls, as the chat's folded lines show them.
 * A pre-step's calls (caller "pre") are never emitted live: its start's first turn shows them. It also runs an
 * action's pre-steps and checks a part's `expects` (`prepare`, `phaseEnded`).
 * A tool's data write carries the calling task's history trailer plus `Tool: <id>`.
 */

/** The only text a failure outside the registry's own answers reaches the agent or the UI with. */
export const TOOL_BROKE = "Something went wrong running the tool";
const INVALID = "Invalid request";
const NO_TASK = "No task is running in this session";
/** `ToolCallView.args` and `.result` are cut here (the trace keeps 2 KB already). */
const VIEW_CUT = TRACE_CUT;

/**
 * The Attention item of tools off after repeated crashes (Decision 7), origin `{ kind: "tool", id: <harness id> }`. The
 * title is the window's `tools.off` line (main has no i18n).
 */
export const TOOLS_OFF_ITEM = { key: "off", severity: "action", title: "Tools are off after repeated crashes. Restart the app to turn them on." } as const;

/** The harness as the tools need it. */
export interface ToolsHarness extends ToolsManifest {
  id: string;
  root: string;
  secrets?: readonly HarnessSecret[];
  /**
   * Each job's `permissions` (only narrowing the harness's): a job run's tool calls stay inside them. A recipe's `steps`
   * are typed too, so a harness built for the host never drops them on the way to the tools.json checks.
   */
  jobs?: Record<string, { permissions?: PermissionsOverride; steps?: JobStep[] }>;
  /** The actions' pre-steps and their phases' `expects` (tools spec §6); the label names a part in a miss note. */
  actions?: Record<string, Omit<ActionLike, "phases"> & { phases?: { id: string; label?: string; expects?: string[] }[] }>;
}

/** The task a slot runs now, with its history trailer (the scope and phase of its commits). */
export interface SlotTask {
  id: string;
  scope: string;
  trailer?: HistoryTrailer;
}

export interface ToolsHostDeps {
  harness: ToolsHarness;
  /** The base the app works in now (null before setup): the trace and `ctx.files` follow it. */
  base(): Promise<string | null>;
  /** The base's reference folders, for `ctx.files` (`refs/<id>/…`). */
  references(): Promise<{ id: string; path: string }[]>;
  /** The app's data folder: the catalogue file and the tools' exec folder go under it. */
  userData: string;
  /** Read at every fetch that names a key, and to hide the keys in errors, results and the trace. */
  store: Pick<SecretStore, "harnessValues">;
  /** `toolDataRequests` (the person's path as the tool, in the person's write queue). */
  data(request: unknown, call: ToolDataCall): Promise<unknown>;
  /** As plugins: the login PATH's binaries and runner; only PATH, HOME and LANG of `env` are kept (B7, Decision 6). */
  exec: { resolve(cmd: string): Promise<string | null>; run: typeof runFile; env(): Promise<Record<string, string>> };
  fetch: typeof fetch;
  /** Public addresses only (`isPublicHost`). */
  allowHost(hostname: string): Promise<boolean>;
  /** The sandbox host (`ToolHost`), built by index.ts with Electron. */
  host: Pick<ToolHost, "start" | "stop" | "call" | "off">;
  /** The scope the window has open (null: none): the UI's calls run there. */
  openScope(): Promise<string | null>;
  /** The task the slot `key` runs now (null: none). */
  slotTask(key: string): Promise<SlotTask | null>;
  /** The job run whose slot is `key` (null: none), with its history trailer. */
  jobRun(key: string): { id: string; job?: string; scope: string; trailer?: HistoryTrailer } | null;
  /** A runtime event for task `task`'s chat (the folded line, Task 11). */
  emitToTask(task: string, event: Event): void;
  /** The built `tools-server.js` (app); absent: the TS source (dev). */
  serverEntry?: string;
  /**
   * The current base's Attention store, only in board or single mode (the shared store; absent: none, D0):
   * tools off after repeated crashes raise TOOLS_OFF_ITEM there, and a start with tools on resolves one left behind.
   * `create`: the inbox's key may be made.
   */
  attention?(create: boolean): Promise<Pick<AttentionStore, "raise" | "resolve"> | null>;
  /** `info()` changed: once started, and when the host goes off after repeated crashes (the window's top line, Task 11). */
  changed?(): void;
  /**
   * Mock mode (`dev --mock`, tools spec §12, Decision 10; absent: the real transport, D0): the tools run for real, but
   * each one's `ctx.fetch` and `ctx.exec` answer only from `<dir>/<tool>/*.json` ("Not recorded: <target>" otherwise),
   * read once per tool per start; no command is looked up and no host name resolved; every key is `fixture-<id>` and
   * the key store is never read (A2, A7).
   */
  mock?: { dir: string };
  /** Appends a `pre` or `expects-miss` row to the base's usage.jsonl (tools spec §6). Absent: no row. */
  usage?(record: UsageRecord): Promise<void>;
  /** The engine in use, for those rows. */
  engine?(): Promise<string>;
  /** The harness has scopes: the rows and a pre-step's history trailer name the task's scope only then (D2). */
  scoped?(): boolean;
  log(message: string, err?: unknown): void;
}

/** What `createWorkspace` takes for the `tools` server. */
export interface ToolsWorkspaceOptions {
  catalogue: string;
  request: (request: unknown, slot: { key: string }) => Promise<unknown>;
  entry?: string;
}

export interface ToolsHost {
  /** Reads tools.json, writes the catalogue, prunes the trace, starts the host. Once; later calls wait for the first. */
  start(): Promise<void>;
  stop(): void;
  registry: ToolRegistry;
  /** The `tools` server's options: only with an `agent: "call"` tool and tools on (else none: no server). */
  workspaceOptions(): Promise<ToolsWorkspaceOptions | undefined>;
  /** One call from the harness UI. */
  uiCall(id: string, args: unknown): Promise<ToolAnswer>;
  /** A task's or job run's calls, oldest first. */
  trace(id: string): Promise<ToolCallView[]>;
  info(): ToolsInfo;
  /** Runs whose call trailer is kept (tests: each is dropped when its call ends). */
  openRuns(): number;
  /** Each built tool's description, for a pre-step's section; none with tools off. Waits for the start. */
  descriptions(): Promise<Record<string, string>>;
  /**
   * Runs `fn` (a recipe run's tool steps, tools spec §7.1) with a job run's history trailer on its calls, as an agent
   * job call runs: a tool's data write is committed under the run.
   */
  withRunTrailer<T>(trailer: HistoryTrailer, fn: () => Promise<T>): Promise<T>;
  /** An action's pre-steps for a new task (tools spec §6): TaskDeps.prepare. Never throws. */
  prepare(o: { action: string; scope: string; task: string; phase?: string }): Promise<PreparedTask>;
  /** The task left part `phase`: its `expects` checked (tools spec §6.1): TaskDeps.phaseEnded. */
  phaseEnded(o: { task: string; action: string; scope: string; phase: string }): Promise<void>;
}

/** What the tools mod gives the app's other parts (`ctx.provide`): the running registry and what goes with it. */
export interface ToolsService {
  registry: ToolRegistry;
  meta: ToolRegistry["meta"];
  descriptions: ToolsHost["descriptions"];
  withRunTrailer: ToolsHost["withRunTrailer"];
  jobLimits: typeof jobLimits;
  runToolStep: typeof runToolStep;
  lastCallOf: typeof lastCallOf;
}

export function toolsService(host: ToolsHost): ToolsService {
  const { registry } = host;
  return { registry, meta: (id) => registry.meta(id), descriptions: () => host.descriptions(), withRunTrailer: (trailer, fn) => host.withRunTrailer(trailer, fn), jobLimits, lastCallOf, runToolStep };
}

/** A recipe run's last call (its line, tools spec §7.4), never a trace note: an AI round's "AI step: …" would give "step_output: AI step…". */
export function lastCallOf(trace: readonly ToolCallView[]): { tool: string; resultSummary: string } | null {
  const last = [...trace].reverse().find((e) => e.note === undefined);
  return last ? { tool: last.tool, resultSummary: last.summary } : null;
}

/**
 * What a tool called from job `job`'s run may reach: the harness's permissions narrowed by the job's (as its slot,
 * `narrowPermissions`). Fails closed: a job the harness doesn't declare reaches neither the web nor commands.
 */
export function jobLimits(h: Pick<ToolsHarness, "permissions" | "jobs">, job: string | undefined): JobLimits {
  const declared = job !== undefined && h.jobs !== undefined && Object.hasOwn(h.jobs, job) ? h.jobs[job] : undefined;
  if (!declared) return { job: job ?? "(unknown)", web: false, exec: false };
  const p = narrowPermissions(h.permissions, declared.permissions);
  return { job: job!, web: p.web, exec: p.exec };
}

/** B7 for tools (Decision 6): a command sees PATH, HOME and LANG of `env` and TERM=dumb, nothing else. */
export function toolExecEnv(env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { TERM: "dumb" };
  for (const k of ["PATH", "HOME", "LANG"]) if (Object.hasOwn(env, k) && typeof env[k] === "string") out[k] = env[k];
  return out;
}

/**
 * The task `manager` runs now with its trailer (index.ts's `slotTask`). The two are read a moment apart: a trailer of
 * another task (the open task changed in between) is never taken as this one's.
 */
export async function slotTaskOf(
  manager: { runningTask(): Promise<{ id: string; scope: string } | null>; trailerNow(): Promise<HistoryTrailer | undefined> } | undefined,
): Promise<SlotTask | null> {
  if (!manager) return null;
  const [task, trailer] = await Promise.all([manager.runningTask(), manager.trailerNow()]);
  return task ? { id: task.id, scope: task.scope, ...(trailer && trailer.task === task.id ? { trailer } : {}) } : null;
}

/** The first `n` code points of `s`. */
const upTo = (s: string, n: number) => [...s].slice(0, n).join("");

/** A traced value as the folded line shows it: its text when it was cut, else its JSON, at most 2 KB. */
function shown(v: unknown): string {
  if (typeof v === "object" && v !== null && (v as { cut?: unknown }).cut === true && typeof (v as { text?: unknown }).text === "string") {
    return upTo((v as { text: string }).text, VIEW_CUT);
  }
  let text: string;
  try {
    text = JSON.stringify(v) ?? "null";
  } catch {
    text = "(not JSON)";
  }
  return upTo(text, VIEW_CUT);
}

/** A trace entry as the chat's folded line shows it (tools spec §8.2). */
export function toolCallView(e: TraceEntry): ToolCallView {
  return {
    tool: e.tool,
    caller: e.caller,
    ok: e.ok,
    ms: e.ms,
    summary: e.resultSummary,
    ...(e.error !== undefined ? { error: e.error } : {}),
    args: shown(e.args),
    ...(e.ok && e.result !== undefined ? { result: shown(e.result) } : {}),
    accesses: e.accesses.map((a) => ({ kind: a.kind, target: a.target, allowed: a.allowed })),
    ...logsView(e.logs),
    ...(typeof e.note === "string" ? { note: upTo(e.note, NOTE_CHARS) } : {}),
    at: e.at,
  };
}

const LEVELS = new Set(["info", "warn", "error"]);

/** A trace entry's `ctx.log` lines as the line shows them (the file is read unchecked): well-formed ones, at most 20 of 300. */
function logsView(raw: unknown): Pick<ToolCallView, "logs"> {
  if (!Array.isArray(raw)) return {};
  const logs = (raw as unknown[])
    .filter((l): l is { level: "info" | "warn" | "error"; message: string } => {
      const v = l as { level?: unknown; message?: unknown } | null;
      return typeof v === "object" && v !== null && typeof v.level === "string" && LEVELS.has(v.level) && typeof v.message === "string";
    })
    .slice(0, TOOL_BROKER_LIMITS.logs)
    .map((l) => ({ level: l.level, message: upTo(l.message, LOG_CHARS) }));
  return logs.length > 0 ? { logs } : {};
}

/** The broker's data op as the person path's request (`query` flat). */
function dataRequest(op: BrokerDataOp): unknown {
  if (op.op === "query") return { op: "query", collection: op.collection, ...op.query };
  if (op.op === "replaceAll") throw new Error("Unknown call");
  return op;
}

/** What an action's pre-steps and a part's `expects` run over (tools spec §6, §6.1). */
export interface PrepDeps extends Pick<ToolsHostDeps, "base" | "usage" | "engine" | "scoped" | "log"> {
  harness: Pick<ToolsHarness, "actions">;
  registry: Pick<ToolRegistry, "call" | "meta" | "note">;
  withRunTrailer<T>(trailer: HistoryTrailer, fn: () => Promise<T>): Promise<T>;
  descriptions(): Promise<Record<string, string>>;
}

export function toolsPrep(d: PrepDeps): Pick<ToolsHost, "prepare" | "phaseEnded"> {
  const h = d.harness;
  /** A task's trace in the current base, read only: the host that runs the tools prunes it. */
  const read = async (id: string): Promise<TraceEntry[]> => {
    const base = await d.base();
    return base ? new ToolTrace({ base, log: d.log }).read(id) : [];
  };
  const preCalls = async (task: string) => (await read(task)).filter((e) => e.caller === "pre");

  const actionOf = (id: string) => (h.actions && Object.hasOwn(h.actions, id) ? h.actions[id] : undefined);
  const scoped = () => d.scoped?.() ?? false;

  /** The usage row, logged when it can't be written (a row never stops a start or a move). */
  async function row(make: (engine: string) => UsageRecord): Promise<void> {
    if (!d.usage) return;
    try {
      await d.usage(make((await d.engine?.()) ?? ""));
    } catch (err) {
      d.log("Could not record a tools row in usage.jsonl", err);
    }
  }

  async function prepare(o: { action: string; scope: string; task: string; phase?: string }): Promise<PreparedTask> {
    const phase = o.phase !== undefined ? { phase: o.phase } : {};
    // The task's own trailer, as its commits will carry it: a pre-step's data write is the task's (plus `Tool:`).
    const trailer: HistoryTrailer = { task: o.task, action: o.action, ...(scoped() ? { scope: o.scope } : {}), ...phase };
    const views: ToolCallView[] = [];
    try {
      const before = await preCalls(o.task).then(
        (calls) => calls.length,
        () => 0,
      );
      // Shared with `humanharness run` (prepare-task.ts): steps, section, cut notes, the `pre` row.
      const answer = await prepareTask(o, {
        registry: d.registry,
        action: actionOf(o.action),
        scoped: scoped(),
        around: (run) => d.withRunTrailer(trailer, run),
        descriptions: () => d.descriptions(),
        row: (f) => row((engine) => shellCode().preRecord({ engine, ...f })),
        views,
      });
      // The pre calls (and their cut notes) as the trace has them: shown with the first turn, not live.
      views.push(
        ...(await preCalls(o.task).then(
          (calls) => calls.slice(before).map(toolCallView),
          (err: unknown) => (d.log("Could not read a tool trace", err), []),
        )),
      );
      return answer;
    } catch (err) {
      // Never the thrown text: it may hold a path or anything else (P5).
      d.log("Could not run the pre-steps", err);
      return { text: "", items: [], views: [], failed: PREPARE_FAILED };
    }
  }

  async function phaseEnded(o: { task: string; action: string; scope: string; phase: string }): Promise<void> {
    // The ids passed only: the task may be closed already (this runs after its end).
    const part = actionOf(o.action)?.phases?.find((p) => p.id === o.phase);
    const expects = part?.expects ?? [];
    if (expects.length === 0) return;
    const misses = expectsMisses(await read(o.task), { task: o.task, phase: o.phase, expects });
    for (const tool of misses) {
      await row((engine) => shellCode().expectsMissRecord({ engine, action: o.action, task: o.task, ...(scoped() ? { scope: o.scope } : {}), taskPhase: o.phase, tool }));
      // Reaches the chat as an agent call (Decision 12).
      await d.registry.note({ tool, caller: "agent", task: o.task, phase: o.phase, text: `Expected ${tool} in ${part?.label ?? o.phase}: not called` });
    }
  }

  return { prepare, phaseEnded };
}

export function createToolsHost(d: ToolsHostDeps): ToolsHost {
  const h = d.harness;
  const tools = h.tools ?? {};
  let state: ToolsState = { on: false, reason: "Tools are starting" };
  let started: Promise<void> | null = null;
  /** Stopped for good: a start still under way opens no window. */
  let stopped = false;
  let catalogue: string | null = null;
  let offRaised = false;
  const toolsOrigin = { kind: "tool" as const, id: h.id };
  const brokers = new Map<string, ToolBroker>();
  const traces = new Map<string, Promise<ToolTrace>>();
  /**
   * The calling task's trailer for the call in progress: set around each registry call and each `ctx` call, so the
   * tool's data write (reached through the host page, out of the registry's own chain) is committed under it.
   */
  const callTrailer = new AsyncLocalStorage<{ trailer?: HistoryTrailer }>();
  const trailers = new Map<string, HistoryTrailer | undefined>();
  const mock = d.mock;
  /** The keys: the store's, or in mock mode `fixture-<id>` without touching it (A7). */
  const store: Pick<SecretStore, "harnessValues"> = mock ? { harnessValues: async (ids) => Object.fromEntries(ids.map((id) => [id, `fixture-${id}`])) } : d.store;
  /**
   * Mock mode: each tool's recorded transport, made on its first access and kept for the host's life — a read that
   * failed too (its fetch and exec then fail with that error): files added to or fixed in mock/tools/ count from the
   * next start (end follow-up M17).
   */
  const recorded = new Map<string, Promise<ReturnType<typeof recordedToolTransport>>>();
  const recordedOf = (dir: string, tool: string) => {
    let t = recorded.get(tool);
    if (!t) {
      t = readToolRecordings(dir, tool, d.log).then(recordedToolTransport);
      recorded.set(tool, t);
    }
    return t;
  };

  /**
   * The trace of the current base. Each base is pruned once, before its trace is first used: the base at start, and
   * one reached later by a profile or folder switch (prune never throws and creates nothing).
   */
  const traceFor = async (): Promise<ToolTrace> => {
    const base = await d.base();
    if (!base) throw new Error("The app is not set up yet");
    let t = traces.get(base);
    if (!t) {
      const trace = new ToolTrace({ base, log: d.log });
      t = trace.prune().catch(() => undefined).then(() => trace);
      traces.set(base, t);
    }
    return t;
  };

  const secretValues = async (tool: string): Promise<string[]> => {
    if (!state.on || !Object.hasOwn(state.tools, tool)) return [];
    const ids = state.tools[tool]!.uses.secrets ?? [];
    return ids.length > 0 ? Object.values(await store.harnessValues(ids)) : [];
  };

  const brokerOf = (tool: string): ToolBroker => {
    let b = brokers.get(tool);
    if (b) return b;
    if (!state.on || !Object.hasOwn(state.tools, tool)) throw new Error(`Unknown tool "${tool}"`);
    b = new ToolBroker({
      harnessId: h.id,
      tool,
      meta: state.tools[tool]!,
      secrets: h.secrets ?? [],
      store,
      data: (op, ctx) => d.data(dataRequest(op), { scope: ctx.scope, tool: ctx.tool, ...withTrailer(callTrailer.getStore()?.trailer) }),
      files: async () => {
        const base = await d.base();
        if (!base) throw new Error("The app is not set up yet");
        return toolFiles({ base, references: await d.references() });
      },
      fetch: d.fetch,
      userData: d.userData,
      ...(mock
        ? {
            // As plugins' fixture mode: nothing is resolved or looked up, and only the recorded exchanges answer.
            allowHost: async () => true,
            exec: { resolve: async (cmd: string) => path.resolve(path.sep, "fixture", path.basename(cmd)), run: d.exec.run, env: async () => toolExecEnv({}) },
            transport: (id: string) => ({
              fetch: (async (input: string | URL | Request, init?: RequestInit) => (await recordedOf(mock.dir, id)).fetch(input, init)) as typeof fetch,
              run: (async (file, args, o) => (await recordedOf(mock.dir, id)).run(file, args, o)) as typeof runFile,
            }),
          }
        : { allowHost: d.allowHost, exec: { resolve: d.exec.resolve, run: d.exec.run, env: async () => toolExecEnv(await d.exec.env()) } }),
      // As plugins (B6): the stored keys hidden first, then cut. Main's log (`d.log`) adds the "[tools]" itself.
      log: async (level, message) => {
        const keys = await secretValues(tool).catch(() => []);
        d.log(`${tool}: ${level}: ${upTo(keys.length > 0 ? hideSecrets(message, keys) : message, shellCode().brokerChecks.BROKER_LIMITS.logChars)}`);
      },
    });
    brokers.set(tool, b);
    return b;
  };

  const registry = new ToolRegistry({
    json: async () => {
      await start();
      return state;
    },
    host: d.host,
    // The run's id is the host's call id: the trailer of the call that starts it is kept for its ctx calls.
    broker: (tool) => {
      const b = brokerOf(tool);
      return {
        startCall: (scope, limits, o) => {
          const run = o?.post ? b.startCall(scope, limits, o) : limits ? b.startCall(scope, limits) : b.startCall(scope);
          trailers.set(run.id, callTrailer.getStore()?.trailer);
          return run;
        },
        endCall: (id) => {
          trailers.delete(id);
          return b.endCall(id);
        },
      };
    },
    trace: { append: async (e) => (await traceFor()).append(e) },
    secretValues,
    called: (e) => {
      // A pre-step's call or note shows with its start's first turn (tools spec §8.2), never live.
      if (e.caller === "pre") return;
      if (e.task !== undefined) d.emitToTask(e.task, { type: "tool-call", call: toolCallView(e) });
    },
    log: d.log,
  });

  async function writeCatalogue(): Promise<void> {
    const dir = path.join(d.userData, "tools-catalogue");
    const file = path.join(dir, `${h.id}.json`);
    const list = state.on
      ? Object.entries(state.tools)
          .filter(([, m]) => m.agent === "call")
          .map(([name, m]) => ({ name, description: m.description, inputSchema: m.params }))
      : [];
    // Off, or no tool for the agent: no server, and no list an earlier start left behind.
    if (list.length === 0) return fs.rm(file, { force: true });
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(dir, `.${h.id}.${randomUUID()}.tmp`);
    await fs.writeFile(tmp, `${JSON.stringify(list)}\n`, { mode: 0o600 });
    await fs.rename(tmp, file);
    catalogue = file;
  }

  function start(): Promise<void> {
    started ??= (async () => {
      state = await readToolsJson(h.root, h, (m) => d.log(m));
      if (stopped) return;
      if (state.on) {
        const on = state;
        try {
          d.host.start({
            harnessId: h.id,
            dist: path.join(h.root, "dist"),
            ids: Object.keys(on.tools),
            // A ctx call goes to the broker of the tool main handed this call id to, under that call's trailer.
            channel: { ctx: (tool, callId, name, args) => callTrailer.run({ ...withTrailer(trailers.get(callId)) }, () => brokerOf(tool).call(callId, name, args)) },
            onCrash: (reason) => d.log(`The tools host crashed (${reason})`),
            onOff: (reason) => {
              d.log(`Tools are off: ${reason}`);
              changed();
              raiseOff();
            },
          });
        } catch (err) {
          // The host refuses a harness id it can't use as its URL's host (over 63 characters), or starts without its
          // page, script or preload: tools are off, with the reason logged once.
          const reason = `Tools are off: ${err instanceof Error ? err.message : String(err)}`;
          d.log(reason);
          state = { on: false, reason };
        }
      }
      // Tools are on again after a restart: the item an earlier run raised is over. Never makes the inbox's key.
      if (state.on && d.attention) {
        await d
          .attention(false)
          .then((store) => store?.resolve(toolsOrigin, TOOLS_OFF_ITEM.key))
          .catch((err: unknown) => d.log("Could not resolve the tools' Attention item", err));
      }
      await writeCatalogue().catch((err: unknown) => d.log("Could not write the tools catalogue", err));
      // Prunes the current base's trace (traceFor prunes each base once).
      await traceFor().catch(() => null);
      changed();
    })();
    return started;
  }

  /** Tools off after repeated crashes: the Attention item, once, when the app has a store. Never throws. */
  function raiseOff(): void {
    if (offRaised || !d.attention) return;
    offRaised = true;
    void Promise.resolve()
      .then(() => d.attention!(true))
      .then((store) => store?.raise(toolsOrigin, { ...TOOLS_OFF_ITEM }))
      .catch((err: unknown) => d.log("Could not raise the tools' Attention item", err));
  }

  /** Tells main the info changed; a throwing listener never breaks the start or the host. */
  function changed(): void {
    try {
      d.changed?.();
    } catch (err) {
      d.log("Could not tell the window the tools changed", err);
    }
  }

  /** The agent's request on slot `key`: the tool's result, or a throw whose message the agent reads as is. */
  async function agentCall(request: unknown, key: string): Promise<unknown> {
    if (typeof request !== "object" || request === null || Array.isArray(request)) throw new Safe(INVALID);
    const { tool, args } = request as { tool?: unknown; args?: unknown };
    if (typeof tool !== "string") throw new Safe(INVALID);
    let call: ToolCall;
    let trailer: HistoryTrailer | undefined;
    if (isJobSlot(key)) {
      const run = d.jobRun(key);
      if (!run) throw new Safe(NO_TASK);
      trailer = run.trailer;
      // The run's own permissions bound what its tools reach, whatever the job runs (jobs J2).
      call = { tool, args, caller: "agent", scope: run.scope, run: run.id, ...(run.job !== undefined ? { job: run.job } : {}), limits: jobLimits(h, run.job) };
    } else {
      const task = await d.slotTask(key);
      if (!task) throw new Safe(NO_TASK);
      trailer = task.trailer;
      call = { tool, args, caller: "agent", scope: task.scope, task: task.id, ...(trailer?.phase !== undefined ? { phase: trailer.phase } : {}) };
    }
    const answer = await callTrailer.run({ ...withTrailer(trailer) }, () => registry.call(call));
    // The registry's answer: its own texts, or the tool's error with the stored keys hidden.
    if (!answer.ok) throw new Safe(answer.error);
    return answer.result;
  }

  const withRunTrailer = <T>(trailer: HistoryTrailer, fn: () => Promise<T>): Promise<T> => callTrailer.run({ trailer }, fn);
  const descriptions = async (): Promise<Record<string, string>> => {
    await start();
    return state.on ? Object.fromEntries(Object.entries(state.tools).map(([id, m]) => [id, m.description])) : {};
  };

  return {
    start,
    withRunTrailer,
    descriptions,
    ...toolsPrep({ harness: h, base: () => d.base(), registry, withRunTrailer, descriptions, usage: d.usage, engine: d.engine, scoped: d.scoped, log: d.log }),
    stop: () => {
      stopped = true;
      for (const b of brokers.values()) b.killAll();
      d.host.stop();
    },
    registry,
    async workspaceOptions() {
      await start();
      if (!catalogue) return undefined;
      return {
        catalogue,
        // Only the registry's own answers reach the agent; anything else is the fixed text (no path, stack or key).
        request: async (request, slot) => {
          try {
            return await agentCall(request, slot.key);
          } catch (err) {
            if (err instanceof Safe) throw new Error(err.message);
            d.log("A tool call from the agent failed", err);
            throw new Error(TOOL_BROKE);
          }
        },
        ...(d.serverEntry ? { entry: d.serverEntry } : {}),
      };
    },
    async uiCall(id, args) {
      try {
        return await registry.call({ tool: id, args, caller: "ui", scope: await d.openScope() });
      } catch (err) {
        d.log("A tool call from the UI failed", err);
        return { ok: false, error: TOOL_BROKE };
      }
    },
    async trace(id) {
      try {
        return (await (await traceFor()).read(id)).map(toolCallView);
      } catch (err) {
        d.log("Could not read a tool trace", err);
        return [];
      }
    },
    openRuns: () => trailers.size,
    info() {
      const off = state.on ? d.host.off() : state.reason;
      return { ids: Object.keys(tools).sort(), ...(started && off !== null ? { off } : {}) };
    },
  };
}

const withTrailer = (t: HistoryTrailer | undefined) => (t ? { trailer: t } : {});

/** A message the agent may read as is: a fixed text, or the registry's (already hidden) answer. */
class Safe extends Error {}
