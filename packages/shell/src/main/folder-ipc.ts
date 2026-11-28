import os from "node:os";
import type { ConfiguredApp, FolderPick } from "@humanharness/protocol";
import type { BrowserWindow, Dialog } from "electron";
import { checkFolder } from "./validate";

export interface FolderIpcDeps {
  window(): BrowserWindow | null;
  dialog: Pick<Dialog, "showOpenDialog">;
  shell: { openPath(p: string): Promise<string> };
  validConfig(): Promise<ConfiguredApp | null>;
}

/** The app's folder: picking one and showing it (spec 3d). */
export function folderIpc(d: FolderIpcDeps) {
  const { dialog, shell, validConfig } = d;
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
  };
}
