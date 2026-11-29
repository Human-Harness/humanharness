// @vitest-environment happy-dom
// A core mod's setup step kind that reports when it is ready, with its own refusal text (mods step 6a, job api-ui).
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { AppState, SetupStepView, TaskView } from "../src/client";
import { type CoreUiCtx, ModBlocksProvider, createBlockRegistry, startModLoader } from "../src";
import type { SetupStepKind, SetupStepKindProps } from "../src/layout/registry";
import { SetupFlow } from "../src/SetupFlow";
import { FakeClient } from "./fake-client";
import { renderIn } from "./render";

afterEach(cleanup);

const configured = { language: "en" as const, folder: "/Users/me/Documents/Demo", engineId: "claude" };
// A kind the protocol doesn't name: only a mod serves it.
const quiz = (id: string, label: string): SetupStepView => ({ id, kind: "quiz" as SetupStepView["kind"], label, required: true });

function quizClient(steps = [quiz("first", "First quiz")]) {
  const client = new FakeClient(configured);
  client.state = { ...client.state, setup: steps };
  client.setupState = { steps: Object.fromEntries(steps.map((s) => [s.id, "missing" as const])), blocking: steps.map((s) => s.id) };
  return client;
}

const mods = {
  view: async () => ({ mods: [], problems: [] }),
  onChanged: () => () => {},
  onReloaded: () => () => {},
  call: async () => undefined,
  on: () => () => {},
};

/** A body that hands out each step's `onReady`, so a test can speak for it. */
function bodies() {
  const report: Record<string, (ready: boolean) => void> = {};
  function Body({ step, onReady }: SetupStepKindProps) {
    report[step.id] = onReady;
    return <p>Body of {step.id}</p>;
  }
  const say = (id: string, ready: boolean) => act(() => report[id](ready));
  return { Body, say };
}

const entry = (Body: SetupStepKind["Body"], more: Partial<SetupStepKind> = {}): SetupStepKind => ({
  Body,
  reportsReady: true,
  busy: () => false,
  next: ({ step, client }) => client.setupSteps.complete(step.id),
  ...more,
});

async function flow(client: FakeClient, kind: SetupStepKind, startAt = "first") {
  const registry = createBlockRegistry();
  startModLoader({ client: { mods }, registry, core: [{ id: "words", ui: (ctx: CoreUiCtx) => void ctx.setupStep("quiz", kind) }] });
  function Flow() {
    const [state, setState] = useState<AppState>(client.state);
    return <SetupFlow client={client} state={state} onChange={setState} onCancel={() => {}} onStart={() => {}} startAt={startAt} />;
  }
  await renderIn(
    "en",
    <ModBlocksProvider registry={registry}>
      <Flow />
    </ModBlocksProvider>,
  );
  await screen.findByText(`Body of ${startAt}`);
}

const actions = () => document.querySelector(".hh-setup-actions") as HTMLElement;
const next = () => within(actions()).getByRole("button", { name: "Next" }) as HTMLButtonElement;
const heading = (name: string) => screen.getByRole("heading", { name });

describe("ctx.setupStep: a kind that reports readiness", () => {
  it("keeps Next disabled until the body says ready, and disabled again when it says not ready", async () => {
    const { Body, say } = bodies();
    await flow(quizClient(), entry(Body));
    expect(next().disabled).toBe(true);
    say("first", false);
    expect(next().disabled).toBe(true);
    say("first", true);
    expect(next().disabled).toBe(false);
    say("first", false);
    expect(next().disabled).toBe(true);
  });

  it("Next takes the focus when it turns ready", async () => {
    const { Body, say } = bodies();
    await flow(quizClient(), entry(Body));
    expect(document.activeElement).toBe(heading("First quiz"));
    say("first", false);
    expect(document.activeElement).toBe(heading("First quiz"));
    say("first", true);
    expect(document.activeElement).toBe(next());
  });

  it("a body ready from its first word leaves the focus where it was", async () => {
    const { Body, say } = bodies();
    await flow(quizClient(), entry(Body));
    say("first", true);
    expect(next().disabled).toBe(false);
    expect(document.activeElement).toBe(heading("First quiz"));
  });

  it("the next step of the kind starts disabled, whatever the last one said", async () => {
    const { Body, say } = bodies();
    const client = quizClient([quiz("first", "First quiz"), quiz("second", "Second quiz")]);
    await flow(client, entry(Body));
    say("first", true);
    fireEvent.click(next());
    await screen.findByText("Body of second");
    expect(client.setupCalls).toContain("complete:first");
    await waitFor(() => expect(document.activeElement).toBe(heading("Second quiz")));
    expect(next().disabled).toBe(true);
  });

  it("a step gone back to is disabled until its body says ready again", async () => {
    const { Body, say } = bodies();
    await flow(quizClient([quiz("first", "First quiz"), quiz("second", "Second quiz")]), entry(Body));
    say("first", true);
    fireEvent.click(next());
    await screen.findByText("Body of second");
    fireEvent.click(within(actions()).getByRole("button", { name: "Back" }));
    await screen.findByText("Body of first");
    expect(next().disabled).toBe(true);
    say("first", true);
    expect(next().disabled).toBe(false);
  });

  it("gives a step's body one onReady, so it can sit in an effect's dependencies", async () => {
    let runs = 0;
    function Body({ step, onReady }: SetupStepKindProps) {
      useEffect(() => {
        runs += 1;
        onReady(true);
      }, [onReady]);
      return <p>Body of {step.id}</p>;
    }
    await flow(quizClient(), entry(Body));
    await waitFor(() => expect(next().disabled).toBe(false));
    expect(runs).toBe(1);
  });

  it("busy still holds a ready Next", async () => {
    const { Body, say } = bodies();
    const client = quizClient();
    client.emitTasks({ current: { id: "t1", action: "conocerte", status: "running" }, actions: {}, notes: [] } as unknown as TaskView);
    await flow(client, entry(Body, { busy: ({ tasks }) => tasks?.current?.status === "running" }));
    say("first", true);
    await waitFor(() => expect(next().disabled).toBe(true));
    act(() => client.emitTasks({ current: { id: "t1", action: "conocerte", status: "waiting" }, actions: {}, notes: [] } as unknown as TaskView));
    await waitFor(() => expect(next().disabled).toBe(false));
  });

  it("a kind that doesn't report readiness waits only for busy", async () => {
    const { Body } = bodies();
    await flow(quizClient(), entry(Body, { reportsReady: false }));
    await waitFor(() => expect(next().disabled).toBe(false));
  });
});

describe("ctx.setupStep: a kind's own incomplete message", () => {
  const refused = async (kind: Partial<SetupStepKind>, reason: "incomplete" | "unknown" = "incomplete") => {
    const { Body, say } = bodies();
    const client = quizClient();
    client.setupFailure = { ok: false, reason };
    await flow(client, entry(Body, kind));
    say("first", true);
    fireEvent.click(next());
    const alert = await screen.findByRole("alert");
    expect(heading("First quiz")).toBeTruthy();
    return alert.textContent;
  };

  it("is the text of the key the kind gives, when Next is refused as incomplete", async () => {
    expect(await refused({ incomplete: "connections.stepIncomplete" })).toBe("A key is missing. Paste it to go on.");
  });

  it("without one, the core's own text", async () => {
    expect(await refused({})).toBe("The app doesn't have what it needs yet. Continue the interview to finish it.");
  });

  it("any other refusal keeps the core's text", async () => {
    expect(await refused({ incomplete: "connections.stepIncomplete" }, "unknown")).not.toBe("A key is missing. Paste it to go on.");
  });
});
