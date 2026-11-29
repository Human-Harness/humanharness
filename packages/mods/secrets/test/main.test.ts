import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CoreSetupStep, CoreSetupStepKind, CoreSetupStepServices } from "@humanharness/mod-sdk/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mod from "../src/main";

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "hh-secrets-main-"));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const KEY = "tok-123456789-secret";
const KEYS = [
  { id: "jira", label: "Jira API token", help: "Paste it." },
  { id: "github", label: "GitHub token" },
];
const CONNECT = { id: "jira", kind: "connect", label: "Connect Jira", required: true, secrets: ["jira"], test: "whoami" };
const services = {} as CoreSetupStepServices;

type Handler = (...args: unknown[]) => unknown;
type ToolsService = { registry: { call(call: unknown): Promise<unknown> } };

function wire(o: { keys?: unknown[]; setup?: unknown[]; tools?: () => ToolsService | undefined } = {}) {
  const stored = new Map<string, string>();
  const seen = {
    handles: new Map<string, Handler>(),
    pushed: [] as { channel: string; value: unknown }[],
    kinds: new Map<string, CoreSetupStepKind>(),
    asked: [] as string[],
  };
  const app = {
    secrets: {
      has: async (id: string) => stored.has(id),
      set: async (id: string, value: string) => (stored.set(id, value), { ok: true as const }),
      delete: async (id: string) => (stored.delete(id), { ok: true as const }),
      values: async (ids: readonly string[]) => Object.fromEntries(ids.filter((i) => stored.has(i)).map((i) => [i, stored.get(i)!])),
      testsFile: () => path.join(root, "connections.json"),
    },
    setupStep: (kind: string, provider: CoreSetupStepKind) => (seen.kinds.set(kind, provider), () => {}),
    harnessCode: () => ({ harness: { id: "notes", setup: o.setup ?? [] } }),
  };
  const keys = o.keys ?? KEYS;
  const ctx = {
    config: { keys },
    app,
    handle: (channel: string, fn: Handler) => (seen.handles.set(channel, fn), () => {}),
    push: (channel: string, value: unknown) => void seen.pushed.push({ channel, value }),
    mods: { get: (id: string) => (seen.asked.push(id), id === "tools" ? o.tools?.() : undefined) },
    on: {},
  };
  const run = () => (mod as unknown as { main(ctx: unknown): unknown }).main(ctx);
  const call = async (channel: string, ...args: unknown[]) => seen.handles.get(channel)!(...args);
  return { run, call, seen, stored };
}

describe("the secrets mod's main", () => {
  it("does nothing in a headless run (no app)", async () => {
    const touched = vi.fn();
    const ctx = new Proxy({}, { get: (_t, key) => (key === "app" || key === "then" ? undefined : (touched(key), () => {})) });
    await (mod as unknown as { main(ctx: unknown): unknown }).main(ctx);
    expect(touched).not.toHaveBeenCalled();
  });

  it("registers nothing for a harness with no key (D0)", async () => {
    const { run, seen } = wire({ keys: [] });
    await run();
    expect([seen.handles.size, seen.kinds.size, seen.pushed.length]).toEqual([0, 0, 0]);
  });

  it("answers the Connections channels and serves the connect step; Test only when a step names one", async () => {
    const plain = wire({ setup: [{ ...CONNECT, test: undefined }] });
    await plain.run();
    expect([...plain.seen.handles.keys()].sort()).toEqual(["hh:connectionsDelete", "hh:connectionsGet", "hh:connectionsSet"]);
    expect([...plain.seen.kinds.keys()]).toEqual(["connect"]);
    const tested = wire({ setup: [CONNECT] });
    await tested.run();
    expect([...tested.seen.handles.keys()].sort()).toEqual(["hh:connectionsDelete", "hh:connectionsGet", "hh:connectionsSet", "hh:connectionsTest"]);
  });

  it("a key goes in and never comes out to the window (S1)", async () => {
    const { run, call, seen, stored } = wire();
    await run();
    expect(await call("hh:connectionsSet", "jira", KEY)).toEqual({ ok: true });
    expect(stored.get("jira")).toBe(KEY);
    const view = await call("hh:connectionsGet");
    expect(view).toEqual({ connections: [{ ...KEYS[0], set: true }, { ...KEYS[1], set: false }] });
    expect(seen.pushed).toEqual([{ channel: "hh:connectionsChange", value: view }]);
    expect(JSON.stringify([view, seen.pushed])).not.toContain(KEY);
    expect(await call("hh:connectionsDelete", "jira")).toEqual({ ok: true });
    expect(stored.size).toBe(0);
  });

  it("only a declared key is touched (S3)", async () => {
    const { run, call, stored } = wire();
    await run();
    expect(await call("hh:connectionsSet", "slack", KEY)).toEqual({ ok: false, message: "This harness declares no such key" });
    expect(stored.size).toBe(0);
  });

  it("the connect step is done once its keys are set, and its view has no value", async () => {
    const { run, call, seen } = wire({ setup: [CONNECT] });
    await run();
    const kind = seen.kinds.get("connect")!;
    expect(await kind.complete(CONNECT as CoreSetupStep, services)).toEqual({ ok: false, reason: "incomplete" });
    await call("hh:connectionsSet", "jira", KEY);
    expect(await kind.complete(CONNECT as CoreSetupStep, services)).toEqual({ ok: true });
    expect(kind.view(CONNECT as CoreSetupStep, {})).toEqual({ secrets: [KEYS[0]] });
  });

  it("Test runs the step's tool through the tools mod, as the UI in no scope, and hides the key in its error", async () => {
    const calls: unknown[] = [];
    const { run, call, seen } = wire({ setup: [CONNECT], tools: () => ({ registry: { call: async (c) => (calls.push(c), { ok: false, error: `Refused ${KEY}` }) } }) });
    await run();
    await call("hh:connectionsSet", "jira", KEY);
    const answer = (await call("hh:connectionsTest", "jira")) as { ok: boolean; message: string };
    expect(calls).toEqual([{ tool: "whoami", args: {}, caller: "ui", scope: null }]);
    expect(answer.ok).toBe(false);
    expect(JSON.stringify([answer, seen.pushed, await fs.readFile(path.join(root, "connections.json"), "utf8")])).not.toContain(KEY);
  });

  it("Test answers that tools are off without the tools mod, looked up at each Test", async () => {
    let tools: ToolsService | undefined;
    const { run, call, seen } = wire({ setup: [CONNECT], tools: () => tools });
    await run();
    expect(seen.asked).toEqual([]);
    expect(await call("hh:connectionsTest", "jira")).toEqual({ ok: false, message: "Tools are off" });
    tools = { registry: { call: async () => ({ ok: true, result: null }) } };
    expect(await call("hh:connectionsTest", "jira")).toEqual({ ok: true });
  });
});
