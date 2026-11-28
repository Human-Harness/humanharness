// Runs the mod's ui into the app's own registry, as the shell's renderer entry does. Import it for its effect.
import { startModLoader } from "../../../ui/src";
import { appRegistry } from "../../../ui/src/layout/registry";
import setupInterview from "../src/ui";

const mods = {
  view: async () => ({ mods: [], problems: [] }),
  onChanged: () => () => {},
  onReloaded: () => () => {},
  call: async () => undefined,
  on: () => () => {},
};

startModLoader({ client: { mods }, registry: appRegistry, core: [setupInterview] });
