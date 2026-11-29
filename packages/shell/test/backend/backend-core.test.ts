// The core's side of the harness backend: what `ctx.app.backend` reads, and the core's own wiring, which stands aside
// once the backend mod is there.
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ userData: "" }));
vi.mock("electron", () => ({ app: { getVersion: () => "9.9.9", getPath: () => electron.userData } }));

import type { LifecycleDeps } from "../../src/main";
import { coreBackend, createBackendWiring } from "../../src/main/backend/backend-wiring";
import { coreAppFor, type CoreAppParts } from "../../src/main/mods/core-app";

beforeEach(async () => {
  electron.userData = await fs.mkdtemp(path.join(os.tmpdir(), "hh-backend-core-"));
});
afterEach(async () => {
  await fs.rm(electron.userData, { recursive: true, force: true });
});

const linked = [{ key: "code", path: "/code", mode: "write", tracked: true }];
const scope = { id: "a", title: "A", createdAt: "x", archived: false, linked };

function deps(o: { config?: object | null; scoped?: boolean; profiles?: boolean; access?: boolean } = {}) {
  const order: string[] = [];
  const supervisor = { start: vi.fn(async () => {}), rebase: vi.fn(async () => {}), scopesChanged: vi.fn(), stop: vi.fn(async () => {}) };
  const host = { has: vi.fn((_id: string) => false) };
  const now = { host: null as typeof host | null };
  const d = {
    scopesSettled: async () => void order.push("settled"),
    validConfig: async () => (order.push("config"), o.config === undefined ? { language: "es", profile: "p1" } : o.config),
    baseOf: () => "/w/base",
    profilesOn: () => o.profiles === true,
    scoped: () => o.scoped === true,
    scopeStoreFor: () => ({ list: async () => [scope] }),
    linked_: () => (o.access ? { access: { entries: async () => [scope] } } : null),
    hooks: { mock: true },
    backend: supervisor,
    quitting: false,
    get modHost() {
      return now.host;
    },
  };
  return { d: d as unknown as LifecycleDeps, supervisor, host, now, order };
}

describe("ctx.app.backend", () => {
  it("reads the base once the pending scope writes ended, with the app's version and launcher", async () => {
    const { d, order } = deps({ scoped: true, profiles: true, access: true });
    const backend = coreBackend(d);
    expect(backend.coreVersion).toBe("9.9.9");
    expect(backend.launcher).toEqual({ command: process.execPath, args: [], env: { ELECTRON_RUN_AS_NODE: "1" } });
    const base = await backend.base();
    expect(base).toMatchObject({ base: "/w/base", language: "es", profile: "p1", scopes: [scope] });
    expect(await base!.links!("a")).toEqual([scope]);
    expect(order).toEqual(["settled", "config"]);
  });

  it("has no scopes, profile or links without them, and nothing before setup", async () => {
    expect(await coreBackend(deps().d).base()).toEqual({ base: "/w/base", language: "es", scopes: [] });
    expect(await coreBackend(deps({ config: null }).d).base()).toBeNull();
  });

  it("reaches a core mod as it is; unwired, it throws only when used", () => {
    const backend = coreBackend(deps().d);
    const parts = { harness: { name: "N" } } as unknown as CoreAppParts;
    expect(coreAppFor({ ...parts, backend }, "backend").backend).toBe(backend);
    const unwired = { ...coreAppFor(parts, "x") };
    expect(() => unwired.backend.coreVersion).toThrow("not wired");
  });
});

describe("the core's backend wiring", () => {
  it("drives the app's supervisor in an app without the mod, with the app's init", async () => {
    const { d, supervisor } = deps();
    await createBackendWiring(() => d).backendReady();
    expect(supervisor.start).toHaveBeenCalledWith({
      folder: "/w/base",
      scopes: [],
      language: "es",
      coreVersion: "9.9.9",
      dataDir: path.join(electron.userData, "backend-data"),
      mock: true,
    });
  });

  it("stands aside while the mod is loaded, and from then on, mods restarting included", async () => {
    const { d, supervisor, host, now } = deps();
    now.host = host;
    host.has.mockImplementation((id) => id === "backend");
    const wiring = createBackendWiring(() => d);
    await wiring.backendReady();
    now.host = null; // the mods are restarting
    await wiring.backendReady();
    await wiring.backendRebase();
    await wiring.backendScopes();
    await wiring.backendLeaveBase();
    for (const fn of [supervisor.start, supervisor.rebase, supervisor.scopesChanged, supervisor.stop]) expect(fn).not.toHaveBeenCalled();
  });
});
