import backend from "../../mods/backend/src/ui";
import { startModLoader } from "../src";
import type { BlockRegistry } from "../src/layout/registry";

const mods = {
  view: async () => ({ mods: [], problems: [] }),
  onChanged: () => () => {},
  onReloaded: () => () => {},
  call: async () => undefined,
  on: () => () => {},
};

/** Adds what the `backend` core mod registers (its card) to `registry`, run by the mod loader. */
export function backendRegistry(registry: BlockRegistry): BlockRegistry {
  startModLoader({ client: { mods }, registry, core: [backend] });
  return registry;
}
