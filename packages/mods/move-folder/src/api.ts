import type { UiCtx } from "@humanharness/mod-sdk";
import type { MoveResult } from "@humanharness/protocol";

/** What the window asks of the mod's main, over the mod's own ipc. With the mod off the call rejects. */
export interface MoveApi {
  /** Moves the work folder to `to`; a move that didn't happen answers with why. */
  move(to: string): Promise<MoveResult>;
}

export function moveApi(ui: Pick<UiCtx, "call">): MoveApi {
  return { move: (to) => ui.call!("move", to) as Promise<MoveResult> };
}
