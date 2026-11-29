// `ctx.app.backend`: what the mod that runs the harness's backend builds its `init` from.
import { electronLauncher } from "@humanharness/blocks";
import type { CoreBackend, CoreBackendBase } from "@humanharness/mod-sdk/core";
import { app } from "electron";
import type { LifecycleDeps } from "../index";

type Used = "scopesSettled" | "validConfig" | "baseOf" | "profilesOn" | "scoped" | "scopeStoreFor" | "linked_";

/**
 * The base the app is in now, once the pending scope writes have ended; null before setup. Each scope's links are the
 * ones a turn there would use (the scope access's checks), none without linked folders.
 */
async function baseNow(d: Pick<LifecycleDeps, Used>): Promise<CoreBackendBase | null> {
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

export function coreBackend(d: Pick<LifecycleDeps, Used>): CoreBackend {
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
