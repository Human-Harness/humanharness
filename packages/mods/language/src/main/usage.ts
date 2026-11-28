import type { CoreModelProfile } from "@humanharness/mod-sdk/core";
import type { TurnUsage } from "@humanharness/protocol";
import type { LimitWindow } from "@humanharness/runtime";

/** One batch of a translation run (language spec §5), as the base's usage log keeps it. */
export function translateRecord(
  o: { engine: string; language: string; batch: number; profile: CoreModelProfile; ok: boolean; usage?: TurnUsage; limits?: LimitWindow[] },
  at: string = new Date().toISOString(),
) {
  const { tier, model, effort, cap } = o.profile;
  return {
    at,
    engine: o.engine,
    phase: "translate",
    language: o.language,
    batch: o.batch,
    tier,
    ...(model !== undefined ? { model } : {}),
    effort,
    cap,
    ok: o.ok,
    ...(o.usage ? { usage: o.usage } : {}),
    ...(o.limits ? { limits: o.limits } : {}),
  };
}
