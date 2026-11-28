import language from "../../mods/language/src/ui";
import type { LanguageControl } from "../../mods/language/src/ui/language-control";
import { LanguageOffer } from "../../mods/language/src/ui/LanguageOffer";
import { LanguageRow } from "../../mods/language/src/ui/LanguageRow";
import { createBlockRegistry } from "../src/layout/registry";
import type { BlockRegistry, CorePlace, CorePlaceProps, Slots } from "../src/layout/registry";

/** A registry that holds what the `language` core mod registers, as the shell's renderer entry does. */
export function languageRegistry(registry: BlockRegistry = createBlockRegistry()): BlockRegistry {
  language.ui?.({
    id: "language",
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
