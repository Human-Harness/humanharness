import { type ReactElement, createElement } from "react";
import secrets from "../../mods/secrets/src/ui";
import { startModLoader } from "../src";
import { ModBlocksProvider, createBlockRegistry } from "../src/layout/registry";
import type { BlockRegistry } from "../src/layout/registry";
import { renderIn as uiRenderIn } from "./render";

const mods = {
  view: async () => ({ mods: [], problems: [] }),
  onChanged: () => () => {},
  onReloaded: () => () => {},
  call: async () => undefined,
  on: () => () => {},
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
