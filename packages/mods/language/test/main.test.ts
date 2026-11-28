// The language mod's main side: what it registers, when a run stops, and how a run uses the app's services.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CoreApp } from "@humanharness/mod-sdk/core";
import type { SystemSessionOptions } from "@humanharness/runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import mod from "../src/main";
import { LANGUAGE_CHANNELS } from "../src/main/language-ipc";
import { TranslationService } from "../src/main/translation";

const run = vi.hoisted(() => vi.fn());
vi.mock("@humanharness/runtime", () => ({ runSystemSession: run }));

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  run.mockReset();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

type Fn = (arg?: unknown) => unknown;

/** The mod over a fake core ctx: what it handles, pushes and hears. */
function load(over: Record<string, unknown> = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "hh-language-"));
  dirs.push(userData);
  const handled = new Map<string, (...args: unknown[]) => unknown>();
  const hooks: Record<string, Fn> = {};
  const hear = (name: string) => (fn: Fn) => {
    hooks[name] = fn;
    return () => {};
  };
  const app = {
    harness: { name: "Demo", tone: "plain and warm" },
    mock: false,
    userData,
    language: { get: vi.fn(async () => ({ language: "en", offered: false })), save: vi.fn(async () => {}), answerOffer: vi.fn(async () => {}) },
    engineReady: vi.fn(async () => "claude" as string | null),
    configuredEngine: vi.fn(async () => "claude" as string | null),
    engineCommand: vi.fn(async () => ({ command: ["fake"], env: { A: "1" } })),
    pickProfile: vi.fn(async () => ({ engine: "claude", tier: "light", model: "haiku", effort: "low", cap: 3 })),
    mainEntry: (name: string) => `/app/${name}.js`,
    usage: { append: vi.fn(async (_line: unknown) => {}) },
    strings: { provide: hear("strings") },
    onEngineChange: hear("engineChange"),
    ...over,
  };
  const push = vi.fn();
  mod.main!({
    app: app as unknown as CoreApp,
    handle: (name: string, fn: (...args: unknown[]) => unknown) => {
      handled.set(name, fn);
      return () => {};
    },
    push,
    on: { close: hear("close"), dispose: hear("dispose") },
  } as never);
  return { app, handled, hooks, push };
}

describe("the language mod's main", () => {
  it("is the mod `language`, and in a headless run (no app) registers nothing", () => {
    expect(mod.id).toBe("language");
    expect(() => mod.main!({} as never)).not.toThrow();
  });

  it("answers the five language channels", () => {
    expect([...load().handled.keys()].sort()).toEqual([...LANGUAGE_CHANNELS].sort());
  });

  it("stops a run when the app quits, the engine changes or the mod is turned off", async () => {
    const stop = vi.spyOn(TranslationService.prototype, "stop").mockResolvedValue(undefined);
    const { hooks } = load();
    await hooks.close();
    expect(stop).toHaveBeenCalledTimes(1);
    await hooks.engineChange();
    expect(stop).toHaveBeenCalledTimes(2);
    hooks.dispose();
    expect(stop).toHaveBeenCalledTimes(3);
  });

  it("a stop that fails is logged, never thrown", async () => {
    vi.spyOn(TranslationService.prototype, "stop").mockRejectedValue(new Error("stuck"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { hooks } = load();
    await expect(Promise.resolve(hooks.close())).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
  });

  it("provides the core's strings from the cached translation; a read that fails gives none", async () => {
    const strings = vi
      .spyOn(TranslationService.prototype, "strings")
      .mockResolvedValueOnce({ "core:goBack.yes": "Revenir" } as never)
      .mockRejectedValueOnce(new Error("broken"));
    const { hooks } = load();
    expect(await hooks.strings("fr")).toEqual({ "core:goBack.yes": "Revenir" });
    expect(strings).toHaveBeenCalledWith("fr", {});
    expect(await hooks.strings("fr")).toEqual({});
  });

  it("in mock mode never translates and asks for no engine", async () => {
    const { app, handled } = load({ mock: true });
    expect(await handled.get("hh:languageState")!({})).toMatchObject({ language: "en", canTranslate: "mock" });
    await handled.get("hh:languageTranslate")!("es", {});
    expect(app.engineReady).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("with no engine ready starts nothing; the engine's name is the set-up one's", async () => {
    const { handled } = load({ engineReady: async () => null });
    expect(await handled.get("hh:languageState")!({})).toMatchObject({ canTranslate: "no-engine", engineName: expect.any(String) });
    expect(await handled.get("hh:languageTranslate")!("es", {})).toMatchObject({ ok: false });
    expect(run).not.toHaveBeenCalled();
  });

  it("a run uses the app's engine, command, light model and server entry, pushes on hh:language and logs each turn", async () => {
    let options!: SystemSessionOptions;
    run.mockImplementation(async (o: SystemSessionOptions) => {
      options = o;
      await o.next(0);
      await o.onTurn!({ ok: false, error: { code: "agent-crashed" } } as never, 0);
      return { ok: false, turns: 1, error: { code: "agent-crashed" } };
    });
    const { app, handled, push } = load();
    expect(await handled.get("hh:languageTranslate")!("es", {})).toEqual({ ok: true });
    await vi.waitFor(() => expect(push).toHaveBeenLastCalledWith("hh:language", expect.objectContaining({ run: expect.objectContaining({ status: "failed" }) })));

    expect(app.engineReady).toHaveBeenCalledWith(true);
    expect(app.engineCommand).toHaveBeenCalledWith("claude");
    expect(app.pickProfile).toHaveBeenCalledWith(undefined, { engine: "claude", action: "_translate", manifestTier: "light" });
    expect(options.engine.id).toBe("claude");
    expect(options.command).toEqual(["fake"]);
    expect(options.env).toEqual({ A: "1" });
    expect(options.parent).toBe(path.join(app.userData, "translate-work"));
    expect(JSON.stringify(options.server({ path: "/sock", token: "t" }))).toContain("/app/translate-server.js");
    expect(app.usage.append).toHaveBeenCalledWith(expect.objectContaining({ engine: "claude", phase: "translate", language: "es", batch: 1, ok: false, tier: "light", model: "haiku" }));
  });
});
