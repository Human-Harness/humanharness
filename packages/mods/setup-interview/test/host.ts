// The app's mod host with this mod loaded as a core mod, for its tests.
import { type CoreAppParts, coreAppFor } from "../../../shell/src/main/mods/core-app";
import { type HostDeps, ModHost } from "../../../shell/src/main/mods/host";
import mod from "../src/main";

export async function interviewHost(over: Partial<HostDeps> = {}): Promise<ModHost> {
  const host = new ModHost({
    config: { load: async () => undefined, saveFailed: async () => {} },
    services: () => ({}),
    notice: () => {},
    changed: () => {},
    coreApp: (id) => coreAppFor({ harness: { name: "Tutor" } } as unknown as CoreAppParts, id),
    ...over,
  });
  await host.start([]);
  host.registerForTest("setup-interview", "Setup interview", (ctx) => void mod.main!(ctx as never), { core: true });
  return host;
}
