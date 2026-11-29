import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CoreBackendBase } from "@humanharness/mod-sdk/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mod from "../src/main";

const fixtures = path.resolve(__dirname, "fixtures/backends");

let root: string;
const running: (() => unknown)[] = [];
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "hh-backend-main-"));
});
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
  await fs.rm(root, { recursive: true, force: true });
});

type Handler = (...args: unknown[]) => unknown;
type Hook = "appReady" | "baseLeave" | "baseRebase" | "scopesChanged" | "close" | "dispose";

function wire(o: { entry?: string | null } = {}) {
  const entry = o.entry === undefined ? "inits.mjs" : o.entry;
  const hooks = new Map<Hook, () => unknown>();
  const seen = { handles: new Map<string, Handler>(), pushed: [] as { channel: string; value: unknown }[], bases: 0 };
  const now = { quitting: false, base: { base: "/w/one", language: "es", scopes: [] } as CoreBackendBase | null };
  const app = {
    userData: root,
    mock: true,
    folder: { quitting: () => now.quitting },
    backend: {
      coreVersion: "1.2.3",
      launcher: { command: process.execPath, args: [], env: {} },
      base: async () => (seen.bases++, now.base),
    },
    harnessCode: () => ({ harness: { id: "notes", root: fixtures, ...(entry === null ? {} : { backend: entry }) } }),
  };
  const hook = (name: Hook) => (fn: () => unknown) => (hooks.set(name, fn), () => {});
  const ctx = {
    config: entry === null ? {} : { entry },
    app,
    ipc: (name: string, fn: Handler) => (seen.handles.set(name, fn), () => {}),
    push: (channel: string, value: unknown) => void seen.pushed.push({ channel, value }),
    on: {
      appReady: hook("appReady"),
      baseLeave: hook("baseLeave"),
      baseRebase: hook("baseRebase"),
      scopesChanged: hook("scopesChanged"),
      close: hook("close"),
      dispose: hook("dispose"),
    },
  };
  const run = () => (mod as unknown as { main(ctx: unknown): unknown }).main(ctx);
  // The window's arguments travel as one list.
  const call = async (name: string, ...args: unknown[]) => seen.handles.get(name)!(args);
  const say = async (name: Hook) => hooks.get(name)!();
  running.push(() => hooks.get("close")?.());
  const state = () => call("state");
  const init = () => call("call", "startedWith", null) as Promise<{ folder: string; scopes: unknown[] }>;
  const states = () => seen.pushed.filter((p) => p.channel === "state").map((p) => p.value);
  return { run, call, say, state, init, states, seen, now, hooks };
}

const until = (fn: () => Promise<unknown>) => vi.waitFor(fn, { timeout: 10_000, interval: 20 });

describe("the backend mod's main", () => {
  it("does nothing in a headless run (no app)", async () => {
    const touched = vi.fn();
    const ctx = new Proxy({}, { get: (_t, key) => (key === "app" || key === "then" ? undefined : (touched(key), () => {})) });
    await (mod as unknown as { main(ctx: unknown): unknown }).main(ctx);
    expect(touched).not.toHaveBeenCalled();
  });

  it("registers nothing for a harness without a backend (D0)", async () => {
    const { run, seen, hooks } = wire({ entry: null });
    await run();
    expect([seen.handles.size, hooks.size, seen.pushed.length, seen.bases]).toEqual([0, 0, 0, 0]);
  });

  it("answers the backend's three names, and starts nothing until the app is ready", async () => {
    const { run, state, seen } = wire();
    const ran = run();
    // Registered as main runs, before anything is awaited: the window may call at once.
    expect([...seen.handles.keys()].sort()).toEqual(["call", "restart", "state"]);
    await ran;
    expect(await state()).toBe("stopped");
    expect([seen.pushed.length, seen.bases]).toEqual([0, 0]);
  });

  it("starts at appReady with the app's init, its data folder made, and only once", async () => {
    const { run, say, state, init, states } = wire();
    await run();
    await say("appReady");
    expect(await state()).toBe("running");
    const dataDir = path.join(root, "backend-data");
    expect(await init()).toEqual({ folder: "/w/one", scopes: [], language: "es", coreVersion: "1.2.3", dataDir, mock: true });
    expect((await fs.stat(dataDir)).isDirectory()).toBe(true);
    await say("appReady");
    expect(states()).toEqual(["starting", "running"]);
  });

  it("does not start before setup, nor while the app quits", async () => {
    const { run, say, state, states, now } = wire();
    await run();
    now.base = null;
    await say("appReady");
    expect(await state()).toBe("stopped");
    now.base = { base: "/w/one", language: "en", scopes: [] };
    now.quitting = true;
    await say("appReady");
    await say("baseRebase");
    expect(await state()).toBe("stopped");
    expect(states()).toEqual([]);
  });

  it("stops when the base is left, and starts again in the new one", async () => {
    const { run, say, state, init, now } = wire();
    await run();
    await say("appReady");
    await say("baseLeave");
    // Awaited: it is stopped by the time the move goes on.
    expect(await state()).toBe("stopped");
    now.base = { base: "/w/two", language: "es", profile: "p1", scopes: [] };
    await say("baseRebase");
    await until(async () => expect(await state()).toBe("running"));
    expect(await init()).toMatchObject({ folder: "/w/two", dataDir: path.join(root, "backend-data", "p1") });
  });

  it("starts with the scopes and the links the app vouches for", async () => {
    const { run, say, init, now, call } = wire();
    await run();
    await say("appReady");
    const linked = [{ key: "code", path: "/code", mode: "write" as const, tracked: true }];
    const scope = { id: "a", title: "A", createdAt: "x", archived: false, linked };
    now.base = { base: "/w/one", language: "es", scopes: [scope], links: async () => [scope] };
    await say("scopesChanged");
    // The same process, still up (the fixture keeps the init it started with).
    expect(await call("call", "echo", { n: 1 })).toEqual({ n: 1 });
    expect(await init()).toMatchObject({ scopes: [] });
    await say("baseRebase");
    await until(async () => expect((await init()).scopes).toEqual([{ id: "a", title: "A", linked: [{ key: "code", path: "/code", mode: "write" }] }]));
  });

  it("stops for good on close: nothing starts it again", async () => {
    const { run, say, state } = wire();
    await run();
    await say("appReady");
    await say("close");
    expect(await state()).toBe("stopped");
    await say("baseRebase");
    await new Promise((r) => setTimeout(r, 50));
    expect(await state()).toBe("stopped");
  });

  it("stops when the mod is turned off", async () => {
    const { run, say, state } = wire();
    await run();
    await say("appReady");
    await say("dispose");
    await until(async () => expect(await state()).toBe("stopped"));
  });
});
