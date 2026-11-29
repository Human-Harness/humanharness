import { type CorePlaceProps, type CoreUiCtx } from "@humanharness/ui";
import { defineMod } from "@humanharness/mod-sdk";
import { BackendCard } from "./ui/BackendCard";

/** Hatches §4.3: only a harness with a backend gets the card and its listener (D0). */
function BackendPlace({ client, state }: CorePlaceProps) {
  return state.hatches?.backend ? <BackendCard client={client} /> : null;
}

export default defineMod({
  id: "backend",
  ui: (mod) => {
    // A core mod: places are not in mod-sdk's `UiCtx`.
    (mod as unknown as CoreUiCtx).place("app.screen", BackendPlace);
  },
});
