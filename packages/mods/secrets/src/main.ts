import type { HarnessSecret, HarnessSetupStep } from "@humanharness/harness-sdk";
import { defineMod } from "@humanharness/mod-sdk";
import type { CoreMainCtx, CoreSecrets } from "@humanharness/mod-sdk/core";
import { CONNECTIONS_CHANGED } from "./api";
import { connectStepKind } from "./connect-step";
import { ConnectionsController, type ConnectionTestDeps, type ConnectionsDeps, connectTests } from "./connections";
import { registerConnectionsIpc } from "./connections-ipc";

/** What Test connection takes of the tools mod's service. */
interface ToolsService {
  registry: { call(call: { tool: string; args: unknown; caller: "ui"; scope: null }): ReturnType<ConnectionTestDeps["run"]> };
}

/** The app's key store as the controller takes it, over the declared ids: the only ones there are (S3). */
function storeOf(keys: CoreSecrets, ids: readonly string[]): ConnectionsDeps["store"] {
  return {
    storedHarness: async () => {
      const stored = await Promise.all(ids.map((id) => keys.has(id)));
      return ids.filter((_, i) => stored[i]);
    },
    setHarness: (id, value) => keys.set(id, value),
    deleteHarness: async (id) => {
      await keys.delete(id);
    },
    harnessValues: (wanted) => keys.values(wanted),
  };
}

export default defineMod({
  id: "secrets",
  main(base) {
    const ctx = base as unknown as CoreMainCtx<unknown>;
    const app = ctx.app;
    // A headless run has no app: nothing to answer.
    if (!app) return;
    const keys = (ctx.config as { keys?: HarnessSecret[] } | undefined)?.keys ?? [];
    // With no key: no channel, no step kind, no file (D0).
    if (keys.length === 0) return;
    const harness = app.harnessCode().harness as unknown as { setup?: readonly HarnessSetupStep[] };
    const steps = connectTests(harness.setup);
    const connections = new ConnectionsController({
      secrets: keys,
      store: storeOf(app.secrets, keys.map((k) => k.id)),
      changed: (view) => ctx.push(CONNECTIONS_CHANGED, view),
      ...(steps.length > 0
        ? {
            test: {
              steps,
              file: app.secrets.testsFile(),
              // The tools mod's registry, looked up at each Test: it can be switched on and off.
              run: async (tool) => {
                const tools = ctx.mods.get<ToolsService>("tools");
                return tools ? tools.registry.call({ tool, args: {}, caller: "ui", scope: null }) : { ok: false, error: "Tools are off" };
              },
            },
          }
        : {}),
    });
    // The window's arguments travel as one array.
    registerConnectionsIpc(
      (name, fn) => void ctx.ipc(name, (payload) => (fn as (...args: unknown[]) => unknown)(...(Array.isArray(payload) ? payload : []))),
      connections,
    );
    app.setupStep("connect", connectStepKind(keys, (ids) => connections.allSet(ids)));
  },
});
