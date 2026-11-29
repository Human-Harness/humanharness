import "./shell-code";
import type { ToolCallView } from "@humanharness/protocol";
import type { HistoryTrailer } from "@humanharness/workspace";
import { type ToolsHost as RunningTools, type ToolsHostDeps as RunningDeps, type ToolsService, createToolsHost as createRunning, toolCallView } from "../../../../mods/tools/src/tools-host";
import { PREPARE_FAILED, type PrepareAnswer } from "../task-manager";
import { type UsageRecord, expectsMissRecord, preRecord } from "../usage-log";
import { expectsMisses } from "./expects";
import { prepareTask } from "./prepare-task";
import type { ToolRegistry } from "./tool-registry";
import { ToolTrace, type TraceEntry } from "./tool-trace";

export * from "../../../../mods/tools/src/tools-host";

/**
 * The tools host as the core's call sites reach it, until they leave with their features (mods step 6a). While the
 * harness's tools mod is loaded, it runs the tools: nothing here starts a sandbox or a `tools` server, and each call goes
 * to the host the mod provides, or answers that tools are off while it provides none. Without the mod, the host here runs
 * them itself. The pre-steps and the phases' `expects` run here over whichever host that is.
 */

export type ModService = ToolsService;

export interface ToolsHostDeps extends RunningDeps {
  /** Appends a `pre` or `expects-miss` row to the base's usage.jsonl (tools spec §6). Absent: no row. */
  usage?(record: UsageRecord): Promise<void>;
  /** The engine in use, for those rows. */
  engine?(): Promise<string>;
  /** The harness has scopes: the rows and a pre-step's history trailer name the task's scope only then (D2). */
  scoped?(): boolean;
  /**
   * The harness's tools mod, read at each use: undefined while no mods are loaded; without `service`, it is switched off
   * or failed. Once it has been there, this host never runs the tools itself (nor while the mods restart).
   */
  mod?(): { service?: ModService } | undefined;
  /** `start()` was called: the app's window is open. The mod's own start waits for it (CoreHarnessCode.windowOpen). */
  windowOpened?(): void;
}

export interface ToolsHost extends Omit<RunningTools, "descriptions"> {
  /** An action's pre-steps for a new task (tools spec §6): TaskDeps.prepare. Never throws. */
  prepare(o: { action: string; scope: string; task: string; phase?: string }): Promise<PrepareAnswer>;
  /** The task left part `phase`: its `expects` checked (tools spec §6.1): TaskDeps.phaseEnded. */
  phaseEnded(o: { task: string; action: string; scope: string; phase: string }): Promise<void>;
}

const OFF = "Tools are off";
/** The registry while the mod is loaded and gives none. */
const offRegistry = { call: async () => ({ ok: false as const, error: OFF }), meta: async () => null, note: async () => {} };

export function createToolsHost(d: ToolsHostDeps): ToolsHost {
  const h = d.harness;
  let own: RunningTools | null = null;
  const ownHost = () => (own ??= createRunning(d));
  let seen = false;
  /** The mod's say, or null: this host runs the tools itself. */
  const modded = (): { service?: ModService } | null => {
    const mod = d.mod?.();
    if (mod) seen = true;
    return mod ?? (seen ? {} : null);
  };

  const registryNow = (): Pick<ToolRegistry, "call" | "meta" | "note"> => {
    const mod = modded();
    return mod ? (mod.service?.registry ?? offRegistry) : ownHost().registry;
  };
  /** A job runner takes the registry once: each call looks up the one now. */
  const registry = {
    call: (c) => registryNow().call(c),
    meta: (id) => registryNow().meta(id),
    note: (n) => registryNow().note(n),
  } as Pick<ToolRegistry, "call" | "meta" | "note"> as ToolRegistry;

  const withRunTrailer = <T>(trailer: HistoryTrailer, fn: () => Promise<T>): Promise<T> => {
    const mod = modded();
    if (!mod) return ownHost().withRunTrailer(trailer, fn);
    return mod.service ? mod.service.withRunTrailer(trailer, fn) : fn();
  };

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

  async function prepare(o: { action: string; scope: string; task: string; phase?: string }): Promise<PrepareAnswer> {
    const mod = modded();
    // Off: an action with pre-steps refuses to start; any other starts as before.
    if (mod && !mod.service) return { text: "", items: [], views: [], ...(actionOf(o.action)?.pre?.length ? { failed: OFF } : {}) };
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
        registry,
        action: actionOf(o.action),
        scoped: scoped(),
        around: (run) => withRunTrailer(trailer, run),
        descriptions: () => {
          const now = modded();
          return now ? (now.service?.descriptions() ?? Promise.resolve({})) : ownHost().descriptions();
        },
        row: (f) => row((engine) => preRecord({ engine, ...f })),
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
    const mod = modded();
    if (mod && !mod.service) return;
    // The ids passed only: the task may be closed already (this runs after its end).
    const part = actionOf(o.action)?.phases?.find((p) => p.id === o.phase);
    const expects = part?.expects ?? [];
    if (expects.length === 0) return;
    const misses = expectsMisses(await read(o.task), { task: o.task, phase: o.phase, expects });
    for (const tool of misses) {
      await row((engine) => expectsMissRecord({ engine, action: o.action, task: o.task, ...(scoped() ? { scope: o.scope } : {}), taskPhase: o.phase, tool }));
      // Reaches the chat as an agent call (Decision 12).
      await registry.note({ tool, caller: "agent", task: o.task, phase: o.phase, text: `Expected ${tool} in ${part?.label ?? o.phase}: not called` });
    }
  }

  return {
    registry,
    withRunTrailer,
    prepare,
    phaseEnded,
    start: async () => {
      d.windowOpened?.();
      if (!modded()) await ownHost().start();
    },
    // Only what was started here: the mod stops its own.
    stop: () => own?.stop(),
    workspaceOptions: async () => (modded() ? undefined : ownHost().workspaceOptions()),
    uiCall: async (id, args) => (modded() ? registry.call({ tool: id, args, caller: "ui", scope: await d.openScope() }) : ownHost().uiCall(id, args)),
    async trace(id) {
      if (!modded()) return ownHost().trace(id);
      try {
        return (await read(id)).map(toolCallView);
      } catch (err) {
        d.log("Could not read a tool trace", err);
        return [];
      }
    },
    openRuns: () => (modded() ? 0 : ownHost().openRuns()),
    info() {
      const mod = modded();
      if (!mod) return ownHost().info();
      return { ids: Object.keys(h.tools ?? {}).sort(), ...(mod.service ? {} : { off: OFF }) };
    },
  };
}
