import "./shell-code";
import type { ToolCallView } from "@humanharness/protocol";
import type { HistoryTrailer } from "@humanharness/workspace";
import { type ToolsHost as RunningTools, type ToolsHostDeps as RunningDeps, type ToolsService, createToolsHost as createRunning, jobLimits, lastCallOf, toolCallView, toolsPrep } from "../../../../mods/tools/src/tools-host";
import type { RecipeToolsService } from "../jobs/recipe-tools";
import { runToolStep } from "./pre-steps";
import type { ToolRegistry } from "./tool-registry";
import { ToolTrace, type TraceEntry } from "./tool-trace";

export * from "../../../../mods/tools/src/tools-host";

/**
 * The tools host as the core's call sites reach it, until they leave with their features (mods step 6a). While the
 * harness's tools mod is loaded, it runs the tools: nothing here starts a sandbox or a `tools` server, and each call goes
 * to the host the mod provides, or answers that tools are off while it provides none. Without the mod, the host here runs
 * them itself. The mod registers the pre-steps and the phases' `expects` itself (TaskDeps takes those first); the ones
 * here answer without it.
 */

export type ModService = ToolsService;

export interface ToolsHostDeps extends RunningDeps {
  /**
   * The harness's tools mod, read at each use: undefined while no mods are loaded; without `service`, it is switched off
   * or failed. Once it has been there, this host never runs the tools itself (nor while the mods restart).
   */
  mod?(): { service?: ModService } | undefined;
  /** `start()` was called: the app's window is open. The mod's own start waits for it (CoreHarnessCode.windowOpen). */
  windowOpened?(): void;
}

export interface ToolsHost extends Omit<RunningTools, "descriptions"> {
  /**
   * What the core's job runner needs of the tools beside this host: the mod's, looked up at each use, or the same
   * helpers without it. Temporary, until the job runner leaves the core (step 9).
   */
  service(): RecipeToolsService;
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

  /** The pre-steps and expects over whichever host runs the tools now. */
  const prep = toolsPrep({
    harness: h,
    base: () => d.base(),
    registry,
    withRunTrailer,
    descriptions: () => {
      const now = modded();
      return now ? (now.service?.descriptions() ?? Promise.resolve({})) : ownHost().descriptions();
    },
    usage: d.usage,
    engine: d.engine,
    scoped: d.scoped,
    log: d.log,
  });
  const actionOf = (id: string) => (h.actions && Object.hasOwn(h.actions, id) ? h.actions[id] : undefined);

  const prepare: ToolsHost["prepare"] = async (o) => {
    const mod = modded();
    // Off: an action with pre-steps refuses to start; any other starts as before.
    if (mod && !mod.service) return { text: "", items: [], views: [], ...(actionOf(o.action)?.pre?.length ? { failed: OFF } : {}) };
    return prep.prepare(o);
  };

  const phaseEnded: ToolsHost["phaseEnded"] = async (o) => {
    const mod = modded();
    if (mod && !mod.service) return;
    await prep.phaseEnded(o);
  };

  return {
    registry,
    withRunTrailer,
    prepare,
    phaseEnded,
    service: () => modded()?.service ?? { runToolStep, jobLimits, lastCallOf },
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
