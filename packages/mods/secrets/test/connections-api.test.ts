import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ModHost } from "../../../shell/src/main/mods/host";
import { registerModCall } from "../../../shell/src/main/mods/mod-call-ipc";
import { CONNECTIONS_CHANGED, connectionsApi } from "../src/api";
import { CONNECTIONS_CALLS, CONNECTIONS_TEST_CALL } from "../src/connections-ipc";

type Invoke = (name: string, ...args: unknown[]) => Promise<unknown>;
type Subscribe = (name: string, listener: (value: unknown) => void) => () => void;

/** The api over a fake ui ctx: a call's arguments travel as one array. */
const apiOver = (invoke: Invoke, subscribe: Subscribe = () => () => {}) =>
  connectionsApi({ call: (name, args) => invoke(name, ...(args as unknown[])), on: subscribe });

/** The api as the window reaches main: the real `hh:modCall` handler, its errors as Electron hands them over. */
function throughModCall(call: Parameters<typeof registerModCall>[1]) {
  let handler: ((...args: unknown[]) => Promise<unknown>) | undefined;
  registerModCall((_channel, fn) => void (handler = fn as never), call);
  return connectionsApi({
    call: (name, payload) =>
      handler!("secrets", name, payload).catch((err: Error) => {
        throw new Error(`Error invoking remote method 'hh:modCall': ${String(err)}`);
      }),
    on: () => () => {},
  });
}

async function host() {
  const h = new ModHost({ config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) }, services: () => ({}), notice: vi.fn(), changed: vi.fn() });
  await h.start([]);
  return h;
}

const OFF = { ok: false, message: "Connections are off" };

describe("the secrets mod's calls from its ui", () => {
  it("with the mod off, each of the four calls gives the window what it handles", async () => {
    const empty = await host();
    const noChannel = await host();
    noChannel.registerForTest("secrets", "Secrets", () => {}, { core: true });
    // No host runs or the mod is off; the host holds no such mod; the mod is on without the channel.
    for (const call of [undefined, empty.call.bind(empty), noChannel.call.bind(noChannel)]) {
      const api = throughModCall(call);
      expect(await api.get()).toBeNull();
      expect(await api.set("jira", "tok-123456789")).toEqual(OFF);
      expect(await api.delete("jira")).toEqual(OFF);
      expect(await api.test("jira")).toEqual(OFF);
    }
  });

  it("any other failure still rejects, so the screens say what they said", async () => {
    for (const message of ["ipc gone", 'Mod "tools" is off', "Invalid mod call"]) {
      const api = apiOver(() => Promise.reject(new Error(message)));
      for (const ask of [() => api.get(), () => api.set("jira", "x"), () => api.delete("jira"), () => api.test("jira")]) {
        await expect(ask()).rejects.toThrow(message);
      }
    }
  });

  it("calls main's names with the id and value as given (main checks both), and passes its answer through", async () => {
    const invoke = vi.fn(async (name: string, ..._args: unknown[]) => (name === "set" ? { ok: false, message: "Invalid request" } : { ok: true }));
    const api = apiOver(invoke);
    await api.get();
    expect(await api.set("Jira", "tok-123456789")).toEqual({ ok: false, message: "Invalid request" });
    await api.delete("jira");
    await api.test("jira");
    expect(invoke.mock.calls).toEqual([["get"], ["set", "Jira", "tok-123456789"], ["delete", "jira"], ["test", "jira"]]);
    expect(invoke.mock.calls.map(([name]) => name)).toEqual([...CONNECTIONS_CALLS, CONNECTIONS_TEST_CALL]);
  });

  it("onChange listens on the mod's changed push and unsubscribes", () => {
    const heard: unknown[] = [];
    const off = vi.fn();
    const on = vi.fn((_name: string, _listener: (value: unknown) => void) => off);
    const stop = apiOver(async () => null, on).onChange((v) => heard.push(v));
    expect(on.mock.calls[0]![0]).toBe("changed");
    expect(CONNECTIONS_CHANGED).toBe("changed");
    const view = { connections: [{ id: "jira", label: "Jira API token", set: true }] };
    on.mock.calls[0]![1](view);
    expect(heard).toEqual([view]);
    stop();
    expect(off).toHaveBeenCalled();
  });

  it("main pushes the name onChange listens on", async () => {
    const main = await fs.readFile(path.resolve(__dirname, "../src/main.ts"), "utf8");
    expect(main).toContain("ctx.push(CONNECTIONS_CHANGED");
  });
});
