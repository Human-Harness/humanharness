// What `app.folder.exclusive` hands to the work it runs: what only the shell knows about the folder it is on.
import { promises as fs } from "node:fs";
import os from "node:os";
import { getEngine } from "@humanharness/engines";
import type { ConfiguredApp } from "@humanharness/protocol";
import { type History, profileDir } from "@humanharness/workspace";
import { type ConfigStore, historyDir } from "./config";
import type { FolderTools } from "./folder-exclusive";
import { pluginStateKey } from "./plugin-state";
import type { Profiles } from "./profiles";
import { checkFolder } from "./validate";

export interface FolderToolsDeps {
  config(): ConfigStore;
  userData(): string;
  profilesCtl(): Profiles | null;
  pluginStateRoot(): string | null;
  trash(path: string): Promise<void>;
  baseOf(c: { folder: string; profile?: string }): string;
  standaloneHistory(key: string): Promise<History>;
  openHistory(): Promise<History | null>;
}

/** The tools for the app `c` names. */
export function folderTools(d: FolderToolsDeps, c: ConfiguredApp): FolderTools {
  const userData = d.userData();
  // Read without creating a history: a folder that has none yet has no tracked files.
  const hasHistory = (folder: string) => fs.access(historyDir(userData, folder)).then(() => true, () => false);
  // With profiles every profile has its own history (spec §4); without them, the folder has one (D0).
  const people = d.profilesCtl();
  const profileIds = async () => (people ? (await people.state()).list.map((p) => p.id) : []);
  const pluginStateRoot = d.pluginStateRoot();
  return {
    pluginStateKey,
    check: (folder) => checkFolder(folder, os.homedir()),
    tracked: people
      ? async () => {
          // Every profile's tracked files, relative to the app's folder. The runtime is closed by now
          // (`folderExclusive` closes it before the work), so each history is opened on its own.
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
    ...(pluginStateRoot ? { pluginStateRoot } : {}),
    trash: (p) => d.trash(p),
  };
}
