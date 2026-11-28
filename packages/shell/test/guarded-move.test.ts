// The core's half of a folder move (`app.folder.exclusive`): the move against turns and restores (spec 3d §2).
import { afterEach, describe, expect, it, vi } from "vitest";
import { type MoveDone, MoveFailed } from "../../mods/move-folder/src/main/move-folder";
import { EngineGuards } from "../src/main/engine-guards";
import { guardedMove } from "../src/main/guarded-move";
import { RestoreGuard } from "../src/main/restore-guard";

afterEach(() => vi.restoreAllMocks());

const DONE: MoveDone = { oldRemoved: true, historyMoved: true };

describe("guardedMove", () => {
  /** The real guards of the main process, with a turn flag the test flips and every step logged. */
  function wiring(move: () => Promise<MoveDone> = async () => DONE, checkpoint: () => Promise<void> = async () => {}) {
    const flags = { turn: false, quitting: false };
    const steps: string[] = [];
    const guards = new EngineGuards();
    const restores = new RestoreGuard({ quitting: () => false, busy: () => flags.turn, turnBlocked: () => guards.turnBlocked() });
    const deps = {
      guards,
      isBusy: () => flags.turn || restores.turnBlocked() !== null,
      flush: async () => void steps.push("flush"),
      closeRuntime: async () => void steps.push("close"),
      restoresSettled: async () => void steps.push("settled"),
      resumeFromNotes: async () => void steps.push("resume"),
      checkpoint: async () => {
        steps.push("checkpoint");
        await checkpoint();
      },
      precheck: async () => void steps.push("precheck"),
      quitting: () => flags.quitting,
      move: async () => {
        steps.push("move");
        return move();
      },
    };
    return { flags, steps, guards, restores, deps };
  }

  it("closes the runtime, moves, and keeps the open task to continue from its notes", async () => {
    const w = wiring();
    expect(await guardedMove(w.deps)).toEqual({ ok: true, done: DONE });
    expect(w.steps).toEqual(["precheck", "checkpoint", "flush", "close", "resume", "settled", "move"]);
    expect(w.guards.turnBlocked()).toBeNull();
  });

  it("is refused while a turn runs, touching nothing", async () => {
    const w = wiring();
    w.flags.turn = true;
    expect(await guardedMove(w.deps)).toEqual({ ok: false, error: "busy" });
    expect(w.steps).toEqual([]);
    expect(w.guards.turnBlocked()).toBeNull();
  });

  it("is refused while a restore runs", async () => {
    const w = wiring();
    let open!: (h: string) => void;
    const restore = w.restores.run(() => new Promise<string>((r) => (open = r)), async () => undefined);
    expect(await guardedMove(w.deps)).toEqual({ ok: false, error: "busy" });
    open("h");
    await restore;
    expect(w.steps).toEqual([]);
  });

  it("refuses a restore and holds turns while it runs", async () => {
    let finish!: () => void;
    const w = wiring(() => new Promise((r) => (finish = () => r({ oldRemoved: false, historyMoved: true }))));
    const moving = guardedMove(w.deps);
    await vi.waitFor(() => expect(w.steps).toContain("move"));
    expect(w.guards.turnBlocked()).not.toBeNull();
    await expect(w.restores.run(async () => "h", async () => undefined)).rejects.toThrow("A turn is running");
    finish();
    expect(await moving).toEqual({ ok: true, done: { oldRemoved: false, historyMoved: true } });
    expect(w.guards.turnBlocked()).toBeNull();
  });

  it("answers why a move failed, and still keeps the open task (its session is gone)", async () => {
    const w = wiring(async () => Promise.reject(new MoveFailed("no-space")));
    expect(await guardedMove(w.deps)).toEqual({ ok: false, error: "no-space" });
    expect(w.steps).toEqual(["precheck", "checkpoint", "flush", "close", "resume", "settled", "move"]);
    const other = wiring(async () => Promise.reject(new Error("boom")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await guardedMove(other.deps)).toEqual({ ok: false, error: "failed" });
    expect(other.guards.turnBlocked()).toBeNull();
  });

  it("keeps the open task to continue from its notes before moving, so a crash during the move can't leave its old session", async () => {
    let resumedBeforeMove = false;
    const w = wiring(async () => {
      resumedBeforeMove = w.steps.includes("resume");
      return DONE;
    });
    await guardedMove(w.deps);
    expect(resumedBeforeMove).toBe(true);
    const failing = wiring();
    failing.deps.closeRuntime = async () => {
      failing.steps.push("close");
      throw new Error("close failed");
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await guardedMove(failing.deps)).toEqual({ ok: false, error: "failed" });
    expect(failing.steps).toEqual(["precheck", "checkpoint", "flush", "close", "resume"]);
  });

  it("saves the open task's checkpoint before holding turns, and moves even when it fails", async () => {
    let heldDuringCheckpoint: string | null = "unset";
    const w = wiring(undefined, async () => {
      heldDuringCheckpoint = w.guards.turnBlocked();
      throw new Error("A turn is already running");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await guardedMove(w.deps)).toEqual({ ok: true, done: DONE });
    expect(heldDuringCheckpoint).toBeNull();
    expect(w.steps).toEqual(["precheck", "checkpoint", "flush", "close", "resume", "settled", "move"]);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("holds the history only once the folder change has begun, so the checkpoint's note is committed", async () => {
    const held: boolean[] = [];
    let heldAtCheckpoint: boolean | undefined;
    let heldAtMove: boolean | undefined;
    const w = wiring(
      async () => {
        heldAtMove = held.at(-1);
        return DONE;
      },
      async () => {
        heldAtCheckpoint = held.at(-1) ?? false;
      },
    );
    await guardedMove({ ...w.deps, holdHistory: (on: boolean) => void held.push(on) });
    expect(heldAtCheckpoint).toBe(false);
    expect(heldAtMove).toBe(true);
    expect(held).toEqual([true, false]);
  });

  it("is refused when a turn started while the checkpoint ran", async () => {
    const w = wiring(undefined, async () => {
      w.flags.turn = true;
    });
    expect(await guardedMove(w.deps)).toEqual({ ok: false, error: "busy" });
    expect(w.steps).toEqual(["precheck", "checkpoint"]);
    expect(w.guards.turnBlocked()).toBeNull();
  });
  it("checks the new place before the checkpoint turn, and spends no turn on a place it refuses", async () => {
    const w = wiring();
    w.deps.precheck = async () => {
      w.steps.push("precheck");
      throw new MoveFailed("exists");
    };
    expect(await guardedMove(w.deps)).toEqual({ ok: false, error: "exists" });
    expect(w.steps).toEqual(["precheck"]);
    expect(w.guards.turnBlocked()).toBeNull();
  });

  it("stops without copying when the app started quitting during the checkpoint", async () => {
    const w = wiring(undefined, async () => {
      w.flags.quitting = true;
    });
    expect(await guardedMove(w.deps)).toEqual({ ok: false, error: "busy" });
    expect(w.steps).toEqual(["precheck", "checkpoint"]);
    expect(w.guards.turnBlocked()).toBeNull();
  });

  it("is refused when an engine update or sign-out started during the checkpoint", async () => {
    const w = wiring(undefined, async () => {
      w.guards.beginSetup({ engineId: "claude", step: "logout", current: true }, () => false);
    });
    expect(await guardedMove(w.deps)).toEqual({ ok: false, error: "busy" });
    expect(w.steps).toEqual(["precheck", "checkpoint"]);
    w.guards.endSetup();
    expect(w.guards.turnBlocked()).toBeNull();
  });
});

describe("guardedMove: the work's failure", () => {
  const deps = (move: () => Promise<never>) => ({
    guards: new EngineGuards(),
    isBusy: () => false,
    flush: async () => {},
    closeRuntime: async () => {},
    restoresSettled: async () => {},
    resumeFromNotes: async () => {},
    move,
  });

  // The mod is built on its own, so the core knows its failure by name and code, never by class.
  it("answers the code of a MoveFailed from another bundle, and `failed` for any other error with a code", async () => {
    const other = Object.assign(new Error("x"), { name: "MoveFailed", code: "exists" });
    expect(await guardedMove(deps(async () => Promise.reject(other)))).toEqual({ ok: false, error: "exists" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const node = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    expect(await guardedMove(deps(async () => Promise.reject(node)))).toEqual({ ok: false, error: "failed" });
  });
});
