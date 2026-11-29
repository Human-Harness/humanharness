// A core mod's `ctx.app.secrets`: the harness's own keys, over the app's one SecretStore (tools spec §9, S1-S6).
import { type CoreSecretAnswer, type CoreSecrets, NO_SUCH_KEY } from "@humanharness/mod-sdk/core";
import type { SecretStore } from "../secrets/secret-store";

export interface CoreSecretParts {
  /** The ids of the manifest's keys ([] without any: the store is then never asked for, D0). */
  declared: readonly string[];
  /** The app's one store, built when first asked for; null when the app has none. */
  store(): Pick<SecretStore, "storedHarness" | "setHarness" | "deleteHarness" | "harnessValues"> | null;
  /** `connections.json`'s path in the app's folder for this harness. */
  testsFile?: string;
}

export function coreSecrets(p: CoreSecretParts | undefined): CoreSecrets {
  const declared = (id: string) => p?.declared.includes(id) ?? false;
  const store = () => {
    const s = p!.store();
    if (!s) throw new Error("This key can't be stored");
    return s;
  };
  const only = (ids: readonly string[]) => {
    if (!ids.every(declared)) throw new Error(NO_SUCH_KEY);
  };
  const refusal: CoreSecretAnswer = { ok: false, message: NO_SUCH_KEY };
  return {
    has: async (id) => {
      only([id]);
      return (await store().storedHarness()).includes(id);
    },
    set: async (id, value) => (declared(id) ? store().setHarness(id, value) : refusal),
    delete: async (id) => {
      if (!declared(id)) return refusal;
      await store().deleteHarness(id);
      return { ok: true };
    },
    values: async (ids) => {
      only(ids);
      return ids.length > 0 ? store().harnessValues([...ids]) : {};
    },
    testsFile: () => {
      if (!p?.testsFile) throw new Error("This app keeps no connection tests");
      return p.testsFile;
    },
  };
}
