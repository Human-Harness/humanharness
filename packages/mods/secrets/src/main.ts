import { defineMod } from "@humanharness/mod-sdk";
import type { CoreMainCtx } from "@humanharness/mod-sdk/core";

export default defineMod({
  id: "secrets",
  main(base) {
    const ctx = base as unknown as CoreMainCtx<unknown>;
    // A headless run has no app: nothing to answer. The feature's code is still the core's.
    if (!ctx.app) return;
  },
});
