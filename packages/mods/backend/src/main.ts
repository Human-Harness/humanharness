import type { LoadedHarness } from "@humanharness/harness-sdk";
import { defineMod } from "@humanharness/mod-sdk";
import type { CoreMainCtx } from "@humanharness/mod-sdk/core";
import type { ScopeEntry } from "@humanharness/workspace";
import { buildBackend, registerBackendIpc } from "./backend-ipc";
import { type BackendBase, backendInitIn, createBackendWiring } from "./backend-wiring";

export default defineMod({
  id: "backend",
  main(base) {
    const ctx = base as unknown as CoreMainCtx<unknown>;
    // A headless run has no app: no backend runs there.
    const app = ctx.app;
    if (!app) return;
    // No config: the harness declares no backend, and nothing is registered (D0).
    if (typeof (ctx.config as { entry?: unknown } | undefined)?.entry !== "string") return;
    const backend = buildBackend(app.harnessCode().harness as unknown as LoadedHarness, {
      userData: app.userData,
      launcher: app.backend.launcher,
      send: (name, value) => ctx.push(name, value),
    });
    if (!backend) return;
    // The window's arguments travel as one list. Registered here, before anything is awaited.
    registerBackendIpc((name, fn) => void ctx.ipc(name, (payload) => (fn as (...args: unknown[]) => unknown)(...(Array.isArray(payload) ? payload : []))), { supervisor: backend });

    const wiring = createBackendWiring({
      backend: () => backend,
      quitting: () => app.folder.quitting(),
      initNow: async () =>
        backendInitIn((await app.backend.base()) as (Omit<BackendBase, "scopes" | "links"> & { scopes: ScopeEntry[]; links?: BackendBase["links"] }) | null, {
          coreVersion: app.backend.coreVersion,
          userData: app.userData,
          mock: app.mock,
        }),
    });
    const logged = (what: string) => (err: unknown) => console.error(`[backend] ${what}`, err);
    // The app awaits only `baseLeave`: a backend's start never holds it up.
    ctx.on.appReady(() => wiring.backendReady().catch(logged("Could not start the backend")));
    ctx.on.baseLeave(() => wiring.backendLeaveBase());
    ctx.on.baseRebase(() => wiring.backendRebase().catch(logged("Could not start the backend after the base changed")));
    ctx.on.scopesChanged(() => wiring.backendScopes().catch(logged("Could not tell the backend the scopes")));
    // For good (SIGTERM, SIGKILL after the grace period): nothing starts it again while the app quits.
    const end = () => backend.stop({ quit: true }).catch(logged("Could not stop the backend"));
    ctx.on.close(end);
    // Turned off while the app runs: its process goes with the mod.
    ctx.on.dispose?.(() => void end());
  },
});
