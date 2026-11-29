import type { Disposer } from "@humanharness/mod-sdk";
import { type CoreApp, type CorePreparedTask, type CoreTaskServer, PREPARE_FAILED } from "@humanharness/mod-sdk/core";

/** What a core mod may give the task manager and the runtime, by its `ctx.app` name. */
interface Seams {
  taskServer: Parameters<CoreApp["taskServer"]>[0];
  prepareTask: Parameters<CoreApp["prepareTask"]>[0];
  phaseEnded: Parameters<CoreApp["phaseEnded"]>[0];
  toolsInfo: Parameters<CoreApp["toolsInfo"]>[0];
}

type ToolsInfo = ReturnType<Seams["toolsInfo"]>;
type PrepareInfo = Parameters<Seams["prepareTask"]>[0];
type PhaseInfo = Parameters<Seams["phaseEnded"]>[0];

/**
 * The seams a mod that runs the harness's own code registers, one mod's at a time. None is guarded as a hook is: no
 * time limit and no strikes (a pre-step may take as long as its tool does). Nothing thrown is logged: it may hold anything.
 */
export class CodeSeams {
  private readonly held: { [K in keyof Seams]?: { mod: string; fn: Seams[K] } } = {};

  /** Mod `mod` gives `name`; the disposer takes it back. Throws while another mod has it. */
  provide<K extends keyof Seams>(mod: string, name: K, fn: Seams[K]): Disposer {
    const now = this.held[name];
    if (now && now.mod !== mod) throw new Error(`Another mod already provides ${name}`);
    const entry = { mod, fn };
    (this.held as Record<K, typeof entry>)[name] = entry;
    return () => {
      if (this.held[name] === entry) delete this.held[name];
    };
  }

  /** The task sessions' separate server as the mod gives it now; undefined with none, or when asking failed. */
  async taskServer(): Promise<CoreTaskServer | undefined> {
    const held = this.held.taskServer;
    if (!held) return undefined;
    try {
      return await held.fn();
    } catch {
      console.error(`Mod ${held.mod}: its task server threw; sessions open without it`);
      return undefined;
    }
  }

  /** The new task's preparation; undefined with none. Never throws: a throw refuses the start. */
  preparer(): ((info: PrepareInfo) => Promise<CorePreparedTask>) | undefined {
    const held = this.held.prepareTask;
    if (!held) return undefined;
    return async (info) => {
      try {
        return await held.fn(info);
      } catch {
        console.error(`Mod ${held.mod}: prepareTask threw`);
        return { text: "", items: [], views: [], failed: PREPARE_FAILED };
      }
    };
  }

  /** The tools info as the mod gives it now; undefined with none, or when asking failed. */
  toolsInfo(): ToolsInfo | undefined {
    const held = this.held.toolsInfo;
    if (!held) return undefined;
    try {
      return held.fn();
    } catch {
      console.error(`Mod ${held.mod}: its tools info threw`);
      return undefined;
    }
  }

  /** What hears a part left; undefined with none. Never throws. */
  phaseEnder(): ((info: PhaseInfo) => Promise<void>) | undefined {
    const held = this.held.phaseEnded;
    if (!held) return undefined;
    return async (info) => {
      try {
        await held.fn(info);
      } catch {
        console.error(`Mod ${held.mod}: phaseEnded threw`);
      }
    };
  }
}
