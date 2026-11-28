import type { ReactElement } from "react";
import { SlotBoundary } from "./BlockBoundary";
import type { BlockRegistry, CorePlace, CorePlaceProps } from "./registry";

/**
 * What core mods put in `place`, each behind its own boundary, in the order they were put there. A list, not an
 * element: with nothing there the screen's markup is the core's own (a card's hairlines count its children).
 */
export function corePlace(registry: BlockRegistry, place: CorePlace, props: CorePlaceProps): ReactElement[] {
  return registry
    .slot("place")
    .filter((p) => p.place === place)
    .map((p) => (
      <SlotBoundary key={p.key} mod={p.mod} client={props.client}>
        <p.Component {...props} />
      </SlotBoundary>
    ));
}
