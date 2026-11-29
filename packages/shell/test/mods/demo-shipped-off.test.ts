import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadHarness } from "@humanharness/harness-sdk";
import { MAIN_SHARED_MODULES, buildHarnessMods } from "@humanharness/mod-sdk/bundle";
import { afterAll, describe, expect, it, vi } from "vitest";
import { CORE_MODS } from "../../src/main/mods/core-mods";
import { ModHost } from "../../src/main/mods/host";
import { resolveMods } from "../../src/main/mods/resolve";

// The demo ships its on-this-day mod off: a normal demo run, with no switch of the person's, never asks the feed.
const demo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../harnesses/demo");
const ID = "on-this-day";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "hh-demo-off-"));
afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the demo's on-this-day mod", { timeout: 60_000 }, () => {
  it("is shipped off, so a normal run does not call the feed; turned on, it does", async () => {
    // Never the network: every request is recorded and refused.
    const asked = vi.fn(async (url: string): Promise<Response> => {
      throw new Error(`no network in a test: ${url}`);
    });
    vi.stubGlobal("fetch", asked);
    const harness = await loadHarness(path.join(demo, "harness.config.ts"));
    expect(Object.keys(harness.mods ?? {})).not.toContain(ID);

    const g = globalThis as { __hhMainModules?: Record<string, unknown> };
    g.__hhMainModules = { ...g.__hhMainModules, ...MAIN_SHARED_MODULES };
    const built = path.join(root, "mods");
    expect((await buildHarnessMods({ modsDir: path.join(demo, "mods"), outDir: built, skip: [] })).problems).toEqual([]);
    const { mods } = await resolveMods({ declared: harness.mods, harnessModsDir: path.join(demo, "mods"), harnessBuiltDir: built, local: [], core: CORE_MODS, listUndeclared: true });
    const own = mods.filter((m) => m.json.id === ID);
    const stored = new Map<string, unknown>();
    const host = new ModHost({
      config: { load: async () => undefined, saveFailed: async () => undefined },
      services: () => ({ storage: { get: async <T>(k: string) => stored.get(k) as T | undefined, set: async (k: string, v: unknown) => void stored.set(k, v) } as never, tasks: { running: async () => null }, log: () => undefined, fixtures: false }),
      notice: () => undefined,
      changed: () => undefined,
    });
    await host.start(own);
    host.startDaily();
    try {
      expect(host.view()).toEqual([expect.objectContaining({ id: ID, origin: "harness", on: false, registers: { hooks: [], ipc: [] } })]);
      expect(host.view()[0].problem).toBeUndefined();
      expect(await host.ipc(ID, "events", undefined)).toMatchObject({ ok: false });
      expect(asked).not.toHaveBeenCalled();

      // The same run with the person's switch: the request is made, so the silence above is the switch's.
      await host.set(ID, true);
      expect(host.view()[0]).toMatchObject({ on: true });
      await host.ipc(ID, "events", undefined);
      expect(asked.mock.calls[0]?.[0]).toMatch(/^https:\/\/api\.wikimedia\.org\//);
    } finally {
      await host.stop();
    }
  });
});
