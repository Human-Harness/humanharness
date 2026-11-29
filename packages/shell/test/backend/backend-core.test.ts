// The core's side of the harness backend: what `ctx.app.backend` reads. The backend itself is the backend mod's.
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getVersion: () => "9.9.9" } }));

import type { LifecycleDeps } from "../../src/main";
import { coreBackend } from "../../src/main/mods/core-backend";
import { coreAppFor, type CoreAppParts } from "../../src/main/mods/core-app";

const linked = [{ key: "code", path: "/code", mode: "write", tracked: true }];
const scope = { id: "a", title: "A", createdAt: "x", archived: false, linked };

function deps(o: { config?: object | null; scoped?: boolean; profiles?: boolean; access?: boolean } = {}) {
  const order: string[] = [];
  const d = {
    scopesSettled: async () => void order.push("settled"),
    validConfig: async () => (order.push("config"), o.config === undefined ? { language: "es", profile: "p1" } : o.config),
    baseOf: () => "/w/base",
    profilesOn: () => o.profiles === true,
    scoped: () => o.scoped === true,
    scopeStoreFor: () => ({ list: async () => [scope] }),
    linked_: () => (o.access ? { access: { entries: async () => [scope] } } : null),
  };
  return { d: d as unknown as LifecycleDeps, order };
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
