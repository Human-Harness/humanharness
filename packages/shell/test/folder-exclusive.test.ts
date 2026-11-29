// `ctx.app.folder.exclusive(fn)` (mods step 5, job api-folder): the half of a folder move that quiesces the app around
// the work and rebases it afterwards.
import { profileDir } from "@humanharness/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EngineGuards } from "../src/main/engine-guards";
import { type ExclusiveDeps, folderExclusive } from "../src/main/folder-exclusive";
import { MoveFailed } from "../../mods/move-folder/src/main/move-folder";
import { type CoreAppParts, coreAppFor } from "../src/main/mods/core-app";
import { pluginStateKey } from "../src/main/plugin-state";

afterEach(() => vi.restoreAllMocks());

const DONE = { to: "/new", oldRemoved: true };

/** The app around the work, writing down what happens to it in order. */
function setup(over: Partial<ExclusiveDeps> = {}) {
  const log: string[] = [];
  const say =
    (what: string) =>
    async (): Promise<void> =>
      void log.push(what);
  let running: Promise<unknown> | null = null;
  const guards = new EngineGuards();
  const deps: ExclusiveDeps = {
    validConfig: async () => ({ folder: "/old", engineId: "claude" }) as never,
    tools: (c) => ({ pluginStateKey, folder: c.folder }) as never,
    quitting: () => false,
    profilesCtl: () => null,
    pluginsCtl: () => ({ stop: say("plugins stop") }),
    backend: () => ({ stop: say("backend stop") }),
    host: () => null,
    tasks: () => ({ resumeFromNotes: say("resume from notes") }),
    moving: () => running,
    setMoving: (run) => {
      running = run;
      log.push(run ? "moving" : "not moving");
    },
    setHistoryHeld: (held) => void log.push(held ? "history held" : "history free"),
    guards: {
      beginFolderChange: (isBusy) => {
        guards.beginFolderChange(isBusy);
        log.push("turns held");
      },
      endFolderChange: () => {
        guards.endFolderChange();
        log.push("turns free");
      },
      turnBlocked: () => guards.turnBlocked(),
    },
    folderBusy: () => false,
    plainTasks: { checkpointBeforeMove: say("checkpoint") },
    restores: { settled: say("restores settled") },
    events: { folderChanged: () => void log.push("folderChanged"), baseGone: async (b) => void log.push(`baseGone ${b}`) },
    flushTurns: say("flush turns"),
    flushFileIndexes: say("flush file indexes"),
    closeRuntime: say("close runtime"),
    pluginLog: () => {},
    rebasePlugins: say("rebase plugins"),
    backendRebase: say("rebase backend"),
    appState: async () => {
      log.push("app state");
      return { name: "state" } as never;
    },
    dropDataStoresUnder: (root) => void log.push(`drop stores ${root}`),
    ...over,
  };
  const work = async (from: string) => {
    log.push(`work ${from}`);
    return DONE;
  };
  return { log, deps, guards, work, exclusive: folderExclusive(deps), running: () => running };
}

/** Everything up to the work, in order. */
const QUIESCE = [
  "checkpoint",
  "turns held",
  "history held",
  "flush turns",
  "flush file indexes",
  "close runtime",
  "plugins stop",
  "backend stop",
  "resume from notes",
  "restores settled",
];

describe("folder.exclusive", () => {
  it("quiesces the app, runs the work on the current folder, rebases and drops what was keyed by the old base", async () => {
    const t = setup();
    expect(await t.exclusive(t.work)).toEqual({ ok: true, from: "/old", done: DONE, state: { name: "state" } });
    expect(t.log.filter((l) => l !== "moving")).toEqual([
      ...QUIESCE,
      "work /old",
      "history free",
      "turns free",
      "not moving",
      "rebase plugins",
      "rebase backend",
      "folderChanged",
      "app state",
      "drop stores /old",
      "baseGone /old",
    ]);
    expect(t.running()).toBeNull();
  });

  it.each([false, true])("awaits the core mods' leaving before the work, and says the rebase after it (the work fails: %s)", async (fail) => {
    const log: string[] = [];
    const t = setup({
      events: {
        folderChanged: () => {},
        baseGone: async () => {},
        baseLeave: async () => {
          await new Promise((r) => setTimeout(r, 5));
          log.push("left");
        },
        baseRebase: () => void log.push("rebase"),
      },
    });
    await t.exclusive(async () => {
      log.push("work");
      if (fail) throw new MoveFailed("mismatch");
      return DONE;
    });
    expect(log).toEqual(["left", "work", "rebase"]);
  });

  it("says neither when it is refused before anything stopped", async () => {
    const said = vi.fn();
    const events = { folderChanged: () => {}, baseGone: async () => {}, baseLeave: async () => void said("leave"), baseRebase: () => void said("rebase") };
    await setup({ events, folderBusy: () => true }).exclusive(async () => DONE);
    await setup({ events }).exclusive(async () => DONE, {
      precheck: async () => {
        throw new MoveFailed("exists");
      },
    });
    expect(said).not.toHaveBeenCalled();
  });

  it("is moving from its first step until the work ends, so a second call is refused untouched", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const t = setup();
    const first = t.exclusive(async () => {
      await held;
      return DONE;
    });
    await vi.waitFor(() => expect(t.log).toContain("restores settled"));
    expect(t.running()).not.toBeNull();
    const before = [...t.log];
    expect(await t.exclusive(t.work)).toEqual({ ok: false, error: "busy" });
    expect(t.log).toEqual(before);
    release();
    expect(await first).toMatchObject({ ok: true });
    expect(t.running()).toBeNull();
  });

  it("when the work fails, reopens on the old folder and drops nothing", async () => {
    const t = setup();
    const result = await t.exclusive(async () => {
      throw new MoveFailed("mismatch");
    });
    expect(result).toEqual({ ok: false, error: "mismatch", state: { name: "state" } });
    expect(t.log.slice(t.log.indexOf("history free"))).toEqual(["history free", "turns free", "not moving", "rebase plugins", "rebase backend", "folderChanged", "app state"]);
  });

  it.each([
    ["a turn or a restore runs", { folderBusy: () => true }],
    ["the app is quitting", { quitting: () => true }],
  ])("is refused while %s: the work never runs, and folderChanged is still said", async (_, over) => {
    const t = setup(over);
    expect(await t.exclusive(t.work)).toEqual({ ok: false, error: "busy", state: { name: "state" } });
    expect(t.log).toEqual(["moving", "not moving", "folderChanged", "app state"]);
  });

  it("runs the precheck on the current folder before the checkpoint, so a refusal costs no turn", async () => {
    const t = setup();
    const result = await t.exclusive(t.work, {
      precheck: async (from) => {
        t.log.push(`precheck ${from}`);
        throw new MoveFailed("exists");
      },
    });
    expect(result).toMatchObject({ ok: false, error: "exists" });
    expect(t.log).toContain("precheck /old");
    expect(t.log).not.toContain("checkpoint");
    expect(t.log).not.toContain("work /old");
  });

  it("board mode: checkpoints every open task and lets the queues go on afterwards", async () => {
    const log: string[] = [];
    const t = setup({ host: () => ({ board: { checkpointAllBeforeMove: async () => void log.push("checkpoint all"), moveEnded: () => void log.push("move ended") } }) });
    await t.exclusive(t.work);
    expect(log).toEqual(["checkpoint all", "move ended"]);
    expect(t.log).not.toContain("checkpoint");
  });

  it("with profiles, every profile's old base is gone", async () => {
    const t = setup({ profilesCtl: () => ({ state: async () => ({ list: [{ id: "sofi" }, { id: "tomas" }] }) }) as never });
    await t.exclusive(t.work);
    expect(t.log.filter((l) => l.startsWith("baseGone"))).toEqual([`baseGone ${profileDir("/old", "sofi")}`, `baseGone ${profileDir("/old", "tomas")}`]);
    expect(t.log).toContain("drop stores /old");
  });

  it("hands the work what it needs from the shell: the plugin state key", async () => {
    const t = setup();
    let key = "";
    await t.exclusive(async (_, tools) => {
      key = tools.pluginStateKey("/real/base");
      return DONE;
    });
    expect(key).toBe(pluginStateKey("/real/base"));
  });

  it("throws before touching anything when the app is not set up", async () => {
    const t = setup({ validConfig: async () => null });
    await expect(t.exclusive(t.work)).rejects.toThrow("The app is not set up yet");
    expect(t.log).toEqual([]);
  });

  it("when the state can't be read after the work, the old base is still dropped and it throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = setup({ appState: async () => Promise.reject(new Error("no state")) });
    await expect(t.exclusive(t.work)).rejects.toThrow("Could not read the app state after the move");
    expect(t.log).toContain("drop stores /old");
    expect(t.log).toContain("baseGone /old");
  });

  it("is a core mod's ctx.app.folder", () => {
    const folder = { exclusive: vi.fn() };
    const parts = { harness: { name: "Demo" }, folder } as unknown as CoreAppParts;
    expect(coreAppFor(parts, "m").folder).toBe(folder);
  });
});
