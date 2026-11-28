// The move against turns and restores (spec 3d §2): the part of `app.folder.exclusive` that holds them off.
import type { MoveError } from "@humanharness/protocol";

/** Why the work refused, when it threw a `MoveFailed`. Known by name and code: its mod is bundled apart, so not by class. */
function failureCode(err: unknown): MoveError | null {
  if (!(err instanceof Error) || err.name !== "MoveFailed") return null;
  const { code } = err as { code?: unknown };
  return typeof code === "string" ? (code as MoveError) : null;
}

export interface GuardedMoveDeps<D> {
  /** The refusals of the move that touch nothing: run before the checkpoint turn, so a bad place costs no turn. */
  precheck?(): Promise<unknown>;
  /** The app started quitting: a move not yet begun doesn't start. */
  quitting?(): boolean;
  /** Holds turns (and so restores, which check them) off while the folder changes (EngineGuards). */
  guards: { beginFolderChange(isBusy: () => boolean): void; endFolderChange(): void; turnBlocked(): string | null };
  /** A turn, a task operation or a restore is under way. */
  isBusy(): boolean;
  /**
   * Before turns are held: the open task saves a checkpoint note, since the move ends its session
   * (TaskManager.checkpointBeforeMove). A failure is logged and the move goes on.
   */
  checkpoint?(): Promise<void>;
  /**
   * True from the moment turns are held until the move ends: history writes and reads stop meanwhile (the
   * checkpoint's own commit, before, still goes in).
   */
  holdHistory?(held: boolean): void;
  /** Waits for the chat log and history writes of the last turn. */
  flush(): Promise<void>;
  /** Closes the runtime, which works on the old folder, without ending the open task. */
  closeRuntime(): Promise<void>;
  /** Settles once the last restore has finished. */
  restoresSettled(): Promise<unknown>;
  /** The runtime was closed: the open task's next follow-up starts a new session from its notes. */
  resumeFromNotes(): Promise<void>;
  /** The move itself. */
  move(): Promise<D>;
}

/**
 * A move against turns and restores (spec 3d §2): refused while either runs, and both held off from its
 * first moment until it ends. The new place is checked first (no turn is spent on a place that is refused);
 * then the open task's checkpoint runs, as a turn of its own; then, unless the app started quitting or an
 * engine update or sign-out started, the busy check and the hold happen synchronously, so a send or a restore can't slip in between (one that started
 * meanwhile refuses the move). The answer is data: a failure is a reason, never a thrown error.
 */
export async function guardedMove<D>(d: GuardedMoveDeps<D>): Promise<{ ok: true; done: D } | { ok: false; error: MoveError }> {
  if (d.isBusy() || d.guards.turnBlocked() || d.quitting?.()) return { ok: false, error: "busy" };
  if (d.precheck) {
    try {
      await d.precheck();
    } catch (err) {
      const code = failureCode(err);
      if (code) return { ok: false, error: code };
      console.error("Could not check the new place", err);
      return { ok: false, error: "failed" };
    }
  }
  if (d.checkpoint) {
    try {
      await d.checkpoint();
    } catch (err) {
      console.error("Could not save a checkpoint before the move; the open task resumes from the notes there are", err);
    }
  }
  // Quitting cancels the checkpoint; an engine update or sign-out may have started meanwhile.
  if (d.quitting?.() || d.guards.turnBlocked()) return { ok: false, error: "busy" };
  try {
    d.guards.beginFolderChange(() => d.isBusy());
  } catch {
    return { ok: false, error: "busy" };
  }
  d.holdHistory?.(true);
  let closing = false;
  let resumed = false;
  // Once the runtime is closed the engine session is gone, whether or not the move goes through.
  const resume = async () => {
    resumed = true;
    await d.resumeFromNotes().catch((err: unknown) => console.error("Could not keep the open task", err));
  };
  try {
    await d.flush();
    // The runtime works on the old folder. The open task stays open and continues from its notes:
    // recorded before the move, so a crash during it can't leave the old session id behind.
    closing = true;
    await d.closeRuntime();
    await resume();
    await d.restoresSettled();
    return { ok: true, done: await d.move() };
  } catch (err) {
    const code = failureCode(err);
    if (code) return { ok: false, error: code };
    console.error("Could not move the folder", err);
    return { ok: false, error: "failed" };
  } finally {
    // Closing the runtime failed partway: its session may be gone all the same.
    if (closing && !resumed) await resume();
    d.holdHistory?.(false);
    d.guards.endFolderChange();
  }
}
