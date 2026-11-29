// `ctx.app.folder.exclusive`: the half of a folder change that is the app's own (spec 3d §2). It quiesces the app
// around the work and rebases it on whichever folder is the app's afterwards.
import type { AppState, ConfiguredApp, FolderProblem, MoveError } from "@humanharness/protocol";
import { profileDir } from "@humanharness/workspace";
import type { CoreEvents } from "./mods/core-events";
import { type GuardedMoveDeps, guardedMove } from "./guarded-move";
import type { Profiles } from "./profiles";

export interface ExclusiveDeps {
  /** What the work gets besides the folder, for the app `c` names. */
  tools(c: ConfiguredApp): FolderTools;
  quitting(): boolean;
  /** The profiles, or null without them. */
  profilesCtl(): Profiles | null;
  /** The plugins, or null without them. */
  pluginsCtl(): { stop(): Promise<void> } | null;
  /** The harness's backend, or null without one. */
  backend(): { stop(): Promise<void> } | null;
  /** Board mode's host, or null. */
  host(): { board: { checkpointAllBeforeMove(): Promise<void>; moveEnded(): void } } | null;
  /** The open task(s): a TaskManager, or board mode's TaskBoard. */
  tasks(): { resumeFromNotes(): Promise<void> };
  /** The folder move running now, or null: material jobs and quit wait on it. */
  moving(): Promise<unknown> | null;
  setMoving(run: Promise<unknown> | null): void;
  setHistoryHeld(held: boolean): void;
  guards: GuardedMoveDeps<unknown>["guards"];
  folderBusy(): boolean;
  plainTasks: { checkpointBeforeMove(): Promise<void> };
  restores: { settled(): Promise<unknown> };
  events: Pick<CoreEvents, "baseGone" | "folderChanged"> & Partial<Pick<CoreEvents, "baseLeave" | "baseRebase">>;
  validConfig(): Promise<ConfiguredApp | null>;
  flushTurns(): Promise<void>;
  flushFileIndexes(): Promise<void>;
  closeRuntime(): Promise<void>;
  pluginLog(message: string, err?: unknown): void;
  rebasePlugins(): Promise<void>;
  backendRebase(): Promise<void>;
  appState(): Promise<AppState>;
  dropDataStoresUnder(root: string): void;
}

/** What the work needs from the shell, besides the folder (folder-tools.ts). */
export interface FolderTools {
  /** A base's key under `<appDir>/plugin-state`, from its real path. */
  pluginStateKey(realBase: string): string;
  /** Why `folder` can't be the app's folder; null when it can. */
  check(folder: string): Promise<FolderProblem | null>;
  /** The files the folder's histories track, relative to it. Read only once the runtime is closed. */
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

/** `from` is the folder the work ran on; `state`, the app's state afterwards (absent when it couldn't be read, or when another run was on). */
export type ExclusiveResult<R> = { ok: true; from: string; done: R; state: AppState } | { ok: false; error: MoveError; state?: AppState };

/**
 * Runs `work` on the app's folder with nothing else working in it. Refused (`busy`) while another one, a turn or a
 * restore runs, or the app quits. `precheck` refuses before the open task's checkpoint, so it costs no turn. Turns,
 * restores and history writes are then held, the runtime, plugins and backend closed, and `work(from)` runs; it
 * answers where the folder went (`to`), or throws an error named `MoveFailed` whose code is the answer. Moved or not, the app opens
 * again on whichever folder is its own; after a success, what was keyed by the old bases is dropped.
 */
export function folderExclusive(d: ExclusiveDeps) {
  return async <R extends { to: string }>(
    work: (from: string, tools: FolderTools) => Promise<R>,
    options: { precheck?(from: string, tools: FolderTools): Promise<unknown> } = {},
  ): Promise<ExclusiveResult<R>> => {
    const c = await d.validConfig();
    if (!c) throw new Error("The app is not set up yet");
    const from = c.folder;
    const people = d.profilesCtl();
    const { precheck } = options;
    const tools = d.tools(c);
    // Checked and set with no await in between, so two requests can't both start.
    if (d.moving()) return { ok: false, error: "busy" };
    let pluginsStopped = false;
    let backendStopped = false;
    let baseLeft = false;
    const run = guardedMove<R>({
      guards: d.guards,
      isBusy: d.folderBusy,
      ...(precheck ? { precheck: () => precheck(from, tools) } : {}),
      quitting: d.quitting,
      // Board mode: each open task's checkpoint, one at a time, then the queues pause until the move ends (Decision 15).
      checkpoint: () => {
        const host = d.host();
        return host ? host.board.checkpointAllBeforeMove() : d.plainTasks.checkpointBeforeMove();
      },
      holdHistory: (held) => d.setHistoryHeld(held),
      flush: async () => {
        await d.flushTurns();
        // The file indexes waiting to be written go with the history, not after it.
        await d.flushFileIndexes();
      },
      // The plugins work on the old folder too: stopped with the runtime, started again after (rebase, below).
      closeRuntime: async () => {
        await d.closeRuntime();
        pluginsStopped = true;
        await d.pluginsCtl()?.stop().catch((err: unknown) => d.pluginLog("Could not stop the plugins before the move", err));
        // The backend works in the old folder too: stopped with the runtime, started again after (below).
        const backend = d.backend();
        backendStopped = backend !== null;
        await backend?.stop().catch((err: unknown) => console.error("Could not stop the backend before the move", err));
        // So does what a core mod runs there.
        baseLeft = true;
        await d.events.baseLeave?.();
      },
      restoresSettled: () => d.restores.settled(),
      resumeFromNotes: () => d.tasks().resumeFromNotes(),
      move: () => work(from, tools),
    });
    d.setMoving(run);
    let result: Awaited<typeof run>;
    try {
      result = await run;
    } finally {
      d.setMoving(null);
      // Done, refused or failed (guardedMove may return before its checkpoint): the queues go on.
      d.host()?.board.moveEnded();
      // Moved or not, the plugins start again in whichever folder is the app's now.
      if (pluginsStopped) await d.rebasePlugins();
      // Moved or not, the backend starts again in whichever folder is the app's now (never while quitting).
      if (backendStopped) void d.backendRebase().catch((err: unknown) => console.error("Could not start the backend after the move", err));
      if (baseLeft) d.events.baseRebase?.();
      // What was checked against the folder as it was (the reader's watches) no longer holds.
      d.events.folderChanged();
    }
    // The window always gets the state as it is now, whatever happened.
    const state = await d.appState().catch((err: unknown) => {
      console.error("Could not read the app state after the move", err);
      return null;
    });
    if (!result.ok) return { ...result, ...(state ? { state } : {}) };
    d.dropDataStoresUnder(from);
    // Whatever is keyed by a base (search's indexes are caches) goes with it. `from` is from before the work, so these
    // are the old bases; the profile ids did not change.
    const oldBases = people ? (await people.state()).list.map((p) => profileDir(from, p.id)) : [from];
    for (const b of oldBases) void d.events.baseGone(b).catch((err: unknown) => console.error("Could not drop what was keyed by the old base", err));
    if (!state) throw new Error("Could not read the app state after the move");
    return { ok: true, from, done: result.done, state };
  };
}
