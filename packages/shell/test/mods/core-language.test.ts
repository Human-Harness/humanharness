// The services, hooks and places a core mod uses to translate the app (mods step 5, job api-language).
import type { CoreMainCtx } from "@humanharness/mod-sdk/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEngineChange } from "../../src/main/engine-change";
import { engineSetupIpc } from "../../src/main/engine-setup-ipc";
import type { GoBackAsk } from "../../src/main/go-back";
import { type CoreAppParts, type CoreServiceParts, coreAppFor } from "../../src/main/mods/core-app";
import { type HostDeps, ModHost } from "../../src/main/mods/host";

const box = vi.hoisted(() => ({ show: vi.fn(async (..._args: unknown[]) => ({ response: 1 })) }));
vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", isPackaged: false },
  dialog: { showMessageBox: box.show },
  BrowserWindow: { fromWebContents: () => null },
  shell: {},
}));

async function host(over: Partial<HostDeps> = {}) {
  const h = new ModHost({
    config: { load: async () => undefined, saveFailed: vi.fn(async () => {}) },
    services: () => ({}),
    notice: vi.fn(),
    changed: vi.fn(),
    ...over,
  });
  await h.start([]);
  return h;
}

/** The app's parts a translating core mod reads: only what it uses is faked. */
function parts() {
  const config: { language?: string; offered: boolean } = { offered: false };
  const services: CoreServiceParts = {
    userData: "/user-data",
    mock: true,
    language: {
      get: async () => ({ ...config }),
      save: async (tag) => void (config.language = tag),
      answerOffer: async () => void (config.offered = true),
    },
    engineReady: vi.fn(async () => ({ id: "codex" }) as never),
    configuredEngine: vi.fn(async () => "codex"),
    pickProfile: vi.fn(async () => ({ engine: "codex", tier: "light", effort: "low", cap: 10 }) as never),
    mainEntry: (name) => `/app/${name}.js`,
    appendUsage: vi.fn(async () => {}),
  };
  const p = {
    harness: { name: "Demo", tone: "plain and warm" },
    engine: (id: string) => ({ id }),
    command: vi.fn(async (e: { id: string }) => ({ command: [e.id], env: { A: "1" } })),
    services,
  } as unknown as CoreAppParts;
  return { p, services, config };
}

async function loaded(over: Partial<HostDeps> = {}) {
  const f = parts();
  const h = await host({ coreApp: (id) => coreAppFor(f.p, id), ...over });
  let ctx!: CoreMainCtx<unknown>;
  h.registerForTest("words", "Words", (c) => void (ctx = c as CoreMainCtx<unknown>), { core: true });
  return { ...f, h, ctx, app: ctx.app };
}

describe("ctx.app: what a translation run needs", () => {
  it("the language, the tone, the engine, its command, a model, the folders and the usage log", async () => {
    const { app, services, config, p } = await loaded();

    expect(app.harness.tone).toBe("plain and warm");
    expect(app.mock).toBe(true);
    expect(app.userData).toBe("/user-data");
    expect(app.mainEntry("translate-server")).toBe("/app/translate-server.js");

    expect(await app.language.get()).toEqual({ offered: false });
    await app.language.save("fr");
    await app.language.answerOffer();
    expect(config).toEqual({ language: "fr", offered: true });
    expect(await app.language.get()).toEqual({ language: "fr", offered: true });

    expect(await app.engineReady(true)).toBe("codex");
    expect(services.engineReady).toHaveBeenCalledWith(true);
    expect(await app.configuredEngine()).toBe("codex");
    expect(await app.engineCommand("codex")).toEqual({ command: ["codex"], env: { A: "1" } });

    await app.pickProfile(undefined, { engine: "codex", action: "_translate", manifestTier: "light" });
    expect(services.pickProfile).toHaveBeenCalledWith(undefined, { engine: "codex", action: "_translate", manifestTier: "light" });

    const line = { at: "2026-11-28T10:00:00.000Z", engine: "codex", phase: "translate", language: "fr", batch: 1, ok: true };
    await app.usage.append(line);
    expect(services.appendUsage).toHaveBeenCalledWith(line);

    // A command that can't be found is null, never a rejection.
    vi.mocked(p.command).mockRejectedValueOnce(new Error("no CLI"));
    expect(await app.engineCommand("codex")).toBeNull();
  });

  it("an engine that can't run now is null", async () => {
    const { app, services } = await loaded();
    vi.mocked(services.engineReady).mockResolvedValueOnce(null);
    expect(await app.engineReady()).toBeNull();
  });
});

/** The engine-change wiring over a fake main entry: only what these paths read. */
function lifecycle(h: ModHost | null, over: Record<string, unknown> = {}) {
  const switchEngine = vi.fn(async () => {});
  const save = vi.fn(async () => ({}));
  const d = {
    config: { load: async () => ({ language: "fr" }), save },
    translation: undefined,
    harness: { actions: {} },
    appMods: { state: { modHost: h } },
    guards: { switchEngine },
    hold: { engineBusy: () => false },
    ...over,
  };
  return { change: createEngineChange(() => d as never), switchEngine, save };
}

describe("ctx.app.strings.provide: the core's go-back dialog", () => {
  beforeEach(() => box.show.mockClear());
  const ask: GoBackAsk = { kind: "point", later: [] };
  const words = () => box.show.mock.calls.at(-1)!.at(-1) as { buttons: string[] };

  it("asks the provider for the saved language's strings", async () => {
    const { h, app } = await loaded();
    const provide = vi.fn(async (_language: string) => ({ "core:goBack.yes": "Revenir", "core:goBack.cancel": "Annuler" }) as Record<string, string>);
    app.strings.provide(provide);
    const old = { strings: vi.fn(async () => ({})) };
    await lifecycle(h, { translation: old }).change.confirmGoBack(null, ask);
    expect(provide).toHaveBeenCalledWith("fr");
    expect(words().buttons).toContain("Revenir");
    expect(old.strings).not.toHaveBeenCalled();
  });

  it("with no provider asks the app's own translation, and with none is in English", async () => {
    const { h } = await loaded();
    const old = { strings: vi.fn(async () => ({})) };
    await lifecycle(h, { translation: old }).change.confirmGoBack(null, ask);
    expect(old.strings).toHaveBeenCalledWith("fr", {});
    await lifecycle(h).change.confirmGoBack(null, ask);
    expect(words().buttons).toContain("Go back");
    await lifecycle(null).change.confirmGoBack(null, ask);
    expect(words().buttons).toContain("Go back");
  });

  it("a provider that throws falls back, and one disposed is not asked", async () => {
    const { h, app } = await loaded();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const off = app.strings.provide(async () => {
      throw new Error("broken");
    });
    await lifecycle(h).change.confirmGoBack(null, ask);
    expect(words().buttons).toContain("Go back");
    off();
    expect(await h.strings("fr")).toBeUndefined();
    quiet.mockRestore();
  });
});

describe("ctx.app.onEngineChange", () => {
  const before = { engineId: "codex" };

  it("fires when the engine changes, before the switch, and not for another patch", async () => {
    const { h, app } = await loaded();
    const order: string[] = [];
    app.onEngineChange(() => void order.push("mod"));
    const { change, switchEngine } = lifecycle(h);
    switchEngine.mockImplementation(async () => void order.push("switch"));
    await change.saveConfigPatch({ engineId: "claude" } as never, before as never);
    expect(order).toEqual(["mod", "switch"]);
    await change.saveConfigPatch({ engineId: "codex" } as never, before as never);
    await change.saveConfigPatch({ language: "es" } as never, before as never);
    expect(order).toEqual(["mod", "switch"]);
  });

  it("fires when the engine set-up is reset, before it is dropped", async () => {
    const { h, app } = await loaded();
    const order: string[] = [];
    app.onEngineChange(() => void order.push("mod"));
    const ipc = engineSetupIpc({
      hooks: {},
      stopTranslation: () => undefined,
      engineChanged: () => h.engineChanged(),
      shared: () => ({ reset: async () => void order.push("reset") }),
    } as never);
    await ipc["hh:resetSharedConfig"]();
    expect(order).toEqual(["mod", "reset"]);
  });

  it("a mod turned off hears and provides nothing", async () => {
    const { h, app } = await loaded();
    const heard = vi.fn();
    app.onEngineChange(heard);
    app.strings.provide(async () => ({}));
    await h.set("words", false);
    await h.engineChanged();
    expect(heard).not.toHaveBeenCalled();
    expect(await h.strings("fr")).toBeUndefined();
  });
});
