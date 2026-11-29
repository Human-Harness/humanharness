import type { HarnessSecret } from "@humanharness/harness-sdk";
import type { CoreSetupStep, CoreSetupStepKind } from "@humanharness/mod-sdk/core";

/** The step's key ids, in its order (the manifest guarantees each one is declared). */
const listed = (step: CoreSetupStep): string[] => (Array.isArray(step.secrets) ? step.secrets.filter((id): id is string => typeof id === "string") : []);

/**
 * The `connect` setup step (tools spec §9). It is done once every key it lists is stored: one that lists none never is,
 * and a check that fails says it isn't. The window draws it with those keys' ids, labels and help, never a value.
 */
export function connectStepKind(secrets: readonly HarnessSecret[], allSet: (ids: readonly string[]) => Promise<boolean>): CoreSetupStepKind {
  return {
    view: (step) => ({
      secrets: listed(step).flatMap((id) => secrets.filter((x) => x.id === id).map((x) => ({ id: x.id, label: x.label, ...(x.help ? { help: x.help } : {}) }))),
    }),
    complete: async (step) => {
      const ids = listed(step);
      const set = ids.length > 0 && (await allSet(ids).catch(() => false)) === true;
      return set ? { ok: true } : { ok: false, reason: "incomplete" };
    },
  };
}
