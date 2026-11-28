import { offeredLanguage } from "@humanharness/harness-sdk/language";
import type { LanguageCall } from "../api";
import type { TranslationService } from "./translation";

/** The window's harness map: a plain object, else none (the service bounds and flattens it). */
const harnessMap = (raw: unknown): object => (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {});

/**
 * The handlers of the five calls (language spec). Every renderer argument is checked here first (a tag the app can't
 * offer never reaches the service) and every answer is data; a throw is a bug, logged, answered with a fallback.
 */
export function languageHandlers(
  svc: Pick<TranslationService, "state" | "choose" | "translate" | "cancel" | "strings">,
): Record<LanguageCall, (...args: unknown[]) => Promise<unknown>> {
  const call = (fn: () => unknown, fallback: unknown): Promise<unknown> =>
    Promise.resolve()
      .then(fn)
      .catch((err: unknown) => {
        console.error("A language call failed", err);
        return fallback;
      });
  const failed = { ok: false as const, reason: "failed" as const };
  const invalid = { ok: false as const, reason: "invalid" as const };
  return {
    state: (harness) => call(() => svc.state(harnessMap(harness)), null),
    choose: (tag, harness) =>
      offeredLanguage(tag) ? call(() => svc.choose(tag, harnessMap(harness)), failed) : Promise.resolve(invalid),
    translate: (tag, harness) =>
      offeredLanguage(tag) ? call(() => svc.translate(tag, harnessMap(harness)), failed) : Promise.resolve(invalid),
    cancel: () => call(() => svc.cancel(), { ok: false }),
    strings: (tag, harness) =>
      offeredLanguage(tag) ? call(() => svc.strings(tag, harnessMap(harness)), {}) : Promise.resolve({}),
  };
}
