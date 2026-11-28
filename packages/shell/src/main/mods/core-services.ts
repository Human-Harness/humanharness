import path from "node:path";
import type { EngineDef, ModelProfile } from "@humanharness/engines";
import type { PickInput } from "@humanharness/policies";
import { type ConfiguredApp, isConfigured } from "@humanharness/protocol";
import type { ConfigStore } from "../config";
import { cleanModels } from "../models";
import { UsageLog } from "../usage-log";
import type { CoreServiceParts } from "./core-app";

/** What the services read from the main entry; `config` is a getter, as the store is made at "ready". */
export interface CoreServicesDeps {
  userData: string;
  mock: boolean;
  /** The folder of the built main entry. */
  here: string;
  config(): ConfigStore;
  translateEngine(fresh?: boolean): Promise<EngineDef | null>;
  pickProfile(policyId: string | undefined, input: Omit<PickInput, "offer">): Promise<ModelProfile>;
  validConfig(): Promise<ConfiguredApp | null>;
  baseOf(c: { folder: string; profile?: string }): string;
}

/** The app's services behind a translating core mod's `ctx.app` (core-app.ts), over the main entry's own wiring. */
export function coreServices(d: CoreServicesDeps): CoreServiceParts {
  return {
    userData: d.userData,
    mock: d.mock,
    language: {
      get: async () => {
        const c = await d.config().load();
        return { ...(c.language !== undefined ? { language: c.language } : {}), offered: c.languageOffered === true };
      },
      save: async (tag) => void (await d.config().save({ language: tag })),
      answerOffer: async () => void (await d.config().save({ languageOffered: true })),
    },
    engineReady: (fresh) => d.translateEngine(fresh),
    // The saved config, not validConfig(): with profiles and none active there is no base, but the engine is set up.
    configuredEngine: async () => {
      const c = await d.config().load();
      return isConfigured(c) ? c.engineId : null;
    },
    pickProfile: async (policyId, input) => {
      const c = await d.config().load();
      return d.pickProfile(policyId ?? c.policies?.model, { ...input, models: cleanModels(c.models) });
    },
    mainEntry: (name) => path.join(d.here, `${name}.js`),
    appendUsage: async (line) => {
      const c = await d.validConfig();
      if (c) await new UsageLog(d.baseOf(c)).append(line);
    },
  };
}
