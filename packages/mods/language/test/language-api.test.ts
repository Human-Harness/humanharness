import { describe, expect, it, vi } from "vitest";
import { languageApi } from "../src/api";

type Invoke = (name: string, ...args: unknown[]) => Promise<unknown>;
type Subscribe = (name: string, listener: (value: unknown) => void) => () => void;

/** The api over a fake ui ctx: a call's arguments travel as one array. */
const apiOver = (invoke: Invoke, subscribe: Subscribe) => languageApi({ call: (name, args) => invoke(name, ...(args as unknown[])), on: subscribe });

describe("the language mod's calls from its ui", () => {
  it("passes channels and arguments; a rejected invoke or a non-data answer is the fallback, never a throw", async () => {
    const invoke = vi.fn(async (channel: string, ..._args: unknown[]) => (channel === "translate" ? { ok: true } : undefined));
    const c = apiOver(invoke, () => () => {});
    expect(await c.translate("es", { a: "b" })).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledWith("translate", "es", { a: "b" });
    expect(await c.state({})).toBeNull();
    expect(await c.choose("es", {})).toEqual({ ok: false, reason: "failed" });
    expect(await c.strings("es", {})).toEqual({});
    expect(await c.cancel()).toEqual({ ok: false });
    const rejecting = apiOver(async () => Promise.reject(new Error("no handler")), () => () => {});
    expect(await rejecting.cancel()).toEqual({ ok: false });
    expect(await rejecting.translate("es", {})).toEqual({ ok: false, reason: "failed" });
    expect(await rejecting.choose("es", {})).toEqual({ ok: false, reason: "failed" });
    expect(await rejecting.state({})).toBeNull();
    expect(await rejecting.strings("es", {})).toEqual({});
  });

  it("strings keeps only string values, and so do the strings of a chosen language", async () => {
    const c = apiOver(async () => ({ "core:a": "x", "core:b": 3 }), () => () => {});
    expect(await c.strings("es", {})).toEqual({ "core:a": "x" });
    const chosen = apiOver(async () => ({ ok: true, language: "es", strings: { "core:a": "x", "core:b": {} } }), () => () => {});
    expect(await chosen.choose("es", {})).toEqual({ ok: true, language: "es", strings: { "core:a": "x" } });
    const noStrings = apiOver(async () => ({ ok: true, language: "es" }), () => () => {});
    expect(await noStrings.choose("es", {})).toEqual({ ok: true, language: "es", strings: {} });
  });

  it("state answers only a well-formed state", async () => {
    const good = { language: "es", cached: [], missing: 0, canTranslate: true, run: null };
    expect(await apiOver(async () => good, () => () => {}).state({})).toEqual(good);
    expect(await apiOver(async () => ({ ...good, run: "x" }), () => () => {}).state({})).toBeNull();
    expect(await apiOver(async () => ({ ...good, missing: "1" }), () => () => {}).state({})).toBeNull();
    const cached = { ...good, cached: [{ tag: "es", complete: true }] };
    expect(await apiOver(async () => cached, () => () => {}).state({})).toEqual(cached);
    for (const bad of [{ ...good, cached: [null] }, { ...good, cached: ["es"] }, { ...good, cached: [{ tag: 3 }] }, { ...good, canTranslate: "yes" }, { ...good, canTranslate: undefined }]) {
      expect(await apiOver(async () => bad, () => () => {}).state({})).toBeNull();
    }
    for (const canTranslate of ["no-engine", "mock"]) {
      expect(await apiOver(async () => ({ ...good, canTranslate }), () => () => {}).state({})).not.toBeNull();
    }
  });

  it("a result needs a boolean ok, and a switch needs a string language", async () => {
    const answer = (v: unknown) => apiOver(async () => v, () => () => {});
    expect(await answer({ ok: "yes" }).translate("es", {})).toEqual({ ok: false, reason: "failed" });
    expect(await answer({ ok: 1 }).cancel()).toEqual({ ok: false });
    expect(await answer({ ok: true }).choose("es", {})).toEqual({ ok: false, reason: "failed" });
    expect(await answer({ ok: true, language: 3 }).choose("es", {})).toEqual({ ok: false, reason: "failed" });
    expect(await answer({ ok: false, reason: "needs-translation" }).choose("es", {})).toEqual({ ok: false, reason: "needs-translation" });
  });

  it("onChange hears only well-formed states and returns the unsubscribe", () => {
    let push: (v: unknown) => void = () => {};
    const off = vi.fn();
    const subscribe = vi.fn((_ch: string, l: (v: unknown) => void) => ((push = l), off));
    const c = apiOver(async () => null, subscribe);
    const got: unknown[] = [];
    const unsubscribe = c.onChange((s) => got.push(s));
    expect(subscribe).toHaveBeenCalledWith("changed", expect.any(Function));
    push(null);
    push({ language: 3 });
    push({ language: "es", cached: [], missing: 0, canTranslate: true, run: null });
    expect(got).toHaveLength(1);
    unsubscribe();
    expect(off).toHaveBeenCalledOnce();
  });
});
