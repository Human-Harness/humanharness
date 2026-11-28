import language from "../../mods/language/src/ui";
import { newestFakeClient } from "./fake-client";
import type { LanguageControl } from "../../mods/language/src/ui/language-control";
import { LanguageOffer } from "../../mods/language/src/ui/LanguageOffer";
import { LanguageRow } from "../../mods/language/src/ui/LanguageRow";
import { createBlockRegistry } from "../src/layout/registry";
import type { BlockRegistry, CorePlace, CorePlaceProps, Slots } from "../src/layout/registry";

/** A registry that holds what the `language` core mod registers, as the shell's renderer entry does. */
export function languageRegistry(registry: BlockRegistry = createBlockRegistry()): BlockRegistry {
  // The mod's ipc and push, answered by the newest FakeClient's `language` (what main's handlers answer in the app).
  const call = async (name: string, payload?: unknown) => {
    const api = newestFakeClient()?.language as unknown as Record<string, ((...a: unknown[]) => unknown) | undefined> | undefined;
    const answer = api?.[name];
    if (!answer) throw new Error(`no such call ${name}`);
    return answer(...(Array.isArray(payload) ? payload : []));
  };
  const on = (name: string, fn: (value: unknown) => void) => {
    const api = newestFakeClient()?.language;
    return name === "changed" && api ? api.onChange(fn as never) : () => {};
  };
  language.ui?.({
    id: "language",
    call,
    on,
    place: (place: CorePlace, component: unknown) => registry.add("place", { mod: "language", key: `language-${place}`, place, Component: component as never }),
    bootStrings: (strings: Slots["bootStrings"]["strings"]) => registry.add("bootStrings", { mod: "language", strings }),
  } as never);
  return registry;
}

/** The mod's Settings row and Home offer with a language control the test gives, in place of the window's own. */
export function languageParts(control: LanguageControl, registry: BlockRegistry = createBlockRegistry()): BlockRegistry {
  const add = (place: CorePlace, Component: Slots["place"]["Component"]) => registry.add("place", { mod: "language", key: `language-${place}`, place, Component });
  add("general.first", ({ state }: CorePlaceProps) => <LanguageRow state={state} language={control} />);
  add("home.offer", (props: CorePlaceProps) => <LanguageOffer {...props} language={control} />);
  return registry;
}
