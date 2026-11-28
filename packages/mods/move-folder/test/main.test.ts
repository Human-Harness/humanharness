// The mod's main: its own `move` call, which runs the move inside the app's exclusive folder service.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CoreFolderTools } from "@humanharness/mod-sdk/core";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { pluginStateKey } from "../../../shell/src/main/plugin-state";
import { moveApi } from "../src/api";
import mod from "../src/main";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hh-")));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

type Work = (from: string, tools: CoreFolderTools) => Promise<unknown>;

/** The mod started on a fake app whose exclusive service runs the work at once on a real folder. */
function start(o: { quitting?: boolean; keepOld?: boolean } = {}) {
  const base = fs.mkdtempSync(path.join(root, "m-"));
  const from = path.join(base, "Work");
  const to = path.join(base, "Drive", "Work");
  fs.mkdirSync(from);
  fs.mkdirSync(path.dirname(to));
  fs.writeFileSync(path.join(from, "a.md"), "1");
  const saveFolder = vi.fn(async () => {});
  const tools: CoreFolderTools = {
    pluginStateKey,
    check: async () => null,
    tracked: async () => ["a.md"],
    saveFolder,
    historyDir: (folder) => path.join(base, "histories", path.basename(path.dirname(folder))),
    trash: async (p) => {
      if (o.keepOld) throw new Error("no Trash");
      fs.rmSync(p, { recursive: true });
    },
  };
  const runs: string[] = [];
  const exclusive = vi.fn(async (work: Work, options?: { precheck?: Work }) => {
    try {
      await options?.precheck?.(from, tools);
      runs.push("work");
      return { ok: true, from, done: await work(from, tools), state: { moved: true } };
    } catch (err) {
      return { ok: false, error: (err as { code: string }).code, state: { moved: false } };
    }
  });
  const handlers = new Map<string, (to: unknown) => Promise<unknown>>();
  const app = { userData: path.join(base, "userData"), folder: { quitting: () => o.quitting === true, exclusive } };
  mod.main?.({ app, ipc: (name: string, fn: (to: unknown) => Promise<unknown>) => void handlers.set(name, fn) } as never);
  return { from, to, runs, exclusive, saveFolder, handlers, move: (target: unknown) => handlers.get("move")!(target) };
}

describe("the move-folder mod's main", () => {
  it("registers its own `move` call, and nothing on a headless run", () => {
    expect([...start().handlers.keys()]).toEqual(["move"]);
    const ipc = vi.fn();
    mod.main?.({ ipc } as never);
    expect(ipc).not.toHaveBeenCalled();
  });

  it("is what the ui calls: the path goes as it is, and the answer or the rejection comes back", async () => {
    const t = start();
    const call = vi.fn(async (name: string, payload?: unknown) => t.handlers.get(name)!(payload));
    expect(await moveApi({ call }).move(t.to)).toEqual({ ok: true, state: { moved: true } });
    expect(call.mock.calls).toEqual([["move", t.to]]);
    // With the mod off the call rejects: the notice reads that as a failed move.
    await expect(moveApi({ call: async () => Promise.reject(new Error('Mod "move-folder" is off')) }).move(t.to)).rejects.toThrow("is off");
  });

  it("moves the folder inside the exclusive service and answers the new state", async () => {
    const t = start();
    expect(await t.move(t.to)).toEqual({ ok: true, state: { moved: true } });
    expect(fs.readFileSync(path.join(t.to, "a.md"), "utf8")).toBe("1");
    expect(fs.existsSync(t.from)).toBe(false);
    expect(t.saveFolder).toHaveBeenCalledWith(t.to);
  });

  it("says where the old folder stayed", async () => {
    const t = start({ keepOld: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await t.move(t.to)).toEqual({ ok: true, state: { moved: true }, leftBehind: t.from });
  });

  it("checks the new place first, and passes the service's refusal on", async () => {
    const t = start();
    fs.mkdirSync(t.to);
    fs.writeFileSync(path.join(t.to, "taken"), "x");
    expect(await t.move(t.to)).toEqual({ ok: false, error: "exists", state: { moved: false } });
    expect(t.runs).toEqual([]);
  });

  it("refuses what is not a usable path, and anything while the app closes", async () => {
    const t = start();
    for (const bad of [1, "relative/Work", `/${"a".repeat(1000)}`, "/a\0b"]) expect(await t.move(bad)).toEqual({ ok: false, error: "unsuitable" });
    expect(t.exclusive).not.toHaveBeenCalled();
    await expect(start({ quitting: true }).move("/x")).rejects.toThrow("The app is closing");
  });
});
