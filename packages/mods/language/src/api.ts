import type { Language } from "@humanharness/harness-sdk/language";
import type { UiCtx } from "@humanharness/mod-sdk";
import type { GeneratedStrings, LanguageChoose, LanguageStart, LanguageState } from "@humanharness/protocol";

/** The mod's own ipc names (language spec): the ui's five calls, and the `changed` push of the state. */
export const LANGUAGE_CALLS = ["state", "choose", "translate", "cancel", "strings"] as const;
export type LanguageCall = (typeof LANGUAGE_CALLS)[number];
export const LANGUAGE_CHANGED = "changed";

/** What the window asks of the mod's main. Every answer is data; with the mod off: no state, no switch, no run, English. */
export interface LanguageApi {
  state(harness: Record<string, unknown>): Promise<LanguageState | null>;
  choose(tag: Language, harness: Record<string, unknown>): Promise<LanguageChoose>;
  translate(tag: Language, harness: Record<string, unknown>): Promise<LanguageStart>;
  cancel(): Promise<{ ok: boolean }>;
  strings(tag: Language, harness: Record<string, unknown>): Promise<GeneratedStrings>;
  onChange(listener: (state: LanguageState) => void): () => void;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A minimal shape check: enough that the screens can read it without a throw. */
const isState = (v: unknown): v is LanguageState =>
  isObject(v) &&
  typeof v.language === "string" &&
  Array.isArray(v.cached) &&
  v.cached.every((c) => isObject(c) && typeof c.tag === "string") &&
  typeof v.missing === "number" &&
  (v.canTranslate === true || v.canTranslate === "no-engine" || v.canTranslate === "mock") &&
  (v.run === null || isObject(v.run));
const isResult = (v: unknown): v is { ok: boolean } => isObject(v) && typeof v.ok === "boolean";
/** A choose answer: a switch must name the language it switched to. */
const isChoose = (v: unknown): boolean => isResult(v) && (!v.ok || typeof (v as Record<string, unknown>).language === "string");
/** Only the string values of a strings map (anything else would reach i18next). */
const onlyStrings = (v: unknown): GeneratedStrings =>
  isObject(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string")) : {};

/** The calls over the mod's own ipc: every answer is data, a rejected call included; the same fallbacks as main. */
export function languageApi(ui: Pick<UiCtx, "call" | "on">): LanguageApi {
  const ask = <T>(fallback: T, ok: (v: unknown) => boolean, name: LanguageCall, ...args: unknown[]): Promise<T> =>
    Promise.resolve()
      .then(() => ui.call!(name, args))
      .then(
        (v) => (ok(v) ? (v as T) : fallback),
        () => fallback,
      );
  const failed = { ok: false as const, reason: "failed" as const };
  return {
    state: (harness) => ask<LanguageState | null>(null, isState, "state", harness),
    choose: (tag, harness) =>
      ask<LanguageChoose>(failed, isChoose, "choose", tag, harness).then((r) => (r.ok ? { ...r, strings: onlyStrings(r.strings) } : r)),
    translate: (tag, harness) => ask<LanguageStart>(failed, isResult, "translate", tag, harness),
    cancel: () => ask<{ ok: boolean }>({ ok: false }, isResult, "cancel"),
    strings: (tag, harness) => ask<unknown>({}, isObject, "strings", tag, harness).then(onlyStrings),
    onChange: (listener) => ui.on?.(LANGUAGE_CHANGED, (v) => (isState(v) ? listener(v) : undefined)) ?? (() => {}),
  };
}
