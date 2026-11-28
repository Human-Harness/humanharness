// @vitest-environment happy-dom
// The core-only places, folder busy flag and boot strings a core mod's ui uses (mods step 5, job api-language).
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import home from "../../mods/home/src/ui";
import language from "../../mods/language/src/ui";
import moveFolder from "../../mods/move-folder/src/ui";
import { Home } from "../../mods/home/src/Home";
import type { AppState, ModsView } from "../src/client";
import { HarnessApp } from "../src/HarnessApp";
import { type CoreUiCtx, ModBlocksProvider, createBlockRegistry, startModLoader } from "../src";
import type { CorePlace, CorePlaceProps } from "../src/layout/registry";
import { SettingsPage } from "../src/SettingsPage";
import { FakeClient } from "./fake-client";
import { renderIn } from "./render";

afterEach(cleanup);

const ready = { language: "en" as const, folder: "/Users/me/Documents/Demo", engineId: "claude", languageOffered: true };

const PLACES: CorePlace[] = ["general.first", "general.folderAction", "general.folderBelow", "general.notice", "home.offer", "home.notice"];

/** The window's side of main's mods: no rows, so nothing turns a core mod off unless a test pushes one. */
function modsStub() {
  const changed = new Set<(v: ModsView) => void>();
  return {
    push: (v: ModsView) => changed.forEach((fn) => fn(v)),
    client: {
      mods: {
        view: async (): Promise<ModsView> => ({ mods: [], problems: [] }),
        onChanged: (fn: (v: ModsView) => void) => (changed.add(fn), () => void changed.delete(fn)),
        onReloaded: () => () => {},
        call: async () => undefined,
        on: () => () => {},
      },
    },
  };
}

/** A registry with Home's block and a test core mod whose ui does `ui`. */
function withMod(ui: (ctx: CoreUiCtx) => void) {
  const registry = createBlockRegistry();
  const stub = modsStub();
  let ctx!: CoreUiCtx;
  const words = {
    id: "words",
    ui: (c: CoreUiCtx) => {
      ctx = c;
      ui(c);
    },
  };
  // The language and move-folder mods draw their own parts of Settings; they come after the test mod's parts and
  // boot strings.
  startModLoader({ client: stub.client, registry, core: [home, words, moveFolder, language] });
  return { registry, stub, ctx: () => ctx };
}

/** A part for `place` that says its name, and what it was given. */
const part = (place: CorePlace, seen: Partial<Record<CorePlace, CorePlaceProps>> = {}) =>
  function Part(props: CorePlaceProps) {
    seen[place] = props;
    return <p data-testid={place}>{place}</p>;
  };

const everyPlace = (seen: Partial<Record<CorePlace, CorePlaceProps>> = {}) => (ctx: CoreUiCtx) => {
  for (const place of PLACES) ctx.place(place, part(place, seen));
};

/** True when `a` comes before `b` in the page, neither inside the other. */
const before = (a: Element, b: Element) => a.compareDocumentPosition(b) === Node.DOCUMENT_POSITION_FOLLOWING;
const inOrder = (...els: Element[]) => els.slice(1).forEach((el, i) => expect(before(els[i], el), `${els[i].textContent} before ${el.textContent}`).toBe(true));
const setting = (id: string) => document.querySelector(`[data-setting="${id}"]`)!;

function client() {
  const c = new FakeClient(ready);
  c.state = { ...c.state, profiles: { label: "student", form: { fields: [] } } };
  c.profileList = [{ id: "sofi", title: "Sofi", createdAt: "2026-10-27T10:00:00.000Z", archived: false }];
  return c;
}

describe("ctx.place: Settings › General", () => {
  function Page({ c }: { c: FakeClient }) {
    const [state, setState] = useState<AppState>(c.state);
    return <SettingsPage client={c} state={state} tab="general" onTab={() => {}} onChange={setState} onClose={() => {}} onSetup={() => {}} />;
  }

  it("draws each place among the core's own elements, in order, with the app's client and state", async () => {
    const seen: Partial<Record<CorePlace, CorePlaceProps>> = {};
    const { registry } = withMod(everyPlace(seen));
    const c = client();
    await renderIn("en", <ModBlocksProvider registry={registry}><Page c={c} /></ModBlocksProvider>, { theme: true });
    const profiles = await screen.findByText("Sofi");
    inOrder(screen.getByTestId("general.first"), setting("general.language"), setting("general.appearance"));
    inOrder(
      screen.getByRole("button", { name: "Show in Finder" }),
      screen.getByTestId("general.folderAction"),
      screen.getByRole("button", { name: "Move folder…" }),
      screen.getByTestId("general.folderBelow"),
    );
    expect(setting("general.folder").contains(screen.getByTestId("general.folderAction"))).toBe(true);
    expect(setting("general.folder").contains(screen.getByTestId("general.folderBelow"))).toBe(true);
    inOrder(profiles, screen.getByTestId("general.notice"), screen.getByRole("heading", { name: "About" }));
    expect(screen.queryByTestId("home.offer")).toBeNull();
    expect(seen["general.notice"]?.client).toBe(c);
    expect(seen["general.notice"]?.state).toEqual(c.state);
    act(() => seen["general.notice"]!.onChange({ ...c.state, config: { ...c.state.config, folder: "/elsewhere/Demo" } }));
    expect(setting("general.folder").textContent).toContain("/elsewhere/Demo");
  });

  it("parts under the folder row stand in the order they were registered, one added while it is open too", async () => {
    const { registry, ctx } = withMod(() => {});
    await renderIn("en", <ModBlocksProvider registry={registry}><Page c={client()} /></ModBlocksProvider>, { theme: true });
    fireEvent.click(screen.getByRole("button", { name: "Move folder…" }));
    act(() => void ctx().place("general.folderBelow", part("general.folderBelow")));
    inOrder(screen.getByRole("button", { name: "Choose another place…" }), screen.getByTestId("general.folderBelow"));
  });

  it("a part taken away leaves the row as it was", async () => {
    let off!: () => void;
    const { registry } = withMod((ctx) => void (off = ctx.place("general.folderBelow", part("general.folderBelow"))));
    await renderIn("en", <ModBlocksProvider registry={registry}><Page c={client()} /></ModBlocksProvider>, { theme: true });
    const boxes = () => setting("general.folder").children.length;
    const withPart = boxes();
    act(() => off());
    expect(screen.queryByTestId("general.folderBelow")).toBeNull();
    expect(boxes()).toBe(withPart - 1);
  });
});

describe("ctx.place: Home", () => {
  const render = (c: FakeClient, registry: ReturnType<typeof createBlockRegistry>, ok = true) =>
    renderIn(
      "en",
      <ModBlocksProvider registry={registry}>
        <Home
          state={c.state}
          client={c}
          onChange={() => {}}
          status={ok ? c.status : { ...c.status, installed: false }}
          limits={null}
          onStart={() => {}}
          onSetup={() => {}}
          onSettings={() => {}}
          onEngine={() => {}}
          onAddProfile={() => {}}
        />
      </ModBlocksProvider>,
      { theme: true },
    );

  it("the offer place is before Start and can focus it; the notice place is after Pick up", async () => {
    const seen: Partial<Record<CorePlace, CorePlaceProps>> = {};
    const { registry } = withMod(everyPlace(seen));
    const c = client();
    c.state = { ...c.state, config: { ...c.state.config, profile: "sofi" } };
    await render(c, registry);
    const start = screen.getByRole("button", { name: "Start Demo" });
    const pickUp = await waitFor(() => document.querySelector(".hh-pickup") ?? Promise.reject(new Error("no Pick up")));
    inOrder(screen.getByTestId("home.offer"), start, pickUp as Element, screen.getByTestId("home.notice"));
    expect(screen.queryByTestId("general.first")).toBeNull();
    expect(seen["home.offer"]?.ready).toBe(true);
    act(() => seen["home.offer"]!.focusStart!());
    expect(document.activeElement).toBe(start);
  });

  it("with one step missing, the offer place comes after that callout and is told Home isn't ready", async () => {
    const seen: Partial<Record<CorePlace, CorePlaceProps>> = {};
    const { registry } = withMod(everyPlace(seen));
    const c = client();
    c.state = { ...c.state, config: { ...c.state.config, profile: "sofi" } };
    await render(c, registry, false);
    inOrder(document.querySelector(".hh-home-box")!, screen.getByTestId("home.offer"), screen.getByRole("button", { name: "Set up Demo" }));
    expect(seen["home.offer"]?.ready).toBe(false);
  });

  it("ctx.folderBusy disables the profile switcher until it is unset, or the mod turned off", async () => {
    const { registry, ctx, stub } = withMod(() => {});
    const c = client();
    await render(c, registry);
    const select = (await screen.findByRole("combobox", { name: "Choose student" })) as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    act(() => {
      ctx().folderBusy(true);
      ctx().folderBusy(true);
    });
    expect(select.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add student" }) as HTMLButtonElement).disabled).toBe(true);
    act(() => ctx().folderBusy(false));
    expect(select.disabled).toBe(false);
    act(() => ctx().folderBusy(true));
    await act(async () => stub.push({ mods: [{ id: "words", name: "Words", version: "1.0.0", origin: "core", on: false, ui: true, registers: { hooks: [], ipc: [] } }], problems: [] }));
    await waitFor(() => expect(select.disabled).toBe(false));
  });
});

describe("ctx.bootStrings", () => {
  const app = (c: FakeClient, registry: ReturnType<typeof createBlockRegistry>) =>
    renderIn(
      "en",
      <ModBlocksProvider registry={registry}>
        <HarnessApp client={c} locales={{ en: { title: "Notes" } }} />
      </ModBlocksProvider>,
      { theme: true },
    );

  it("is awaited before the app's first words, instead of the core's cached strings", async () => {
    let answer!: (s: Record<string, string>) => void;
    const boot = vi.fn(() => new Promise<Record<string, string>>((resolve) => (answer = resolve)));
    const { registry } = withMod((ctx) => void ctx.bootStrings(boot));
    const c = new FakeClient({ ...ready, language: "es" });
    await app(c, registry);
    await waitFor(() => expect(boot).toHaveBeenCalledWith("es", { title: "Notes" }, c));
    expect(screen.queryByRole("button")).toBeNull();
    await act(async () => answer({ "core:home.start": "Empezar {{name}}" }));
    expect(await screen.findByRole("button", { name: "Empezar Demo" })).toBeTruthy();
    expect(c.languageCalls.filter((x) => x.op === "strings")).toEqual([]);
  });

  it("English asks nothing; one that throws starts in English", async () => {
    const boot = vi.fn((): Promise<Record<string, string>> => {
      throw new Error("gone");
    });
    const { registry } = withMod((ctx) => void ctx.bootStrings(boot));
    await app(new FakeClient({ ...ready, language: "en-GB" }), registry);
    expect(await screen.findByRole("button", { name: "Start Demo" })).toBeTruthy();
    expect(boot).not.toHaveBeenCalled();
    cleanup();
    await app(new FakeClient({ ...ready, language: "es" }), registry);
    expect(await screen.findByRole("button", { name: "Start Demo" })).toBeTruthy();
    expect(boot).toHaveBeenCalledOnce();
  });
});

describe("core only", () => {
  it("a mod that isn't a core mod registers none of them", async () => {
    const registry = createBlockRegistry();
    const log = vi.fn();
    for (const use of [
      (ctx: CoreUiCtx) => void ctx.place("home.notice", part("home.notice")),
      (ctx: CoreUiCtx) => ctx.folderBusy(true),
      (ctx: CoreUiCtx) => void ctx.bootStrings(async () => ({})),
    ]) {
      const stub = modsStub();
      stub.client.mods.view = async () => ({ mods: [{ id: "theirs", name: "Theirs", version: "1.0.0", origin: "local", on: true, ui: true, registers: { hooks: [], ipc: [] } }], problems: [] });
      const loader = startModLoader({ client: stub.client, registry, log, importer: async () => ({ default: { ui: use } }) });
      await loader.settled();
    }
    expect(log).toHaveBeenCalledTimes(3);
    expect(registry.slot("place")).toEqual([]);
    expect(registry.slot("folderBusy")).toEqual([]);
    expect(registry.slot("bootStrings")).toEqual([]);
  });

  it("an unknown place is refused", () => {
    const log = vi.fn();
    const registry = createBlockRegistry();
    startModLoader({ client: modsStub().client, registry, log, core: [{ id: "words", ui: (ctx) => void ctx.place("home.footer" as CorePlace, part("home.notice")) }] });
    expect(log).toHaveBeenCalledOnce();
  });
});
