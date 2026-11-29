import { describe, expect, it } from "vitest";
import { CONNECTIONS_CALLS, CONNECTIONS_TEST_CALL, registerConnectionsIpc } from "../src/connections-ipc";

const VIEW = { connections: [{ id: "jira", label: "Jira API token", set: false }] };

function wire(over: Record<string, unknown> = {}) {
  const handlers = new Map<string, (...args: never[]) => unknown>();
  const calls: unknown[][] = [];
  const rec =
    (name: string, answer: unknown = { ok: true }) =>
    async (...args: unknown[]) => (calls.push([name, ...args]), answer);
  const ctl = { view: rec("view", VIEW), set: rec("set"), delete: rec("delete"), ...over };
  registerConnectionsIpc((ch, fn) => void handlers.set(ch, fn), ctl as never);
  const call = (ch: string, ...args: unknown[]) => (handlers.get(ch) as (...a: unknown[]) => unknown)(...args);
  return { handlers, call, calls };
}

const INVALID = { ok: false, message: "Invalid request" };
const WRONG = { ok: false, message: "Something went wrong" };
const reject = () => Promise.reject(new Error("boom tok-123456789"));

describe("connections IPC (tools spec §9)", () => {
  it("registers exactly CONNECTIONS_CALLS", async () => {
    const w = wire();
    expect([...w.handlers.keys()].sort()).toEqual([...CONNECTIONS_CALLS].sort());
    expect([...CONNECTIONS_CALLS].sort()).toEqual(["delete", "get", "set"]);
    // Well-formed calls reach the controller as they came.
    expect(await w.call("get")).toEqual(VIEW);
    expect(await w.call("set", "jira", "tok-123456789")).toEqual({ ok: true });
    expect(await w.call("delete", "jira")).toEqual({ ok: true });
    expect(w.calls).toEqual([["view"], ["set", "jira", "tok-123456789"], ["delete", "jira"]]);
  });

  it("undeclared, too long or non-string ids are refused", async () => {
    const w = wire();
    expect(await w.call("set", 42, "x")).toEqual(INVALID);
    expect(await w.call("set", "a".repeat(41), "tok-123456789")).toEqual(INVALID);
    expect(await w.call("set", "Jira", "tok-123456789")).toEqual(INVALID);
    expect(await w.call("set", "jira", 42)).toEqual(INVALID);
    expect(await w.call("set", "jira", "x".repeat(8193 * 4 + 1))).toEqual(INVALID);
    expect(await w.call("set", "jira")).toEqual(INVALID);
    expect(await w.call("delete", 42)).toEqual(INVALID);
    expect(await w.call("delete", "a".repeat(41))).toEqual(INVALID);
    expect(await w.call("delete", "../jira")).toEqual(INVALID);
    expect(w.calls).toEqual([]);
  });

  it("a controller that rejects answers a fixed refusal", async () => {
    const w = wire({ view: reject, set: reject, delete: reject });
    expect(await w.call("set", "jira", "tok-123456789")).toEqual(WRONG);
    expect(await w.call("delete", "jira")).toEqual(WRONG);
    expect(await w.call("get")).toBeNull();
  });
});

describe("the test call (tools spec §9, slice 2)", () => {
  it("D0: registered only when a connect step names a test", () => {
    expect(CONNECTIONS_TEST_CALL).toBe("test");
    expect(wire().handlers.has(CONNECTIONS_TEST_CALL)).toBe(false);
    expect(wire({ testable: false, test: async () => ({ ok: true }) }).handlers.has(CONNECTIONS_TEST_CALL)).toBe(false);
    const w = wire({ testable: true, test: async () => ({ ok: true }) });
    expect([...w.handlers.keys()].sort()).toEqual([...CONNECTIONS_CALLS, CONNECTIONS_TEST_CALL].sort());
  });

  it("passes a well-formed id to the controller and its answer back", async () => {
    const calls: unknown[] = [];
    const w = wire({ testable: true, test: async (id: string) => (calls.push(id), { ok: false, message: "401 Unauthorized" }) });
    expect(await w.call(CONNECTIONS_TEST_CALL, "jira")).toEqual({ ok: false, message: "401 Unauthorized" });
    expect(calls).toEqual(["jira"]);
  });

  it("refuses a malformed id and answers a fixed refusal when the controller rejects", async () => {
    const calls: unknown[] = [];
    const w = wire({ testable: true, test: async (id: string) => (calls.push(id), { ok: true }) });
    for (const id of [42, undefined, "Jira", "../jira", "a".repeat(41)]) expect(await w.call(CONNECTIONS_TEST_CALL, id)).toEqual(INVALID);
    expect(calls).toEqual([]);
    expect(await wire({ testable: true, test: reject }).call(CONNECTIONS_TEST_CALL, "jira")).toEqual(WRONG);
  });
});
