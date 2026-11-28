import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getEngine } from "@humanharness/engines";
import type { ConfiguredApp, FolderPick, MoveResult } from "@humanharness/protocol";
import { type History, moveJournal, profileDir } from "@humanharness/workspace";
import type { BrowserWindow, Dialog } from "electron";
import { type ConfigStore, historyDir } from "./config";
import { type ExclusiveDeps, folderExclusive } from "./folder-exclusive";
import { type MoveDeps, moveFolder, precheckMove } from "./move-folder";
import { checkFolder } from "./validate";

export interface FolderIpcDeps extends ExclusiveDeps {
  window(): BrowserWindow | null;
  config(): ConfigStore;
  pluginStateRoot(): string | null;
  userData(): string;
  dialog: Pick<Dialog, "showOpenDialog">;
  shell: { openPath(p: string): Promise<string>; trashItem(p: string): Promise<void> };
  baseOf(c: { folder: string; profile?: string }): string;
  standaloneHistory(key: string): Promise<History>;
  openHistory(): Promise<History | null>;
}

/** What `moveFolder` needs to move the folder `c` names. */
function moveDeps(d: FolderIpcDeps, c: ConfiguredApp): MoveDeps {
  const userData = d.userData();
  // Read without creating a history: a folder that has none yet has no tracked files.
  const hasHistory = (folder: string) => fs.access(historyDir(userData, folder)).then(() => true, () => false);
  // With profiles every profile's history moves with the folder (spec §4); without them, the folder's own (D0).
  const people = d.profilesCtl();
  const profileIds = async () => (people ? (await people.state()).list.map((p) => p.id) : []);
  const pluginStateRoot = d.pluginStateRoot();
  return {
    check: (folder) => checkFolder(folder, os.homedir()),
    tracked: people
      ? async () => {
          // Every profile's tracked files, relative to the app's folder. The runtime is closed by now
          // (`folderExclusive` closes it before the move), so each history is opened on its own.
          const extra = getEngine(c.engineId).instructionsFile?.path;
          const ignore = [".harness/", "AGENTS.md", ...(extra ? [extra] : [])];
          const out: string[] = [];
          for (const id of await profileIds()) {
            const folder = profileDir(c.folder, id);
            if (!(await hasHistory(folder))) continue;
            const history = await d.standaloneHistory(JSON.stringify({ folder, ignore }));
            out.push(...(await history.trackedFiles()).map((f) => `${id}/${f}`));
          }
          return out;
        }
      : async () => ((await hasHistory(d.baseOf(c))) ? ((await (await d.openHistory())?.trackedFiles()) ?? []) : []),
    ...(people ? { subfolders: profileIds } : {}),
    saveFolder: async (folder) => void (await d.config().replaceFolder(folder)),
    historyDir: (folder) => historyDir(userData, folder),
    journal: moveJournal(userData),
    ...(pluginStateRoot ? { pluginStateRoot } : {}),
    ops: { trash: (p) => d.shell.trashItem(p) },
  };
}

/** The app's folder: picking one, showing it, and moving it (spec 3d). */
export function folderIpc(d: FolderIpcDeps) {
  const { dialog, shell, validConfig } = d;
  const exclusive = folderExclusive(d);
  return {
    "hh:pickFolder": async (defaultPath: string) => {
      const result = await dialog.showOpenDialog(d.window()!, { defaultPath, properties: ["openDirectory", "createDirectory"] });
      const folder = result.canceled ? undefined : result.filePaths[0];
      if (!folder) return null;
      return { folder, problem: await checkFolder(folder, os.homedir()) } satisfies FolderPick;
    },
    "hh:revealFolder": async () => {
      const c = await validConfig();
      if (c) await shell.openPath(c.folder);
    },
    // Spec 3d §2: refused while a turn or a restore runs; turns and restores are held off until it is over.
    "hh:moveFolder": async (to: unknown): Promise<MoveResult> => {
      if (d.quitting()) throw new Error("The app is closing");
      if (typeof to !== "string" || !path.isAbsolute(to) || to.length > 1000 || to.includes("\0")) return { ok: false, error: "unsuitable" };
      const c = await validConfig();
      if (!c) throw new Error("The app is not set up yet");
      const deps = moveDeps(d, c);
      const result = await exclusive(async (from) => ({ ...(await moveFolder(from, to, deps)), to }), { precheck: (from) => precheckMove(from, to, deps) });
      if (!result.ok) return result;
      const { oldRemoved, historyMoved } = result.done;
      return { ok: true, state: result.state, ...(oldRemoved ? {} : { leftBehind: result.from }), ...(historyMoved ? {} : { historyLeftBehind: true }) };
    },
  };
}
