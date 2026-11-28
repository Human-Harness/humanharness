// The `interview` setup step (setup-steps spec §3): a task in which the agent gets to know the person.
import { defineMod } from "@humanharness/mod-sdk";
import type { CoreMainCtx } from "@humanharness/mod-sdk/core";

/** An interview step's part of its task's first message, after the brief. */
export function interviewSection(collection: string): string {
  return [
    "## Setup interview",
    "This task is a setup step: get to know the person before they use the app. Ask one question at a time, with `show_choices` or an input block when one fits.",
    `Save what you learn in the \`${collection}\` collection with the data tools as you go (data_put the first time, then data_patch).`,
    "When the record holds everything its schema asks for, tell the person they can press Next.",
  ].join("\n");
}

export default defineMod({
  id: "setup-interview",
  main(base) {
    const ctx = base as unknown as CoreMainCtx<unknown>;
    // Before the `ctx.app` check: `humanharness run` has no app, and its tasks get the section too.
    ctx.on.afterBrief(({ step }) => (step?.kind === "interview" && step.writes !== undefined ? interviewSection(step.writes) : null));
    // The step is done once its task is closed and its record passes the collection's schema.
    ctx.app?.setupStep("interview", {
      complete: async (_step, s) => {
        if (await s.taskOpen()) return { ok: false, reason: "open" };
        return (await s.written()) ? { ok: true } : { ok: false, reason: "incomplete" };
      },
      view: (step, s) => ({ action: step.action, cost: s.action?.cost }),
    });
  },
});
