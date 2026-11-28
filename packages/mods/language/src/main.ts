import { defineMod } from "@humanharness/mod-sdk";
import type { CoreMainCtx } from "@humanharness/mod-sdk/core";
import { LANGUAGE_CALLS, LANGUAGE_CHANGED } from "./api";
import { languageHandlers } from "./main/language-ipc";
import { buildTranslation } from "./main/translation";

export default defineMod({
  id: "language",
  main(base) {
    const ctx = base as unknown as CoreMainCtx<unknown>;
    // A headless run has no app: there is no window to translate.
    if (!ctx.app) return;
    const translation = buildTranslation(ctx.app, (state) => ctx.push(LANGUAGE_CHANGED, state));
    // Language on demand (plan 5b): every answer is data; the state is pushed to the ui. The five calls are the mod's
    // own ipc: its ui calls them by name, with its arguments as an array.
    const handlers = languageHandlers(translation);
    for (const name of LANGUAGE_CALLS) void ctx.ipc(name, (args) => handlers[name](...(Array.isArray(args) ? args : [])));
    // A run stops (the batches it saved stay) when the app quits, when the mod is turned off, and when the engine
    // changes: it belongs to the old engine (plan Decision 12).
    const stop = () => translation.stop().catch((err: unknown) => console.error("Could not stop the translation", err));
    ctx.on.close(stop);
    ctx.on.dispose?.(() => void stop());
    ctx.app.onEngineChange(stop);
    // The words main shows itself (the go-back dialog), from the cached translation.
    ctx.app.strings.provide((language) => translation.strings(language, {}).catch(() => ({})) as Promise<Record<string, string>>);
  },
});
