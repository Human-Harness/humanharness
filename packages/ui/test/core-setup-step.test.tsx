// @vitest-environment happy-dom
// A core mod's setup step kind on the setup screen: its body, Next and busy state (mods step 5, job api-setup-step).
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppState, SetupStepView, TaskView } from "../src/client";
import { type CoreUiCtx, ModBlocksProvider, createBlockRegistry, startModLoader } from "../src";
import { SetupFlow } from "../src/SetupFlow";
import { FakeClient } from "./fake-client";
import { renderIn } from "./render";

afterEach(cleanup);

const configured = { language: "en" as const, folder: "/Users/me/Documents/Demo", engineId: "claude" };

function quizClient(required = true) {
  const client = new FakeClient(configured);
  // A kind the protocol doesn't name: only a mod serves it.
  const step: SetupStepView = { id: "level", kind: "quiz" as SetupStepView["kind"], label: "Your level", required, action: "conocerte" };
  client.state = { ...client.state, setup: [step] };
  client.setupState = { steps: { level: "missing" }, blocking: required ? ["level"] : [] };
  return client;
}

const mods = {
  view: async () => ({ mods: [], problems: [] }),
  onChanged: () => () => {},
  onReloaded: () => () => {},
  call: async () => undefined,
  on: () => () => {},
};

/** The setup screen at the quiz step, over a registry a test core mod's ui wrote into. */
async function flow(client: FakeClient, ui: (ctx: CoreUiCtx) => void) {
  const registry = createBlockRegistry();
  startModLoader({ client: { mods }, registry, core: [{ id: "words", ui }] });
  function Flow() {
    const [state, setState] = useState<AppState>(client.state);
    return <SetupFlow client={client} state={state} onChange={setState} onCancel={() => {}} onStart={() => {}} startAt="level" />;
  }
  await renderIn(
    "en",
    <ModBlocksProvider registry={registry}>
      <Flow />
    </ModBlocksProvider>,
  );
  await screen.findByRole("heading", { name: "Your level" });
  return registry;
}

const open = (status: "running" | "waiting"): TaskView => ({ current: { id: "t1", action: "conocerte", status }, actions: {}, notes: [] });
const nextButton = () => screen.getByRole("button", { name: "Next" }) as HTMLButtonElement;

describe("ctx.setupStep: a mod's kind", () => {
  it("draws the step's body, says when Next is busy from the open task, and does Next's work", async () => {
    const client = quizClient();
    client.tasks = open("running");
    const asked: unknown[] = [];
    await flow(client, (ctx) =>
      ctx.setupStep("quiz", {
        Body: ({ step }) => <p>Quiz of {step.action}</p>,
        busy: ({ step, tasks }) => tasks?.current?.action === step.action && tasks?.current?.status === "running",
        next: async (o) => {
          asked.push(o);
          return o.client.setupSteps.complete(o.step.id);
        },
      }),
    );
    expect(screen.getByText("Quiz of conocerte")).toBeTruthy();
    await waitFor(() => expect(nextButton().disabled).toBe(true));
    act(() => client.emitTasks(open("waiting")));
    await waitFor(() => expect(nextButton().disabled).toBe(false));
    fireEvent.click(nextButton());
    await screen.findByRole("heading", { name: "All set" });
    expect(asked).toEqual([{ client, step: expect.objectContaining({ id: "level" }), tasks: open("waiting") }]);
    expect(client.setupCalls).toContain("complete:level");
  });

  it("a Next that doesn't end the step says so and stays", async () => {
    const client = quizClient();
    await flow(client, (ctx) => ctx.setupStep("quiz", { Body: () => <p>Quiz</p>, busy: () => false, next: async () => ({ ok: false, reason: "incomplete" }) }));
    await waitFor(() => expect(nextButton().disabled).toBe(false));
    fireEvent.click(nextButton());
    expect(await screen.findByText("The app doesn't have what it needs yet. Continue the interview to finish it.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Your level" })).toBeTruthy();
  });

  it("a kind no mod provides shows as an unknown kind: its heading, no body and no Next", async () => {
    const client = quizClient(false);
    const registry = await flow(client, () => {});
    expect(registry.slot("setupStep")).toEqual([]);
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.getByRole("button", { name: "Skip" })).toBeTruthy();
    expect(client.setupCalls.some((c) => c.startsWith("complete:"))).toBe(false);
  });

  it("the core serves no kind of its own: an interview step with no mod's ui is an unknown kind too", async () => {
    const client = quizClient(false);
    client.state = { ...client.state, setup: [{ id: "level", kind: "interview", label: "Your level", required: false, action: "conocerte", cost: "heavy" }] };
    await flow(client, () => {});
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(screen.queryByText(/of your AI plan/)).toBeNull();
  });

  it("goes when its mod's registration is taken away", async () => {
    const client = quizClient();
    let off!: () => void;
    await flow(client, (ctx) => {
      off = ctx.setupStep("quiz", { Body: () => <p>Quiz</p>, busy: () => false, next: async () => ({ ok: false, reason: "unknown" }) });
    });
    expect(screen.getByText("Quiz")).toBeTruthy();
    act(() => off());
    expect(screen.queryByText("Quiz")).toBeNull();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  it("is for core mods", async () => {
    const registry = createBlockRegistry();
    const log = vi.fn();
    const row = { id: "local", name: "Local", version: 1, origin: "local" as const, on: true, ui: true };
    const loader = startModLoader({
      client: { mods: { ...mods, view: async () => ({ mods: [row as never], problems: [] }) } },
      registry,
      importer: async () => ({ default: { ui: (ctx: CoreUiCtx) => void ctx.setupStep("quiz", {} as never) } }),
      log,
    });
    await loader.settled();
    expect(registry.slot("setupStep")).toEqual([]);
    expect(String(log.mock.calls[0]?.[1])).toContain("setupStep is for core mods");
    loader.stop();
  });
});
