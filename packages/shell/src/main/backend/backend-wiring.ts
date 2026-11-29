// The app's side of the harness backend: what its `init` is read from, for the backend mod (`ctx.app.backend`) and
// for the core's own wiring, which the core uses only in an app without that mod.
import { electronLauncher } from "@humanharness/blocks";
import type { CoreBackend } from "@humanharness/mod-sdk/core";
import { app } from "electron";
import { type BackendBase, type BackendWiring, backendInitIn, createBackendWiring as wiringOver } from "../../../../mods/backend/src/backend-wiring";
import type { LifecycleDeps } from "../index";

export type { BackendWiring };

/**
 * The base the app is in now, once the pending scope writes have ended; null before setup. Each scope's links are the
 * ones a turn there would use (the scope access's checks), none without linked folders.
 */
async function baseNow(d: LifecycleDeps): Promise<BackendBase | null> {
  await d.scopesSettled();
  const c = await d.validConfig();
  if (!c) return null;
  const base = d.baseOf(c);
  const profile = d.profilesOn() ? (c.profile ?? "") : "";
  const scopes = d.scoped() ? await d.scopeStoreFor(base).list() : [];
  const access = d.linked_()?.access;
  return {
    base,
    language: c.language,
    ...(profile ? { profile } : {}),
    scopes,
    ...(access ? { links: (id: string) => access.entries(id) } : {}),
  };
}

/** `ctx.app.backend`. */
export function coreBackend(d: LifecycleDeps): CoreBackend {
  return {
    get coreVersion() {
      return app.getVersion();
    },
    get launcher() {
      return electronLauncher(process.execPath);
    },
    base: () => baseNow(d),
  };
}

/** Built once in the main entry; `d` reads its state (the start-up blocks' getters) when a call needs it. */
export function createBackendWiring(d: () => LifecycleDeps): BackendWiring {
  /** The backend mod has been here: from then on the core never runs the backend, not even while the mods restart. */
  let modded = false;
  return wiringOver({
    backend: () => {
      modded ||= d().modHost?.has("backend") === true;
      return modded ? null : d().backend;
    },
    quitting: () => d().quitting,
    initNow: async () =>
      backendInitIn(await baseNow(d()), { coreVersion: app.getVersion(), userData: app.getPath("userData"), mock: d().hooks.mock === true }),
  });
}
