import moveFolder from "../../mods/move-folder/src/ui";
import { createBlockRegistry } from "../src/layout/registry";
import type { BlockRegistry, CorePlace } from "../src/layout/registry";

/** A registry that holds what the `move-folder` core mod registers, as the shell's renderer entry does. */
export function moveFolderRegistry(registry: BlockRegistry = createBlockRegistry()): BlockRegistry {
  // A key per registration: the mod registers the places under the Folder row only while they show.
  let placed = 0;
  let busy: (() => void) | undefined;
  moveFolder.ui?.({
    id: "move-folder",
    place: (place: CorePlace, component: unknown) => registry.add("place", { mod: "move-folder", key: `move-folder-${placed++}`, place, Component: component as never }),
    folderBusy: (on: boolean) => {
      busy?.();
      busy = on ? registry.add("folderBusy", { mod: "move-folder" }) : undefined;
    },
  } as never);
  return registry;
}
