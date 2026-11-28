import path from "node:path";
import { defineMod } from "@humanharness/mod-sdk";
import type { CoreFolderTools, CoreMainCtx } from "@humanharness/mod-sdk/core";
import type { AppState, MoveResult } from "@humanharness/protocol";
import { moveJournal } from "@humanharness/workspace";
import { type MoveDeps, moveFolder, precheckMove } from "./main/move-folder";

/** What `moveFolder` needs: the app's tools for the folder it is on, and the journal start-up recovery reads. */
function moveDeps(tools: CoreFolderTools, userData: string): MoveDeps {
  const { trash, check, ...rest } = tools;
  return { ...rest, check: check as MoveDeps["check"], journal: moveJournal(userData), ops: { trash } };
}

export default defineMod({
  id: "move-folder",
  main(base) {
    const ctx = base as unknown as CoreMainCtx<unknown>;
    // A headless run has no app: there is no window to move the folder from.
    const { app } = ctx;
    if (!app) return;
    // Spec 3d §2: refused while a turn or a restore runs; turns and restores are held off until it is over.
    ctx.handle("hh:moveFolder", async (to: unknown): Promise<MoveResult> => {
      if (app.folder.quitting()) throw new Error("The app is closing");
      if (typeof to !== "string" || !path.isAbsolute(to) || to.length > 1000 || to.includes("\0")) return { ok: false, error: "unsuitable" };
      const result = await app.folder.exclusive(async (from, tools) => ({ ...(await moveFolder(from, to, moveDeps(tools, app.userData))), to }), {
        precheck: (from, tools) => precheckMove(from, to, moveDeps(tools, app.userData)),
      });
      if (!result.ok) return result as MoveResult;
      const { oldRemoved, historyMoved } = result.done;
      return { ok: true, state: result.state as AppState, ...(oldRemoved ? {} : { leftBehind: result.from }), ...(historyMoved ? {} : { historyLeftBehind: true }) };
    });
  },
});
