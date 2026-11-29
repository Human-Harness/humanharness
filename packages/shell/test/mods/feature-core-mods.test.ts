// The core mods of mods step 6a (tools, secrets, backend): off unless declared, built and loaded like any core mod,
// and with nothing to do in a headless run.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MAIN_SHARED_MODULES } from "@humanharness/mod-sdk/bundle";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCoreMods } from "../../src/main/mods/bundle";
import { CORE_MOD_SWITCHES, coreModOn } from "../../src/main/mods/core-mods";
import { type HostDeps, ModHost } from "../../src/main/mods/host";
import { resolveMods } from "../../src/main/mods/resolve";

const IDS = ["tools", "secrets", "backend"];
const repo = path.resolve(import.meta.dirname, "../../..");

let tmp: string;
beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-feature-mods-"));
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true }));

/** The app's host over the three built mods, for a harness declaring `declared`. */
async function started(declared: Record<string, Record<string, unknown>> | undefined, over: Partial<HostDeps> = {}) {
  const dest = path.join(tmp, "core-mods");
  await buildCoreMods(path.join(repo, "mods"), dest, IDS);
  const core = Object.fromEntries(IDS.map((id) => [id, { dir: path.join(dest, id) }]));
  const { mods, problems } = await resolveMods({ declared, harnessModsDir: path.join(tmp, "none"), local: [], core });
  expect(problems).toEqual([]);
  (globalThis as { __hhMainModules?: unknown }).__hhMainModules = MAIN_SHARED_MODULES;
  const handle = vi.fn(() => () => {});
  const h = new ModHost({
    config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) },
    services: () => ({}),
    notice: vi.fn(),
    changed: vi.fn(),
    handle,
    ...over,
  } as HostDeps);
  await h.start(mods);
  return { h, handle };
}

const on = (h: ModHost) => Object.fromEntries(h.view().map((m) => [m.id, m.on]));

describe("the tools, secrets and backend core mods", () => {
  it("are core mods that are off by default", () => {
    for (const id of IDS) {
      expect(Object.hasOwn(CORE_MOD_SWITCHES, id), id).toBe(true);
      expect(coreModOn(id), id).toBe(false);
    }
  });

  it("are listed, off, for a harness that declares none of them", async () => {
    const { h } = await started(undefined);
    expect(on(h)).toEqual({ tools: false, secrets: false, backend: false });
    expect(h.view().filter((m) => m.problem !== undefined || m.failed !== undefined)).toEqual([]);
  }, 60_000);

  it("are on for a harness that declares them, and register nothing yet", async () => {
    // Each with nothing to serve: no tools, no keys, no backend entry (main.test.ts of each covers the rest).
    const { h, handle } = await started({ tools: {}, secrets: { keys: [] }, backend: {} }, { coreApp: () => ({}) as never });
    expect(on(h)).toEqual({ tools: true, secrets: true, backend: true });
    expect(h.view().filter((m) => m.problem !== undefined || m.failed !== undefined)).toEqual([]);
    expect(h.view().map((m) => m.registers)).toEqual([0, 1, 2].map(() => ({ hooks: [], ipc: [] })));
    expect(handle).not.toHaveBeenCalled();
  }, 60_000);

  it("load in a headless run, where there is no app", async () => {
    const { h } = await started({ tools: {}, secrets: {}, backend: {} });
    expect(on(h)).toEqual({ tools: true, secrets: true, backend: true });
    expect(h.view().filter((m) => m.problem !== undefined || m.failed !== undefined)).toEqual([]);
  }, 60_000);

  it("each has a README whose first paragraph says it is off unless declared", async () => {
    for (const id of IDS) {
      const readme = await fs.readFile(path.join(repo, "mods", id, "README.md"), "utf8");
      expect(readme.split("\n\n")[1], id).toMatch(/is a core mod: it ships with the app and is off unless the harness declares it/);
      expect(readme, id).toContain("## For agents");
    }
  });
});
