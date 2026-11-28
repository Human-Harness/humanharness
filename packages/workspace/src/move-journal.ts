// A folder move's journal, and settling a move a quit or crash cut short. The core runs `recoverMove` at startup,
// before anything opens the folder or its history; the move itself writes the journal as it goes.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isProfileId } from "./profiles";

/** How far a move got: written to the journal before each step, so a start after a crash knows what is whose. */
export type MoveStage = "copying" | "renaming" | "copied" | "config-saved" | "history-moved";

export interface MoveJournal {
  from: string;
  to: string;
  /**
   * The temporary place next to `to` (`<to>.hh-moving-<random>`), made by this move; the copy is made inside
   * it under the folder's own name (`copyIn`), so the copy starts in a folder nobody else had.
   */
  temp: string;
  stage: MoveStage;
  /** Where a stale history of `to` was set aside. */
  setAside?: string;
  /** A harness with profiles: each history the move carries (`rel` is the profile's folder) and where a stale one went. */
  histories?: { rel: string; setAside?: string }[];
}

/** Where the move journal lives in the app's data folder. */
export const moveJournal = (userData: string) => path.join(userData, "move-journal.json");

/** Histories set aside by a move are kept this long, then pruned. */
export const REPLACED_KEEP_MS = 30 * 24 * 60 * 60_000;
/** What marks a temporary place a move made next to the new one. */
export const TEMP_MARK = ".hh-moving-";
/** Where the copy is made inside the temporary place. */
export const copyIn = (temp: string, to: string) => path.join(temp, path.basename(to));

const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

/** Removes the histories a move set aside (`<history>.replaced-<ms>`) once they are older than `keepMs`. */
export async function pruneReplaced(historyRoot: string, now: number, keepMs = REPLACED_KEEP_MS): Promise<void> {
  const names = await fs.readdir(historyRoot).catch(() => [] as string[]);
  for (const name of names) {
    const at = /\.replaced-(\d+)$/.exec(name);
    if (!at || now - Number(at[1]) <= keepMs) continue;
    await fs.rm(path.join(historyRoot, name), { recursive: true, force: true }).catch((err: unknown) => console.error("Could not prune an old history", err));
  }
}

/** Writes the journal whole: to a temporary file first, then renamed over it. */
export async function writeJournal(file: string, j: MoveJournal): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(j, null, 2));
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

export const clearJournal = (file: string) => fs.rm(file, { force: true }).catch((err: unknown) => console.error("Could not clear the move journal", err));

export interface RecoverDeps {
  journal: string;
  /** The folder the config names now: the truth the history is made to follow. */
  currentFolder(): Promise<string | undefined>;
  historyDir(folder: string): string;
  /** The file operations recovery uses (tests replace them). */
  ops?: Partial<Pick<typeof fs, "rm" | "rename">>;
  now?: () => number;
}

/**
 * At startup, settles a move a quit or crash cut short, from its journal. The config decides: when it names
 * the new place the history is moved after it; when it names the old place the copy this move made (and its
 * temporary copy) is removed and the history is put back. The old folder is never removed here: the answer
 * names it (`leftBehind`) when the move went through. Null when there was no journal (or it couldn't be read), or
 * when the config names no folder or can't be read: then nothing is touched and the journal stays for a later start.
 */
export async function recoverMove(d: RecoverDeps): Promise<{ folder: string; leftBehind?: string } | null> {
  const ops: Required<NonNullable<RecoverDeps["ops"]>> = {
    rm: (...args) => fs.rm(...args),
    rename: (...args) => fs.rename(...args),
    ...d.ops,
  };
  let j: MoveJournal;
  try {
    j = JSON.parse(await fs.readFile(d.journal, "utf8")) as MoveJournal;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    console.error("Could not read the move journal; nothing was touched", err);
    await clearJournal(d.journal);
    return null;
  }
  const stages: MoveStage[] = ["copying", "renaming", "copied", "config-saved", "history-moved"];
  if (
    typeof j?.from !== "string" ||
    typeof j.to !== "string" ||
    typeof j.temp !== "string" ||
    !j.temp.startsWith(`${j.to}${TEMP_MARK}`) ||
    path.dirname(j.temp) !== path.dirname(j.to) ||
    !stages.includes(j.stage)
  ) {
    console.error("The move journal makes no sense; nothing was touched");
    await clearJournal(d.journal);
    return null;
  }
  // Profiles: every history the journal lists; an older journal (or a folder without profiles) has the one.
  const histories = j.histories ?? [{ rel: "", ...(j.setAside ? { setAside: j.setAside } : {}) }];
  if (
    !Array.isArray(histories) ||
    !histories.every(
      (h) =>
        typeof h === "object" &&
        h !== null &&
        (h.rel === "" || isProfileId(h.rel)) &&
        (h.setAside === undefined || (typeof h.setAside === "string" && h.setAside.startsWith(`${d.historyDir(path.join(j.to, h.rel))}.replaced-`))),
    )
  ) {
    console.error("The move journal makes no sense; nothing was touched");
    await clearJournal(d.journal);
    return null;
  }

  // The config decides: while it names no folder (or can't be read) nothing is touched and the journal stays.
  const folder = await d.currentFolder().catch((err: unknown) => {
    console.error("Could not read the config", err);
    return undefined;
  });
  if (folder === undefined) {
    console.error("The config names no folder; the interrupted move is settled at a later start");
    return null;
  }
  // The temporary copy the journal names is ours; any other `*.hh-moving-*` is left alone.
  const copyLeft = await exists(copyIn(j.temp, j.to));
  if (await exists(j.temp)) await ops.rm(j.temp, { recursive: true, force: true }).catch((err: unknown) => console.error("Could not remove the temporary copy", err));
  // `to` is ours once the copy was renamed there (it is gone from the temporary place by then).
  const toIsOurs = j.stage !== "copying" && !copyLeft;
  try {
    const pairs = histories.map((h) => ({ ...h, old: d.historyDir(path.join(j.from, h.rel)), new: d.historyDir(path.join(j.to, h.rel)) }));
    if (folder === j.to) {
      for (const p of pairs) {
        if (await exists(p.old)) {
          if (await exists(p.new)) await ops.rename(p.new, `${p.new}.replaced-${(d.now ?? Date.now)()}`);
          await ops.rename(p.old, p.new);
        }
      }
      await pruneReplaced(path.dirname(d.historyDir(j.to)), (d.now ?? Date.now)());
      await clearJournal(d.journal);
      return { folder, ...((await exists(j.from)) ? { leftBehind: j.from } : {}) };
    }
    if (folder === j.from) {
      // A history may have moved from "config-saved" on (a rollback cut short puts the config back first). What is at
      // the new place is ours once a stale one there was set aside (or there was none).
      const mayHaveMoved = j.stage === "config-saved" || j.stage === "history-moved";
      for (const p of pairs) {
        const ours = !p.setAside || (await exists(p.setAside));
        if (mayHaveMoved && ours && !(await exists(p.old)) && (await exists(p.new))) await ops.rename(p.new, p.old);
        if (p.setAside && (await exists(p.setAside)) && !(await exists(p.new))) await ops.rename(p.setAside, p.new);
      }
      // The copy goes only while the old folder is still there.
      if (toIsOurs && (await exists(j.to)) && (await exists(j.from))) await ops.rm(j.to, { recursive: true, force: true });
      await clearJournal(d.journal);
      return { folder };
    }
  } catch (err) {
    // The journal stays: the next start tries again.
    console.error("Could not settle the interrupted move", err);
    return { folder };
  }
  console.error("The config names neither place of the interrupted move; nothing was touched");
  await clearJournal(d.journal);
  return { folder };
}
