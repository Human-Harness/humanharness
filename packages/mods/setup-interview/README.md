# Setup interview

The `interview` setup step: a short interview on the setup screen in which the AI gets to know the person before they use
the app. A harness declares the step in its `setup` (`docs/architecture/setup.md`, which also holds the other kinds, the
steps' state and the setup screen).

Setup interview is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { "setup-interview": {} }` in its manifest. A manifest with an interview step and no `mods["setup-interview"]` is
refused, naming that key. The person can also turn it on or off in Settings › Mods. With it off nothing serves the step:
the setup screen shows its heading with no body and no Next (only Skip, when the step isn't required), nothing marks it
done, and its task's first message has no interview section.

Spec: `docs/superpowers/specs/2026-10-25-harness-setup-steps-design.md` (§3, `interview`).

## Declaring the step

`interview` takes `action` and `writes`. The action is not in `path`, not at tier `deep`, runs app-wide (`scope: "none"`
when the harness has scopes) and backs one interview only. `writes` is a collection that is `single`, not scoped, and
`agent: "write"`. The action runs as a task on the setup screen, in a slim chat. An interview action is not offered as a
topic on Start.

The manifest's rules stay in the SDK (`packages/harness-sdk/src/setup.ts` and the checks in
`packages/harness-sdk/src/index.ts`), as do `check`'s `setup-mock` and `setup-context` warnings
(`packages/cli/src/check.ts`).

## The screen

- The step's body shows its cost when the action isn't `light`, then a slim chat: no side panel, no topics, no composer until the interview's task runs. Start (or "Continue the interview" when the action has run before) starts a new task of the action. The slim chat shows only that task: another open task is not shown, and a choice or input that would start another action is refused.
- Next waits while a turn runs, then closes the task with the usual closing turn and checks the record. "Incomplete" says the app doesn't have what it needs yet and offers to continue, which starts a new task (the interview section is only in a task's first message). A task started on the setup screen resumes only while the app stays open: an app start interrupts open tasks.

The step is marked done once its task is closed and its collection has a record that passes the collection's schema.

## What the agent sees

An interview's first message is the action's brief, then the interview section (`interviewSection` in `src/main.ts`): ask
one question at a time, save to the collection with the data tools as you go, and say when Next is fine. Only a new
task gets it, never a resumed one.

`humanharness run <action>` loads this mod headless and gets the same section, so a run of an interview's action in the
terminal sees what the app's task sees. `run` doesn't run the setup screen: the action runs like any action.

## For agents

- `mod.json`: id `setup-interview`, a `main` part and a `ui` part.
- `src/main.ts`: `ctx.on.afterBrief` adds the section when the new task's action is an interview step's. It is registered
  before anything that needs `ctx.app`, so `humanharness run` has it too. With the app, `ctx.app.setupStep("interview",
  …)` says when the step is done (`open` while its task is, `incomplete` without a valid record) and what the window
  draws it with (the action and its cost).
- `src/ui.tsx`: `ctx.setupStep("interview", …)` gives the step's body, when Next waits and what Next does (it closes the
  open task, then completes the step). `src/ui/SetupInterviewStep.tsx` draws the body with the core's `ChatView` in its
  slim mode.
- `test/`: the mod's main (`main.test.ts`), the step over the app's setup steps controller (`setup-steps.test.ts`), the
  section in a task (`task-manager-setup.test.ts`) and the screen (`setup-interview.test.tsx`). `host.ts` and
  `register-ui.ts` load the mod's two parts for tests.
- The terminal run is tested in `packages/cli/test/run.test.ts`, and the core's side of a step kind in
  `packages/shell/test/mods/core-setup-step.test.ts` and `packages/ui/test/core-setup-step.test.tsx`. The
  `packages/fake-agent/fixtures/setup-harness` fixture (id `tutor`) declares the mod.
