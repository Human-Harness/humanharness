import { type CoreUiCtx, type SetupStepKind } from "@humanharness/ui";
import { defineMod } from "@humanharness/mod-sdk";
import { SetupInterviewStep } from "./ui/SetupInterviewStep";

/** An `interview` step on the setup screen (setup-steps spec §3): its task's chat, and a Next that closes that task first. */
const interview: SetupStepKind = {
  Body: (props) => <SetupInterviewStep {...props} />,
  // Next waits while its task is busy (a turn, the closing turn).
  busy: ({ step, tasks }) => tasks?.current?.action === step.action && tasks?.current?.status !== "waiting",
  // Its open task closes with the core closing turn, then the step completes.
  next: async ({ step, client, tasks }) => {
    // A stopped closing turn leaves the task open: "didn't go through", and Next can be pressed again.
    if (tasks?.current?.action === step.action && !(await client.finishTask())) return { ok: false, reason: "open" };
    return client.setupSteps.complete(step.id);
  },
};

export default defineMod({
  id: "setup-interview",
  ui: (mod) => {
    // A core mod: setup step kinds are not in mod-sdk's `UiCtx`.
    (mod as unknown as CoreUiCtx).setupStep("interview", interview);
  },
});
