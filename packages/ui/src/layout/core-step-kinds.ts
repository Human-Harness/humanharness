// The core's setup step kinds, and the lookup that adds the ones core mods registered (mods step 5).
import { createElement } from "react";
import { SetupInterviewStep } from "../SetupInterviewStep";
import type { BlockRegistry, SetupStepKind } from "./registry";

/** An `interview` step (setup-steps spec §3): its task's chat, and a Next that closes that task first. */
const interview: SetupStepKind = {
  Body: (props) => createElement(SetupInterviewStep, props),
  // Next waits while its task is busy (a turn, the closing turn).
  busy: ({ step, tasks }) => tasks?.current?.action === step.action && tasks?.current?.status !== "waiting",
  // Its open task closes with the core closing turn, then the step completes.
  next: async ({ step, client, tasks }) => {
    // A stopped closing turn leaves the task open: "didn't go through", and Next can be pressed again.
    if (tasks?.current?.action === step.action && !(await client.finishTask())) return { ok: false, reason: "open" };
    return client.setupSteps.complete(step.id);
  },
};

const core = new Map<string, SetupStepKind>([["interview", interview]]);

/** What serves steps of `kind`: the first a core mod registered, else the core's own; none: an unknown kind. */
export function setupStepKind(registry: BlockRegistry, kind: string): SetupStepKind | undefined {
  return registry.slot("setupStep").find((e) => e.kind === kind) ?? core.get(kind);
}
