import { type ReactElement, createElement } from "react";
import secrets from "../../mods/secrets/src/ui";
import { newestFakeClient } from "./fake-client";
import { startModLoader } from "../src";
import { ModBlocksProvider, createBlockRegistry } from "../src/layout/registry";
import type { BlockRegistry } from "../src/layout/registry";
import { renderIn as uiRenderIn } from "./render";

const mods = {
  view: async () => ({ mods: [], problems: [] }),
  onChanged: () => () => {},
  onReloaded: () => () => {},
  // The mod's ipc and push, answered by the newest FakeClient's `connections` (what main's handlers answer in the app).
  call: async (_id: string, name: string, payload?: unknown) => {
    const api = newestFakeClient()?.connections as unknown as Record<string, ((...a: unknown[]) => unknown) | undefined> | undefined;
    const answer = api?.[name];
    if (!answer) throw new Error(`no such call ${name}`);
    return answer(...(Array.isArray(payload) ? payload : []));
  },
  on: (_id: string, name: string, fn: (value: unknown) => void) => {
    const api = newestFakeClient()?.connections;
    return name === "changed" && api ? api.onChange(fn as never) : () => {};
  },
};

/** A registry that holds what the `secrets` core mod registers (Connections, the connect step), run by the mod loader. */
export function secretsRegistry(registry: BlockRegistry = createBlockRegistry()): BlockRegistry {
  startModLoader({ client: { mods }, registry, core: [secrets] });
  return registry;
}

const shared = secretsRegistry();

/** `renderIn`, inside a provider whose registry holds the secrets mod's registrations. */
export const renderIn = (language: string, ui: ReactElement, options?: Parameters<typeof uiRenderIn>[2]) =>
  uiRenderIn(language, createElement(ModBlocksProvider, { registry: shared, children: ui }), options);
