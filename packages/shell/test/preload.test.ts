import { promises as fs } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { HarnessClient } from "@humanharness/protocol";
import { ModHost } from "../src/main/mods/host";
import { registerModCall } from "../src/main/mods/mod-call-ipc";

const electron = vi.hoisted(() => ({
  exposed: {} as Record<string, unknown>,
  invoke: vi.fn(async (..._args: unknown[]) => undefined as unknown),
  on: vi.fn(),
  removeListener: vi.fn(),
}));

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (key: string, api: unknown) => void (electron.exposed[key] = api) },
  ipcRenderer: { invoke: electron.invoke, on: electron.on, removeListener: electron.removeListener },
}));

let client: HarnessClient;

beforeAll(async () => {
  await import("../src/preload/index");
  client = electron.exposed.hh as HarnessClient;
});

/** `client.tasks` (parallel spec §9.1): a thin pass-through to main's inbox channels, which refuse in plain mode (D0). */
describe("the preload's tasks namespace", () => {
  it("invokes main's inbox channels with the id as given (main checks it, P1)", async () => {
    await client.tasks.list();
    await client.tasks.focus("a");
    await client.tasks.focus(null);
    await client.tasks.cancelQueued("c");
    await client.tasks.resumeQueues();
    expect(electron.invoke.mock.calls).toEqual([["hh:tasksList"], ["hh:tasksFocus", "a"], ["hh:tasksFocus", null], ["hh:tasksCancelQueued", "c"], ["hh:tasksResume"]]);
  });

  it("passes main's answer and refusal through unchanged", async () => {
    electron.invoke.mockResolvedValueOnce("the queued text");
    expect(await client.tasks.cancelQueued("c")).toBe("the queued text");
    electron.invoke.mockRejectedValueOnce(new Error("No parallel tasks"));
    await expect(client.tasks.list()).rejects.toThrow("No parallel tasks");
  });

  it("onChange listens on hh:tasksChange and unsubscribes the same handler", () => {
    const heard: unknown[] = [];
    const off = client.tasks.onChange((s) => heard.push(s));
    const [channel, handler] = electron.on.mock.calls.at(-1)!;
    expect(channel).toBe("hh:tasksChange");
    const state = { tasks: [], caps: { tasks: 2, jobs: 1 } };
    (handler as (e: unknown, v: unknown) => void)({}, state);
    expect(heard).toEqual([state]);
    off();
    expect(electron.removeListener).toHaveBeenCalledWith("hh:tasksChange", handler);
  });

  it("uses only channels main registers through handle() or sends", async () => {
    // app-ipc.ts registers the app's channels.
    const main = await fs.readFile(path.resolve(__dirname, "../src/main/app-ipc.ts"), "utf8");
    for (const ch of ["hh:tasksList", "hh:tasksFocus", "hh:tasksCancelQueued", "hh:tasksResume"]) expect(main).toContain(`handle("${ch}"`);
    const host = await fs.readFile(path.resolve(__dirname, "../src/main/board-host.ts"), "utf8");
    expect(host).toContain('d.send("hh:tasksChange"');
  });
});

/** `client.jobs` (parallel spec §9.1, part 3): a thin pass-through; main checks ids and scopes (J4) and refuses without jobs (D0). */
describe("the preload's jobs namespace", () => {
  it("invokes main's jobs channels with the id and scope as given", async () => {
    electron.invoke.mockClear();
    await client.jobs.list();
    await client.jobs.run("sync");
    await client.jobs.run("sync", "physics");
    expect(electron.invoke.mock.calls).toEqual([["hh:jobsList"], ["hh:jobsRun", "sync", undefined], ["hh:jobsRun", "sync", "physics"]]);
  });

  it("passes main's answer and refusal through unchanged", async () => {
    electron.invoke.mockResolvedValueOnce(false);
    expect(await client.jobs.run("sync")).toBe(false);
    electron.invoke.mockRejectedValueOnce(new Error("No jobs"));
    await expect(client.jobs.list()).rejects.toThrow("No jobs");
  });

  it("onChange listens on hh:jobsChange and unsubscribes the same handler", () => {
    const heard: unknown[] = [];
    const off = client.jobs.onChange((s) => heard.push(s));
    const [channel, handler] = electron.on.mock.calls.at(-1)!;
    expect(channel).toBe("hh:jobsChange");
    const rows = [{ id: "sync", label: "Sync", scope: null, manual: true, running: false }];
    (handler as (e: unknown, v: unknown) => void)({}, rows);
    expect(heard).toEqual([rows]);
    off();
    expect(electron.removeListener).toHaveBeenCalledWith("hh:jobsChange", handler);
  });

  it("uses only channels main registers through handle() or sends", async () => {
    const main = (await Promise.all(["index.ts", "scope-stores.ts", "app-ipc.ts"].map((f) => fs.readFile(path.resolve(__dirname, "../src/main", f), "utf8")))).join("\n");
    for (const ch of ["hh:jobsList", "hh:jobsRun"]) expect(main).toContain(`handle("${ch}"`);
    // The jobs host's `changed` is the one sender, and it sends only with a jobs host (never in plain mode, D0).
    expect(main).toContain('sendToWindow("hh:jobsChange"');
    expect(main).toMatch(/function jobsChanged\(\): void \{\n  const jobs = jobsHost;\n  if \(!jobs\) return;/);
    expect(main).toContain("changed: jobsChanged,");
    // One coalesced sender (no push lost to a call landing as a read ends), and a scope change re-sends the rows.
    expect(main).toContain("const pushJobs = coalescedSender(");
    expect(main).toMatch(/async function scopesChanged\(\): Promise<void> \{[^}]*jobsChanged\(\);/);
  });
});

/** `client.scopes` linked folders (hatches spec §3.2): no path ever goes to link; main registers these only with linkedFolders. */
describe("the preload's linked-folder calls", () => {
  it("linkFolder invokes hh:scopeLinkFolder with exactly the scope and the key", async () => {
    electron.invoke.mockClear();
    await client.scopes.linkFolder("app", "repos");
    await client.scopes.linked("app");
    await client.scopes.unlinkFolder("app", "repos", "/code/app");
    await client.scopes.confirmGit("app", "repos", "/code/app", false);
    expect(electron.invoke.mock.calls).toEqual([
      ["hh:scopeLinkFolder", "app", "repos"],
      ["hh:scopeLinked", "app"],
      ["hh:scopeUnlinkFolder", "app", "repos", "/code/app"],
      ["hh:scopeConfirmGit", "app", "repos", "/code/app", false],
    ]);
  });

  it("uses only channels linked-ipc.ts registers", async () => {
    const ipc = await fs.readFile(path.resolve(__dirname, "../src/main/linked-ipc.ts"), "utf8");
    for (const ch of ["hh:scopeLinked", "hh:scopeLinkFolder", "hh:scopeUnlinkFolder", "hh:scopeConfirmGit"]) expect(ipc).toContain(`handle("${ch}"`);
  });
});

/** What `client.<mod>` invokes: the mod's own name, its arguments as one list. */
const modCall = (id: string, name: string, ...args: unknown[]) => ["hh:modCall", id, name, args];
/** An error as Electron hands it to the window. */
const remote = (message: string) => new Error(`Error invoking remote method 'hh:modCall': Error: ${message}`);
/** Main's refusals when nothing of mod `id` answers `name`: it is off, not there, or on without the name. */
const refusals = (id: string, name: string) => [`Mod "${id}" is off`, `No mod "${id}"`, `Mod "${id}" has no channel "${name}"`];

/** The newest `hh:modPush` listener, as main's pushes reach it. */
function pushes() {
  const [channel, handler] = electron.on.mock.calls.at(-1)!;
  expect(channel).toBe("hh:modPush");
  return { handler, send: (id: string, name: string, value: unknown) => void (handler as (e: unknown, v: unknown) => void)({}, { id, name, value }) };
}

/** A real mod host behind main's `hh:modCall`, answering as Electron does: a thrown error comes back wrapped. */
async function overMain() {
  const host = new ModHost({ config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) }, services: () => ({}), notice: vi.fn(), changed: vi.fn(), hookMs: 20 });
  await host.start([]);
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  registerModCall((channel, fn) => void handlers.set(channel, fn as (...args: unknown[]) => unknown), host.call.bind(host));
  electron.invoke.mockImplementation(async (channel, ...args) => {
    try {
      return await handlers.get(channel as string)!(...args);
    } catch (err) {
      throw new Error(`Error invoking remote method '${String(channel)}': ${String(err)}`);
    }
  });
  return host;
}

/** `client.tools` (tools spec §5): the tools mod's own names (D0: only a harness with tools registers them). */
describe("the preload's tools client", () => {
  it("call and trace reach the tools mod's own names with the arguments as one list", async () => {
    electron.invoke.mockReset();
    electron.invoke.mockResolvedValueOnce({ ok: true, result: 3 });
    expect(await client.tools.call("count", { n: 1 })).toEqual({ ok: true, result: 3 });
    electron.invoke.mockResolvedValueOnce([]);
    expect(await client.tools.trace("task")).toEqual([]);
    expect(electron.invoke.mock.calls).toEqual([modCall("tools", "call", "count", { n: 1 }), modCall("tools", "trace", "task")]);
  });

  it("with the mod off, answers as data: tools are off, and no trace", async () => {
    for (const message of refusals("tools", "call")) {
      electron.invoke.mockRejectedValueOnce(remote(message));
      expect(await client.tools.call("count"), message).toEqual({ ok: false, error: "Tools are off" });
    }
    for (const message of refusals("tools", "trace")) {
      electron.invoke.mockRejectedValueOnce(remote(message));
      expect(await client.tools.trace("task"), message).toEqual([]);
    }
  });

  it("any other failure still rejects", async () => {
    for (const message of ["Invalid mod call", 'Mod "backend" is off', 'The tool said: No mod "tools"']) {
      electron.invoke.mockRejectedValueOnce(remote(message));
      await expect(client.tools.call("count"), message).rejects.toThrow(message);
    }
  });

  it("onChange hears only the tools mod's changed push", () => {
    const heard: unknown[] = [];
    const off = client.tools.onChange((i) => heard.push(i));
    const { handler, send } = pushes();
    send("tools", "changed", { ids: ["a"] });
    send("tools", "other", 1);
    send("backend", "changed", 2);
    expect(heard).toEqual([{ ids: ["a"] }]);
    off();
    expect(electron.removeListener).toHaveBeenCalledWith("hh:modPush", handler);
  });

  it("answers off through main while no tools mod runs, and with the mod's once one does", async () => {
    const host = await overMain();
    expect(await client.tools.call("a", 1)).toEqual({ ok: false, error: "Tools are off" });
    expect(await client.tools.trace("task")).toEqual([]);
    host.registerForTest("tools", "Tools", (c) => void c.ipc("call", (payload) => ({ ok: true, result: payload })), { core: true });
    expect(await client.tools.call("a", 2)).toEqual({ ok: true, result: ["a", 2] });
    // On without the name: as off.
    expect(await client.tools.trace("task")).toEqual([]);
  });
});

/** `client.backend` (hatches spec §4.2): the backend mod's own names (D0: only a harness with `backend` registers them). */
describe("the preload's backend client", () => {
  it("call reaches the mod with the method and params; state and restart their names", async () => {
    electron.invoke.mockReset();
    electron.invoke.mockResolvedValueOnce({ echo: 1 });
    expect(await client.backend.call("echo", { a: 1 })).toEqual({ echo: 1 });
    electron.invoke.mockResolvedValueOnce("running");
    expect(await client.backend.state()).toBe("running");
    expect(await client.backend.restart()).toBeUndefined();
    expect(electron.invoke.mock.calls).toEqual([modCall("backend", "call", "echo", { a: 1 }), modCall("backend", "state"), modCall("backend", "restart")]);
  });

  it("with the mod off, every call says: This harness has no backend", async () => {
    const asks = { call: () => client.backend.call("m", {}), state: () => client.backend.state(), restart: () => client.backend.restart() };
    for (const [name, ask] of Object.entries(asks)) {
      for (const message of refusals("backend", name)) {
        electron.invoke.mockRejectedValueOnce(remote(message));
        await expect(ask(), message).rejects.toThrow(/^This harness has no backend$/);
      }
    }
  });

  it("the backend's own errors and timeouts reach the harness with their message, without Electron's wrapper", async () => {
    for (const message of ["The backend didn't answer in time", "Too large", 'No mod "backend" here', 'Mod "tools" is off', 'boom: Mod "backend" is off']) {
      electron.invoke.mockRejectedValueOnce(remote(message));
      const err = (await client.backend.call("slow").catch((e: unknown) => e)) as Error;
      expect(err.message).toBe(message);
    }
  });

  it("answers off through main while no backend mod runs", async () => {
    await overMain();
    for (const ask of [() => client.backend.call("m", {}), () => client.backend.state(), () => client.backend.restart()]) {
      await expect(ask()).rejects.toThrow(/^This harness has no backend$/);
    }
  });

  it("a call longer than the guard's time answers and gives the mod no strike; its error arrives as it is", async () => {
    const host = await overMain();
    host.registerForTest(
      "backend",
      "Backend",
      (c) =>
        void c.ipc("call", async (payload) => {
          const [method] = payload as [string];
          await new Promise((r) => setTimeout(r, 40));
          if (method === "boom") throw new Error("The backend didn't answer in time");
          return method;
        }),
      { core: true },
    );
    // Past the host's guard (20 ms here, 5 s in the app), more often than the three strikes that turn a mod off.
    for (let i = 0; i < 4; i++) await expect(client.backend.call("boom")).rejects.toThrow(/^The backend didn't answer in time$/);
    expect(await client.backend.call("slow")).toBe("slow");
    expect(host.info("backend")?.on).toBe(true);
  });

  it("on hears the backend mod's event push, and calls the listener only for its event", () => {
    const heard: unknown[] = [];
    const off = client.backend.on("tick", (d) => heard.push(d));
    const { handler, send } = pushes();
    send("backend", "event", { event: "tick", data: { n: 1 } });
    send("backend", "event", { event: "tock", data: { n: 2 } });
    send("backend", "event", null);
    send("backend", "event", "tick");
    send("backend", "event", { event: "tick" });
    send("backend", "state", { event: "tick", data: 3 });
    send("tools", "event", { event: "tick", data: 4 });
    expect(heard).toEqual([{ n: 1 }, undefined]);
    off();
    expect(electron.removeListener).toHaveBeenCalledWith("hh:modPush", handler);
  });

  it("onState hears the backend mod's state push and passes only known states", () => {
    const heard: unknown[] = [];
    const off = client.backend.onState((s) => heard.push(s));
    const { handler, send } = pushes();
    for (const s of ["starting", "running", "bogus", "failed", "stopped", 3]) send("backend", "state", s);
    send("tools", "state", "running");
    send("backend", "event", "running");
    expect(heard).toEqual(["starting", "running", "failed", "stopped"]);
    off();
    expect(electron.removeListener).toHaveBeenCalledWith("hh:modPush", handler);
  });
});
