// @vitest-environment happy-dom
// The core-only place inside `.hh-screen` (mods step 6a, job api-ui): hidden and inert while Settings is open.
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import home from "../../mods/home/src/ui";
import type { ModsView } from "../src/client";
import { HarnessApp } from "../src/HarnessApp";
import { type CoreUiCtx, ModBlocksProvider, createBlockRegistry, startModLoader } from "../src";
import type { CorePlaceProps } from "../src/layout/registry";
import { FakeClient } from "./fake-client";
import { renderIn } from "./render";

afterEach(cleanup);

const ready = { language: "en" as const, folder: "/Users/me/Documents/Demo", engineId: "claude" };

function modsStub(view: ModsView = { mods: [], problems: [] }) {
  const changed = new Set<(v: ModsView) => void>();
  return {
    push: (v: ModsView) => changed.forEach((fn) => fn(v)),
    client: {
      mods: {
        view: async (): Promise<ModsView> => view,
        onChanged: (fn: (v: ModsView) => void) => (changed.add(fn), () => void changed.delete(fn)),
        onReloaded: () => () => {},
        call: async () => undefined,
        on: () => () => {},
      },
    },
  };
}

const row = (origin: "core" | "local", on: boolean): ModsView => ({
  mods: [{ id: "words", name: "Words", version: "1.0.0", origin, on, ui: true, registers: { hooks: [], ipc: [] } }],
  problems: [],
});

/** The app with a test core mod whose part, in `app.screen`, counts its own clicks. */
async function app(seen: { props?: CorePlaceProps } = {}) {
  const registry = createBlockRegistry();
  const stub = modsStub();
  function Part(props: CorePlaceProps) {
    seen.props = props;
    const [clicks, setClicks] = useState(0);
    return (
      <p data-testid="part">
        <button type="button" onClick={() => setClicks((n) => n + 1)}>
          Clicks {clicks}
        </button>
      </p>
    );
  }
  startModLoader({ client: stub.client, registry, core: [home, { id: "words", ui: (ctx: CoreUiCtx) => void ctx.place("app.screen", Part) }] });
  const c = new FakeClient(ready);
  await renderIn(
    "en",
    <ModBlocksProvider registry={registry}>
      <HarnessApp client={c} locales={{ en: { title: "Notes" } }} />
    </ModBlocksProvider>,
    { theme: true },
  );
  await screen.findByRole("button", { name: "Start Demo" });
  return { c, stub };
}

const screenBox = () => document.querySelector(".hh-screen") as HTMLElement;
const part = () => screen.getByTestId("part");

describe("ctx.place: app.screen", () => {
  it("is inside .hh-screen, after the screen, with the app's client and state", async () => {
    const seen: { props?: CorePlaceProps } = {};
    const { c } = await app(seen);
    expect(part().parentElement).toBe(screenBox());
    expect(screenBox().lastElementChild).toBe(part());
    expect(seen.props?.client).toBe(c);
    expect(seen.props?.state.harness.name).toBe("Demo");
    act(() => seen.props!.onChange({ ...seen.props!.state, harness: { ...seen.props!.state.harness, name: "Other" } }));
    expect(await screen.findByRole("button", { name: "Start Other" })).toBeTruthy();
  });

  it("is hidden and inert while Settings is open, and stays mounted", async () => {
    await app();
    fireEvent.click(screen.getByRole("button", { name: "Clicks 0" }));
    const before = part();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => expect(screenBox().hidden).toBe(true));
    expect(screenBox().hasAttribute("inert")).toBe(true);
    expect(part()).toBe(before);
    expect(screenBox().contains(before)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Back to Home" }));
    await waitFor(() => expect(screenBox().hidden).toBe(false));
    expect(screenBox().hasAttribute("inert")).toBe(false);
    expect(part().textContent).toBe("Clicks 1");
  });

  it("goes when its mod is turned off", async () => {
    const { stub } = await app();
    await act(async () => stub.push(row("core", false)));
    await waitFor(() => expect(screen.queryByTestId("part")).toBeNull());
    expect(screen.getByRole("button", { name: "Start Demo" })).toBeTruthy();
  });

  it("is for core mods", async () => {
    const registry = createBlockRegistry();
    const log = vi.fn();
    const stub = modsStub(row("local", true));
    const loader = startModLoader({
      client: stub.client,
      registry,
      log,
      importer: async () => ({ default: { id: "words", ui: (ctx: CoreUiCtx) => void ctx.place("app.screen", () => null) } }),
    });
    await loader.settled();
    expect(registry.slot("place")).toEqual([]);
    expect(String(log.mock.calls)).toContain("place is for core mods");
    loader.stop();
  });
});
