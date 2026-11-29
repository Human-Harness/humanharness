import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import git from "isomorphic-git";
import { PLUGIN_ID, TOOL_ID } from "@humanharness/harness-sdk";
import { CONTEXT_PREFIX, DATA_PREFIX, ENGINE_PREFIX, MATERIAL_KEEP, MOD_ID, NOTES_PREFIX, REVIEWS_PREFIX, isScopeDir } from "./layout";
import { FileIndex, type FileIndexData, addCommit, emptyIndex } from "./file-index";
import { type TimelineCommit, type TimelineEntry, groupTimeline, namedPath } from "./file-timeline";
import { BEFORE_MESSAGE } from "./subjects";

/**
 * A path the history tracks inside an ignored folder: a prefix (the notes, the data), or the files `match` names at
 * most `depth` folders below `prefix` (material spec §4: `MATERIAL_KEEP`).
 */
export type HistoryKeep = string | { readonly prefix: string; readonly match: RegExp; readonly depth: number };

/**
 * What the app's history keeps under `.harness/`: the notes, the data, the review records and the context pins; with
 * material, its registry and decisions (`MATERIAL_KEEP`). The one rule for the shell's history and the runtime's, so
 * both agree (D0 without material). A harness that never reviews has no file under `REVIEWS_PREFIX`, and one whose
 * person never pins has no file under `CONTEXT_PREFIX`, so its commits don't change. With `enginePresets`, the scopes'
 * engine config too (hatches spec §5.1); without it, never (D0).
 */
export const appHistoryKeep = (material: boolean, enginePresets = false): HistoryKeep[] => [
  NOTES_PREFIX,
  DATA_PREFIX,
  REVIEWS_PREFIX,
  CONTEXT_PREFIX,
  ...(material ? [MATERIAL_KEEP] : []),
  ...(enginePresets ? [ENGINE_PREFIX] : []),
];

const keeps = (k: HistoryKeep, file: string): boolean => (typeof k === "string" ? file.startsWith(k) : k.match.test(file));

const AUTHOR = { name: "Human Harness", email: "history@humanharness.local" };

/**
 * How long after a commit the file index is written (file-timeline spec §3.3). A commit only advances the index this
 * History holds; the file follows once things go quiet, in one write for a burst of commits, so a big index never
 * slows a commit down. `flush` writes it at once (closing, quitting, moving the folder).
 */
export const INDEX_WRITE_DELAY_MS = 1000;

/** The Histories whose index has changed since it was last written. */
const pendingIndexes = new Set<History>();

/** Writes every History's pending file index now (the app quits, the folder moves). */
export async function flushFileIndexes(): Promise<void> {
  await Promise.all([...pendingIndexes].map((h) => h.flush()));
}

/** The newest commits of a file a timeline reads (Open questions Q7). */
export const MAX_TIMELINE_COMMITS = 1000;

/**
 * The temp files `writeNote`, the data store, the review records and the context pins rename into place (`<file>.md.<uuid>.tmp`,
 * `<file>.json.<uuid>.tmp`), and the hidden `.<name>.md.<uuid>.tmp` a review's answer renames over a document (left
 * behind only by a crash); the person's own `.tmp` files stay tracked.
 */
const isAppTempFile = (file: string): boolean =>
  /(^|\/)\.[^/]+\.md\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i.test(file) ||
  (file.startsWith(NOTES_PREFIX) && /\.md\.[0-9a-f-]+\.tmp$/.test(file.slice(NOTES_PREFIX.length))) ||
  (file.startsWith(DATA_PREFIX) && /\.json\.[0-9a-f-]+\.tmp$/.test(file.slice(DATA_PREFIX.length))) ||
  (file.startsWith(REVIEWS_PREFIX) && /\.json\.[0-9a-f-]+\.tmp$/.test(file.slice(REVIEWS_PREFIX.length))) ||
  (file.startsWith(CONTEXT_PREFIX) && /\.json\.[0-9a-f-]+\.tmp$/.test(file.slice(CONTEXT_PREFIX.length)));

export interface HistoryEntry {
  sha: string;
  /** The commit's subject (its first line). */
  message: string;
  date: Date;
  /** The task the commit belongs to (its `Task:` trailer); null outside any task. */
  task: string | null;
  /** The task's manifest action (its `Action:` trailer); null for a free question or outside any task. */
  action: string | null;
  /** The task's scope (its `Scope:` trailer), only for a harness with scopes. */
  scope?: string;
  /** The task's phase (its `Phase:` trailer), only for an action with phases. */
  phase?: string;
  /** The plugin whose prepared task this is (its `Plugin:` trailer), only for such tasks. */
  plugin?: string;
  /** The mod that started the task (`Mod:`). */
  mod?: string;
  /** The job this run is (its `Job:` trailer), only for job runs. */
  job?: string;
  /** The other running tasks this commit's paths are shared with (its `Shared:` trailers), only on a shared commit. */
  shared?: string[];
  /** The harness tool that wrote this commit's data (its `Tool:` trailer), only for a tool's write. */
  tool?: string;
}

/** The task a history commit belongs to, written as git trailers under its subject. */
export interface HistoryTrailer {
  task: string;
  action?: string;
  /** The task's scope, `_app` included; only for a harness with scopes (spec §3.3). */
  scope?: string;
  /** The task's phase now (task-phases spec §6); only for an action with phases. */
  phase?: string;
  /** The plugin whose prepared task this is, plugins spec §5.3; only for such tasks. */
  plugin?: string;
  /** The mod that started the task. */
  mod?: string;
  /** The job this run is (parallel spec §8); only for job runs. */
  job?: string;
  /** Other running tasks that may also have changed this commit's paths (spec §5.2); only on a shared commit. */
  shared?: string[];
  /** The harness tool whose data write this is (tools spec §8.3); only for a tool's write. */
  tool?: string;
}

/** A harness tool's write outside any task (tools spec §8.3): its commit carries the `Tool:` line alone. */
export interface ToolOnlyTrailer {
  task: null;
  tool: string;
}

/** What a commit may be tagged with: a task's trailer, or a tool's alone. */
export type CommitTrailer = HistoryTrailer | ToolOnlyTrailer;

/** The tracked paths that differ from HEAD, each with its working blob id (null: deleted). */
export type DirtyState = ReadonlyMap<string, string | null>;

/** A commit after a given point, with the paths it changed (`History.commitsSince`). */
export interface CommitSince {
  sha: string;
  task: string | null;
  paths: string[];
}

/** A file a task added, changed or deleted (tracked files only). */
export interface FileChange {
  path: string;
  kind: "added" | "modified" | "deleted";
}

/** The history commits of one task, as the History panel shows them. */
export interface HistoryTask {
  /** Null: the "Outside a task" group (commits outside any task). */
  taskId: string | null;
  actionId: string | null;
  /** The scope the task ran in, when the harness has scopes. */
  scopeId?: string;
  /**
   * Where "Undo this task" lands: the task's first "Before message" snapshot when its first
   * commit is one (so the person's own edits made before the task stay), else the commit before the task's
   * first commit; null when the group starts at the very first commit.
   */
  start: string | null;
  /** The group's newest commit. */
  end: string;
  /** The date of `end`. */
  date: Date;
  /**
   * Tasks: the tree diff from `start` to `end`; with `ownCommits`, the union of its own commits' changes (parallel spec
   * §5.3), the commit at `start` left out. Outside a task: the union of its commits' own changes.
   */
  changes: FileChange[];
  /** Newest first. */
  entries: HistoryEntry[];
}

const byPath = (a: FileChange, b: FileChange) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** git's mode for a symlink entry: its blob holds the link's target path. */
const LINK_MODE = 0o120000;

/** What a restore did: the new commit (null when nothing changed) and the paths it skipped because it couldn't write them safely. */
export interface RestoreResult {
  sha: string | null;
  skipped: string[];
}

/** A commit and the tracked paths it touched (plus the path an `Answer:`/`Approved:` subject names). */
export interface CommitPaths {
  sha: string;
  paths: string[];
}

/** True when `dir` (or its nearest existing ancestor) resolves inside `root`, the folder's real path. */
async function resolvesInside(root: string, dir: string): Promise<boolean> {
  let probe = dir;
  for (;;) {
    try {
      const real = await fs.promises.realpath(probe);
      return real === root || real.startsWith(root + path.sep);
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return false;
      probe = parent;
    }
  }
}

/** Writes `data` to `file` as a regular file; with O_NOFOLLOW (where the OS has it) a link put there meanwhile makes it fail instead of writing through. */
async function writeNoFollow(file: string, data: Buffer, mode: number): Promise<void> {
  const { O_WRONLY, O_CREAT, O_TRUNC, O_NOFOLLOW = 0 } = fs.constants;
  const handle = await fs.promises.open(file, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, mode);
  try {
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}

/**
 * A path written exactly as git names it: relative, `/`-separated, no `.` or `..` segment, no trailing `/`, no `\\`.
 * Anything else could name a tracked file by another spelling (`./a.md`, `sub/../a.md`) and slip past `tracked`.
 */
export const isCanonicalPath = (p: string): boolean =>
  p !== "" && !p.startsWith("/") && !p.includes("\\") && path.posix.normalize(p) === p && !p.endsWith("/") && !p.split("/").some((s) => s === "." || s === "..");

/** A file that vanished (or became a folder) between listing and reading it reads as null; any other error is thrown. */
const goneAsNull = (err: unknown): null => {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") return null;
  throw err;
};

/** How far back `tasks` follows a task past the depth to find its first commit. */
const MAX_WALK_BACK = 1000;

/** Ids a trailer may carry (task UUIDs, manifest action ids): no spaces or line breaks. */
const TRAILER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

/** An id `withTrailer` writes as a `Task:` or `Shared:` line; any other is left out. */
export const isTrailerId = (id: string): boolean => TRAILER_ID.test(id);

/** At most this many `Shared:` lines on one commit, written or read. */
const SHARED_MAX = 8;

/**
 * `message` folded to one line, plus `Task:` and `Action:` trailers when `trailer` holds valid ids, and a tool's
 * `Tool:` line last (tools spec §8.3; alone for a tool's write outside any task).
 */
export function withTrailer(message: string, trailer?: CommitTrailer): string {
  const subject = message.replace(/\s*\n\s*/g, " ").trim();
  if (!trailer) return subject;
  const tool = trailer.tool !== undefined && TOOL_ID.test(trailer.tool) ? `Tool: ${trailer.tool}` : null;
  if (trailer.task === null || !TRAILER_ID.test(trailer.task)) return tool ? `${subject}\n\n${tool}` : subject;
  const lines = [`Task: ${trailer.task}`];
  if (trailer.action !== undefined && TRAILER_ID.test(trailer.action)) lines.push(`Action: ${trailer.action}`);
  // Checked on its own: `_app` is a scope folder, but not a valid TRAILER_ID.
  if (trailer.scope !== undefined && isScopeDir(trailer.scope)) lines.push(`Scope: ${trailer.scope}`);
  if (trailer.phase !== undefined && TRAILER_ID.test(trailer.phase)) lines.push(`Phase: ${trailer.phase}`);
  if (trailer.plugin !== undefined && PLUGIN_ID.test(trailer.plugin)) lines.push(`Plugin: ${trailer.plugin}`);
  if (trailer.mod !== undefined && MOD_ID.test(trailer.mod)) lines.push(`Mod: ${trailer.mod}`);
  if (trailer.job !== undefined && TRAILER_ID.test(trailer.job)) lines.push(`Job: ${trailer.job}`);
  const shared = new Set((trailer.shared ?? []).filter((t) => t !== trailer.task && TRAILER_ID.test(t)));
  for (const other of [...shared].slice(0, SHARED_MAX)) lines.push(`Shared: ${other}`);
  if (tool) lines.push(tool);
  return `${subject}\n\n${lines.join("\n")}`;
}

/** A trailer line as `withTrailer` writes it. */
const TRAILER_LINE = /^(Task|Action|Scope|Phase|Plugin|Mod|Job|Shared|Tool): \S+$/;

/**
 * A commit message's subject and its trailers (null when absent or not a valid id; `scope`, `phase`, `plugin`, `job`,
 * `shared` and `tool` only when present). Only a last paragraph made entirely of trailer lines counts.
 */
export function parseCommitMessage(raw: string): {
  subject: string;
  task: string | null;
  action: string | null;
  scope?: string;
  phase?: string;
  plugin?: string;
  mod?: string;
  job?: string;
  shared?: string[];
  tool?: string;
} {
  const text = raw.replace(/\r\n/g, "\n").trim();
  const paragraphs = text.split(/\n{2,}/);
  const last = paragraphs.length > 1 ? paragraphs[paragraphs.length - 1] : "";
  const trailers = last.split("\n").every((line) => TRAILER_LINE.test(line)) ? last : "";
  const value = (key: string): string | null => {
    const m = new RegExp(`^${key}: (.+)$`, "m").exec(trailers);
    return m && TRAILER_ID.test(m[1]) ? m[1] : null;
  };
  const scope = /^Scope: (.+)$/m.exec(trailers)?.[1];
  const phase = value("Phase");
  const plugin = /^Plugin: (.+)$/m.exec(trailers)?.[1];
  const mod = /^Mod: (.+)$/m.exec(trailers)?.[1];
  const job = value("Job");
  const shared = [...trailers.matchAll(/^Shared: (.+)$/gm)].map((m) => m[1]).filter((t) => TRAILER_ID.test(t)).slice(0, SHARED_MAX);
  const tool = /^Tool: (.+)$/m.exec(trailers)?.[1];
  return {
    subject: text.split("\n")[0],
    task: value("Task"),
    action: value("Action"),
    ...(isScopeDir(scope) ? { scope } : {}),
    ...(phase ? { phase } : {}),
    ...(plugin !== undefined && PLUGIN_ID.test(plugin) ? { plugin } : {}),
    ...(mod !== undefined && MOD_ID.test(mod) ? { mod } : {}),
    ...(job ? { job } : {}),
    ...(shared.length > 0 ? { shared } : {}),
    ...(tool !== undefined && TOOL_ID.test(tool) ? { tool } : {}),
  };
}

/**
 * Local, invisible version history of the user folder. The git data lives in `gitdir`
 * (outside the folder) so the user never sees it and cloud sync never touches it.
 */
export class History {
  constructor(
    private readonly folder: string,
    private readonly gitdir: string,
    private readonly ignore: string[] = [".harness/"],
    /** Paths tracked even inside an ignored folder (the notes and the data under `.harness/`, the material's decisions). */
    private readonly keep: HistoryKeep[] = [],
  ) {}

  private headTime = 0;
  private queue: Promise<unknown> = Promise.resolve();
  // Lazy: a field initializer would run before the constructor's parameter properties are set.
  private fileIndex: FileIndex | null = null;
  private get index(): FileIndex {
    return (this.fileIndex ??= new FileIndex(this.gitdir));
  }
  private readonly commitListeners = new Set<(c: CommitPaths) => void>();
  /** Bumped by every commit of this History: a read shares an update only with reads started since the same commit. */
  private generation = 0;
  /** The index being brought up to date, shared by every read of the same generation meanwhile. */
  private updating: { generation: number; run: Promise<FileIndexData> } | null = null;
  /**
   * The last index this History computed or advanced; only a commit adds to it, in place. A read at its head needs no
   * file, so an index file that can't be written or read back (a folder in its place) costs one rebuild, not one per
   * read.
   */
  private known: FileIndexData | null = null;
  /** `known` changed since it was last written; the timer that writes it. */
  private indexDirty = false;
  private indexTimer: ReturnType<typeof setTimeout> | null = null;
  private indexWrites: Promise<void> = Promise.resolve();

  /** Told after every commit, with the paths it touched (the window refreshes a file's timeline). */
  onCommit(listener: (c: CommitPaths) => void): () => void {
    this.commitListeners.add(listener);
    return () => void this.commitListeners.delete(listener);
  }

  /** Whether the history tracks `file` (relative, forward slashes). */
  tracks(file: string): boolean {
    return this.tracked(file);
  }

  /** Runs `fn` after every previously queued operation has settled. */
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async refreshHeadTime(): Promise<void> {
    const head = await this.last();
    if (head === null) {
      this.headTime = 0;
      return;
    }
    const { commit } = await git.readCommit({ fs, gitdir: this.gitdir, oid: head });
    this.headTime = commit.committer.timestamp;
  }

  private repo() {
    return { fs, dir: this.folder, gitdir: this.gitdir };
  }

  /**
   * The status walk over the folder. isomorphic-git lists a folder and then reads every name in it, filtered out or not:
   * a file renamed or removed in between (another task's temp file in `.harness/`) fails the whole walk with an ENOENT.
   * Nothing is wrong with the folder then, so the walk starts again.
   */
  private async statusMatrix(options: { filter: (file: string) => boolean }) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await git.statusMatrix({ ...this.repo(), ...options });
      } catch (err) {
        const vanished = err instanceof Error && /^ENOENT: no such file or directory, lstat '/.test(err.message);
        if (!vanished || attempt >= 5) throw err;
      }
    }
  }

  private tracked = (file: string): boolean =>
    !file.endsWith(".DS_Store") &&
    !isAppTempFile(file) &&
    (this.keep.some((k) => keeps(k, file)) || !this.ignore.some((i) => (i.endsWith("/") ? file.startsWith(i) : file === i)));

  async init(): Promise<void> {
    await fs.promises.mkdir(this.gitdir, { recursive: true });
    if (!fs.existsSync(path.join(this.gitdir, "HEAD"))) {
      await git.init({ ...this.repo(), defaultBranch: "main" });
    }
    await this.refreshHeadTime();
  }

  async last(): Promise<string | null> {
    try {
      return await git.resolveRef({ fs, gitdir: this.gitdir, ref: "HEAD" });
    } catch {
      return null;
    }
  }

  /**
   * statusMatrix trusts its stat cache (size + mtime), so a same-size rewrite within the same
   * timestamp tick looks unchanged. Compare the actual bytes against HEAD to be sure.
   */
  private async differsFromHead(file: string): Promise<boolean> {
    const head = await this.last();
    if (head === null) return true;
    const absolute = path.join(this.folder, file);
    // A file gone since statusMatrix (another turn's temp file) differs: it is deleted now.
    const stats = await fs.promises.lstat(absolute).catch(goneAsNull);
    if (stats === null) return true;
    // Only files modified around the HEAD commit time can be "racily clean".
    if (Math.floor(stats.mtimeMs / 1000) < this.headTime - 1) return false;
    const { blob } = await git.readBlob({ ...this.repo(), oid: head, filepath: file });
    // A link is stored as its target path: compare that, never what it points to.
    const current = await (stats.isSymbolicLink()
      ? fs.promises.readlink(absolute, { encoding: "buffer" })
      : fs.promises.readFile(absolute)
    ).catch(goneAsNull);
    return current === null || !Buffer.from(blob).equals(current);
  }

  /**
   * Stages `file` as it is in the folder; false when it is gone (or a folder sits in its place: `git.add` would stage
   * what is under it). `git.add` reads through isomorphic-git's FileSystem, which reports any read error as not found:
   * only a file truly gone afterwards counts as gone; anything else is thrown.
   */
  private async addUnlessGone(file: string): Promise<boolean> {
    const absolute = path.join(this.folder, file);
    const gone = async () => {
      const stats = await fs.promises.lstat(absolute).catch(goneAsNull);
      return stats === null || stats.isDirectory();
    };
    if (await gone()) return false;
    try {
      await git.add({ ...this.repo(), filepath: file });
      return true;
    } catch (err) {
      if (await gone()) return false;
      throw err;
    }
  }

  /** Commits the current state; `trailer` names the task it belongs to. Returns the new sha, or null when nothing changed. */
  save(message: string, trailer?: CommitTrailer): Promise<string | null> {
    return this.serialize(() => this.saveNow(withTrailer(message, trailer)));
  }

  private async saveNow(message: string, only?: ReadonlySet<string>): Promise<string | null> {
    const parent = await this.last();
    const filter = only ? (file: string) => only.has(file) && this.tracked(file) : this.tracked;
    const matrix = await this.statusMatrix({ filter });
    const paths: string[] = [];
    for (const [file, head, workdir, stage] of matrix) {
      if (head === 1 && workdir === 1 && stage === 1 && !(await this.differsFromHead(file))) continue;
      // A file gone since statusMatrix (another turn's temp file), or a folder in its place, is deleted now.
      if (workdir === 0 || !(await this.addUnlessGone(file))) {
        await git.remove({ ...this.repo(), filepath: file });
        if (head === 0) continue;
      }
      paths.push(file);
    }
    if (paths.length === 0 && parent !== null) return null;
    const sha = await git.commit({ ...this.repo(), message, author: AUTHOR });
    await this.refreshHeadTime();
    await this.committed(parent, sha, message, paths);
    return sha;
  }

  /**
   * After a commit: the index this History holds (in memory; the file is written later and never fails the commit),
   * then the listeners. An index behind HEAD is left alone: the next read catches it up.
   */
  private async committed(parent: string | null, sha: string, message: string, staged: string[]): Promise<void> {
    const named = namedPath(parseCommitMessage(message).subject);
    const paths = named !== null && !staged.includes(named) ? [...staged, named] : staged;
    // A read started before this commit may still run at the old head: later reads must not join it.
    this.generation++;
    if (parent === null) this.known = emptyIndex(null);
    if (this.known !== null && this.known.head === parent) {
      // In place: a read that already holds it only ever copies a list out, so it sees this commit or not.
      addCommit(this.known, sha, paths);
      this.indexChanged();
    }
    const failed = (err: unknown) => console.error("A commit listener failed", err);
    for (const l of [...this.commitListeners]) {
      try {
        // Each listener its own copy; an async listener's rejection is caught too.
        const r: unknown = l({ sha, paths: [...paths] });
        if (r instanceof Promise) r.catch(failed);
      } catch (err) {
        failed(err);
      }
    }
  }

  /** The commits that touched `file`, oldest first (file-timeline spec §3.3). */
  async fileCommits(file: string): Promise<string[]> {
    const data = await this.currentIndex();
    // A copy: the index's own lists grow with later commits.
    return Object.hasOwn(data.paths, file) ? [...data.paths[file]] : [];
  }

  /** The index changed: write it once things go quiet. */
  private indexChanged(): void {
    this.indexDirty = true;
    pendingIndexes.add(this);
    if (this.indexTimer) return;
    this.indexTimer = setTimeout(() => void this.flush(), INDEX_WRITE_DELAY_MS);
    // A pending write never keeps a process (the CLI) alive; a lost one costs a catch-up on the next read.
    this.indexTimer.unref?.();
  }

  /** Writes the index this History holds, when it changed since the last write. Never throws. */
  flush(): Promise<void> {
    if (this.indexTimer) clearTimeout(this.indexTimer);
    this.indexTimer = null;
    pendingIndexes.delete(this);
    this.indexWrites = this.indexWrites.then(async () => {
      if (!this.indexDirty || this.known === null) return;
      this.indexDirty = false;
      // `save` serialises it before its first await: later commits wait for the next write.
      await this.saveIndex(this.known);
    });
    return this.indexWrites;
  }

  private currentIndex(): Promise<FileIndexData> {
    const generation = this.generation;
    if (this.updating?.generation !== generation) {
      const run: Promise<FileIndexData> = this.bringIndexUpToDate().then(({ data, built }) => {
        // An update a commit overtook leaves `known` to the newer one.
        if (this.generation === generation) {
          this.known = data;
          if (built) this.indexChanged();
        }
        return data;
      });
      const entry = { generation, run };
      this.updating = entry;
      void run.finally(() => {
        if (this.updating === entry) this.updating = null;
      }).catch(() => undefined);
    }
    return this.updating!.run;
  }

  /**
   * The index at HEAD: this History's own when it is at HEAD; else the file's when it is; else whichever of the two is
   * found walking back from HEAD, caught up on the commits after it (another History's); else rebuilt from that same
   * walk, down to the first commit. Reads git objects only (immutable), so it runs outside the write queue; a commit
   * meanwhile starts a new generation of reads. Never changes `known` (a commit may meanwhile). `built`: caught up or
   * rebuilt here, so the file is behind it.
   */
  private async bringIndexUpToDate(): Promise<{ data: FileIndexData; built: boolean }> {
    const head = await this.last();
    if (head === null) return { data: emptyIndex(null), built: false };
    const mine = this.known;
    if (mine?.head === head) return { data: mine, built: false };
    const file = await this.index.load();
    if (file?.head === head) return { data: file, built: false };
    const bases = [mine, file].filter((d): d is FileIndexData => d !== null && d.head !== null);
    const cache = {};
    // First parents back from HEAD to a base's head; to the first commit when there is none (a rebuild).
    const newer: string[] = [];
    let base: FileIndexData | undefined;
    for (let at: string | null = head; at !== null; at = await this.parentOf(at, cache)) {
      base = bases.find((d) => d.head === at);
      if (base) break;
      newer.push(at);
    }
    const next = base ? structuredClone(base) : emptyIndex(null);
    for (const sha of newer.reverse()) addCommit(next, sha, await this.pathsOf(sha, cache));
    return { data: next, built: true };
  }

  private async saveIndex(data: FileIndexData): Promise<void> {
    try {
      await this.index.save(data);
    } catch (err) {
      // The git data is gone (moved, pruned): nothing to keep the index for.
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("Could not save the file index", err);
    }
  }

  /**
   * Every path commit `sha` changed against its parent, plus the path its subject names. Not filtered by this History's
   * rules: the index is shared by every History on the same git data, whatever each one keeps.
   */
  private async pathsOf(sha: string, cache: object): Promise<string[]> {
    const { commit } = await git.readCommit({ fs, gitdir: this.gitdir, oid: sha, cache });
    const paths = (await this.diff(commit.parent[0] ?? null, sha, cache, true)).map((c) => c.path);
    const named = namedPath(parseCommitMessage(commit.message).subject);
    if (named !== null && !paths.includes(named)) paths.push(named);
    return paths;
  }

  /** Makes the folder look exactly like `sha` (tracked files only) and records that as a new commit, tagged with `trailer`. */
  restore(sha: string, message: string, trailer?: HistoryTrailer): Promise<string | null> {
    return this.restoreReport(sha, message, trailer).then((r) => r.sha);
  }

  /** `restore`, plus the paths it skipped because it couldn't write them safely. */
  restoreReport(sha: string, message: string, trailer?: HistoryTrailer): Promise<RestoreResult> {
    return this.serialize(() => this.restoreNow(sha, withTrailer(message, trailer)));
  }

  /**
   * Restores never write through a symlink: a link in the folder is removed (never its target) and
   * a link entry of the restore point is recreated as a link. An entry it can't write safely (its
   * parent folder leads outside the folder, a folder sits where it goes, the link can't be made) is
   * logged and skipped; the rest of the restore goes on.
   */
  private async restoreNow(sha: string, message: string): Promise<RestoreResult> {
    const target = await this.entriesAt(sha);
    const current = await this.statusMatrix({ filter: this.tracked });
    const root = await fs.promises.realpath(this.folder);
    const inside = new Map<string, Promise<boolean>>();
    const staysInside = (dir: string): Promise<boolean> => {
      let known = inside.get(dir);
      if (!known) inside.set(dir, (known = resolvesInside(root, dir)));
      return known;
    };
    const skipped: string[] = [];
    const skip = (file: string, why: unknown) => {
      console.error(`Restore skipped ${file}`, why);
      skipped.push(file);
    };
    for (const [file] of current) {
      if (target.has(file)) continue;
      const absolute = path.join(this.folder, file);
      if (!(await staysInside(path.dirname(absolute)))) {
        skip(file, "its folder leads outside the folder");
        continue;
      }
      try {
        // rm never follows a link: it removes the link itself.
        await fs.promises.rm(absolute, { force: true });
      } catch (err) {
        skip(file, err);
        continue;
      }
      await this.pruneEmptyParents(path.dirname(file));
    }
    // Removing and pruning changed folders: check them afresh.
    inside.clear();
    for (const [file, entry] of target) await this.writeEntry(root, file, entry, staysInside, (dir) => inside.delete(dir), skip);
    return { sha: await this.saveNow(message), skipped };
  }

  /**
   * Writes one entry of a restore point (never through a link): a link entry as a link, a file with O_NOFOLLOW; its
   * parent's real path checked before and again right after `mkdir`. False when it was skipped.
   */
  private async writeEntry(
    root: string,
    file: string,
    { mode, oid }: { mode: number; oid: string },
    staysInside: (dir: string) => Promise<boolean>,
    forget: (dir: string) => void,
    skip: (file: string, why: unknown) => void,
  ): Promise<boolean> {
    const absolute = path.join(this.folder, file);
    const parent = path.dirname(absolute);
    if (!(await staysInside(parent))) {
      skip(file, "its folder leads outside the folder");
      return false;
    }
    try {
      const { blob } = await git.readBlob({ ...this.repo(), oid });
      const wanted = Buffer.from(blob);
      const existing = await fs.promises.lstat(absolute).catch(() => null);
      if (existing?.isDirectory()) {
        skip(file, "a folder is in its place");
        return false;
      }
      if (mode === LINK_MODE) {
        if (existing?.isSymbolicLink() && wanted.equals(await fs.promises.readlink(absolute, { encoding: "buffer" }))) return true;
      } else if (existing?.isFile() && wanted.equals(await fs.promises.readFile(absolute))) return true;
      // unlink removes a link itself, never its target.
      if (existing) await fs.promises.unlink(absolute);
      await fs.promises.mkdir(parent, { recursive: true });
      // mkdir follows links: check again, as close to the write as possible.
      if (!(await resolvesInside(root, parent))) {
        forget(parent);
        skip(file, "its folder leads outside the folder");
        return false;
      }
      if (mode === LINK_MODE) await fs.promises.symlink(wanted.toString(), absolute);
      else await writeNoFollow(absolute, wanted, mode & 0o111 ? 0o777 : 0o666);
      return true;
    } catch (err) {
      skip(file, err);
      return false;
    }
  }

  /**
   * Commits only `paths` (tracked ones) as they are in the folder now; every other path keeps HEAD's content (parallel
   * spec §5.2 step 4: a turn's partial commit). Null when none of them changed.
   */
  commitPaths(paths: readonly string[], message: string, trailer?: CommitTrailer): Promise<string | null> {
    return this.serialize(() => this.saveNow(withTrailer(message, trailer), new Set(paths)));
  }

  /**
   * Brings only `paths` back to how they were at `sha` (a path absent there is removed) and commits just them (spec
   * §5.3: a crashed turn's own paths, a task's undo). The same link checks as `restore`: never through a link, never
   * outside the folder. Only exact tracked names count (a path absent at `sha` is removed only when the folder has it
   * by that very name); others are ignored. The paths it couldn't write safely are skipped, reported and not committed.
   */
  restorePaths(paths: readonly string[], sha: string, message: string, trailer?: HistoryTrailer): Promise<RestoreResult> {
    return this.serialize(async () => {
      const wanted = new Set(paths.filter((p) => isCanonicalPath(p) && this.tracked(p)));
      const target = await this.entriesAt(sha);
      // The folder's own names: `A.md` never stands for `a.md` on a case-insensitive disk.
      const present = new Set(
        (await this.statusMatrix({ filter: (f) => wanted.has(f) && this.tracked(f) })).map(([f]) => f),
      );
      const root = await fs.promises.realpath(this.folder);
      const skipped: string[] = [];
      const skip = (file: string, why: unknown) => {
        console.error(`Restore skipped ${file}`, why);
        skipped.push(file);
      };
      for (const file of wanted) {
        const entry = target.get(file);
        if (entry) {
          if (!(await this.writeEntry(root, file, entry, (dir) => resolvesInside(root, dir), () => undefined, skip))) wanted.delete(file);
          continue;
        }
        const absolute = path.join(this.folder, file);
        if (!(await resolvesInside(root, path.dirname(absolute)))) {
          skip(file, "its folder leads outside the folder");
          wanted.delete(file);
          continue;
        }
        if (!present.has(file)) {
          wanted.delete(file);
          continue;
        }
        try {
          // rm never follows a link: it removes the link itself.
          await fs.promises.rm(absolute, { force: true });
        } catch (err) {
          skip(file, err);
          wanted.delete(file);
          continue;
        }
        await this.pruneEmptyParents(path.dirname(file));
      }
      return { sha: await this.saveNow(withTrailer(message, trailer), wanted), skipped };
    });
  }

  /** The folder's dirty tracked paths now (parallel spec Decision 2: a turn that starts while another runs). */
  dirtyState(): Promise<DirtyState> {
    return this.serialize(() => this.dirtyNow());
  }

  /**
   * The tracked paths whose content moved since `start` (null: every dirty path), sorted. A path committed by another
   * turn meanwhile is clean against HEAD and drops out, unless it changed again (spec §5.2 step 1).
   */
  changedSince(start: DirtyState | null): Promise<string[]> {
    return this.serialize(async () => {
      const now = await this.dirtyNow();
      return [...now]
        .filter(([file, oid]) => !start || !start.has(file) || start.get(file) !== oid)
        .map(([file]) => file)
        .sort();
    });
  }

  /** The dirty tracked paths against HEAD, by the same test `saveNow` stages with. */
  private async dirtyNow(): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    const matrix = await this.statusMatrix({ filter: this.tracked });
    for (const [file, head, workdir, stage] of matrix) {
      if (head === 1 && workdir === 1 && stage === 1 && !(await this.differsFromHead(file))) continue;
      if (head === 0 && workdir === 0) continue;
      out.set(file, workdir === 0 ? null : await this.workOid(file));
    }
    return out;
  }

  /**
   * The blob id of a file as it is in the folder (a link: of its target path, as git stores it); null when it vanished
   * since statusMatrix (another turn's temp file): it counts as deleted.
   *
   * A second read of each dirty file: statusMatrix hashes them too but returns only indices, and a walk of our own
   * would read through isomorphic-git's FileSystem, which turns every read error into empty content (a vanished file
   * would hash as empty, EACCES would pass silently). So the bytes are streamed into the hash: never the whole file in
   * memory, and a file over readFile's 2 GB limit still hashes.
   */
  private async workOid(file: string): Promise<string | null> {
    const absolute = path.join(this.folder, file);
    const stats = await fs.promises.lstat(absolute).catch(goneAsNull);
    if (stats === null) return null;
    const linkOid = async () => {
      const object = await fs.promises.readlink(absolute, { encoding: "buffer" }).catch(goneAsNull);
      return object === null ? null : (await git.hashBlob({ object })).oid;
    };
    if (stats.isSymbolicLink()) return linkOid();
    // O_NOFOLLOW: a link swapped in since the lstat is never followed; it hashes as a link.
    const handle = await fs.promises
      .open(absolute, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      .catch((err: unknown) => ((err as { code?: unknown } | null)?.code === "ELOOP" ? ("link" as const) : goneAsNull(err)));
    if (handle === "link") return linkOid();
    if (handle === null) return null;
    try {
      // git's blob id: sha1 of `blob <size>\0` and the bytes. The size is the open file's; at most that many are read.
      const { size } = await handle.stat();
      const hash = createHash("sha1").update(`blob ${size}\0`);
      const chunk = Buffer.alloc(Math.min(Math.max(size, 1), 1 << 20));
      let read = 0;
      while (read < size) {
        const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, size - read), read);
        if (bytesRead === 0) break;
        hash.update(chunk.subarray(0, bytesRead));
        read += bytesRead;
      }
      return hash.digest("hex");
    } catch (err) {
      return goneAsNull(err);
    } finally {
      await handle.close();
    }
  }

  /**
   * Brings `file` back to how it was at `sha`, and nothing else (file-timeline spec §5): the commit stages only that
   * path, so the person's other edits wait for the next commit. Untagged, like every restore.
   */
  restoreFile(file: string, sha: string, message: string): Promise<RestoreResult> {
    return this.serialize(async () => {
      if (!this.tracked(file)) throw new Error("That file is not tracked");
      const entry = await this.entryAt(sha, file);
      if (!entry) throw new Error("That file is not in that version");
      const root = await fs.promises.realpath(this.folder);
      const skipped: string[] = [];
      const written = await this.writeEntry(
        root,
        file,
        entry,
        (dir) => resolvesInside(root, dir),
        () => undefined,
        (f, why) => {
          console.error(`Restore skipped ${f}`, why);
          skipped.push(f);
        },
      );
      if (!written) return { sha: null, skipped };
      return { sha: await this.saveNow(withTrailer(message), new Set([file])), skipped };
    });
  }

  /** The tracked files of `sha` with their mode and blob id. */
  private async entriesAt(sha: string): Promise<Map<string, { mode: number; oid: string }>> {
    const out = new Map<string, { mode: number; oid: string }>();
    await git.walk({
      fs,
      gitdir: this.gitdir,
      trees: [git.TREE({ ref: sha })],
      map: async (filepath, [entry]) => {
        if (filepath === "." || !entry) return undefined;
        if ((await entry.type()) !== "blob") return undefined;
        if (this.tracked(filepath)) out.set(filepath, { mode: await entry.mode(), oid: await entry.oid() });
        return undefined;
      },
    });
    return out;
  }

  /** Removes `rel` and its ancestors while they are empty. Never removes the folder root. */
  private async pruneEmptyParents(rel: string): Promise<void> {
    let dir = rel;
    while (dir !== "." && dir !== "" && dir !== path.sep) {
      try {
        await fs.promises.rmdir(path.join(this.folder, dir));
      } catch {
        return;
      }
      dir = path.dirname(dir);
    }
  }

  list(depth = 50): Promise<HistoryEntry[]> {
    return this.listWith(depth, {});
  }

  private async listWith(depth: number, cache: object): Promise<HistoryEntry[]> {
    if ((await this.last()) === null) return [];
    const log = await git.log({ ...this.repo(), depth, cache });
    return log.map((e) => {
      const { subject, task, action, scope, phase, plugin, mod, job, shared, tool } = parseCommitMessage(e.commit.message);
      return {
        sha: e.oid,
        message: subject,
        date: new Date(e.commit.author.timestamp * 1000),
        task,
        action,
        ...(scope ? { scope } : {}),
        ...(phase ? { phase } : {}),
        ...(plugin ? { plugin } : {}),
        ...(mod ? { mod } : {}),
        ...(job ? { job } : {}),
        ...(shared ? { shared } : {}),
        ...(tool ? { tool } : {}),
      };
    });
  }

  /**
   * The commits after `sha` (exclusive; null: every commit) within the last `depth`, newest first, each with its task
   * and the paths it changed (parallel spec §5.3 conflicts).
   */
  commitsSince(sha: string | null, depth = 200): Promise<CommitSince[]> {
    return this.serialize(async () => {
      const cache = {};
      const out: CommitSince[] = [];
      for (const e of await this.listWith(depth, cache)) {
        if (e.sha === sha) break;
        const changes = await this.diff(await this.parentOf(e.sha, cache), e.sha, cache);
        out.push({ sha: e.sha, task: e.task, paths: changes.map((c) => c.path) });
      }
      return out;
    });
  }

  /**
   * The commits of the last `depth`, grouped by task id, newest task first; the "Outside a task" group always last.
   * A task's commits need not be contiguous: its changes run from its `start` to its last commit, so they
   * include whatever happened in between (untagged commits too). A task cut by `depth` is followed back
   * past it to find its true first commit. With `ownCommits`, a task's changes come from its own commits only, so
   * another task's commits in between don't show up under it (parallel spec §5.3).
   */
  async tasks(depth = 200, opts: { ownCommits?: boolean } = {}): Promise<HistoryTask[]> {
    const cache = {};
    const groups = new Map<string | null, HistoryEntry[]>();
    for (const e of await this.listWith(depth, cache)) {
      const list = groups.get(e.task);
      if (list) list.push(e);
      else groups.set(e.task, [e]);
    }
    // A Map keeps the order of first insertion: each group's newest commit, newest first.
    const out: HistoryTask[] = [];
    for (const [taskId, entries] of groups) {
      const oldest = entries[entries.length - 1].sha;
      const start = taskId === null ? await this.parentOf(oldest, cache) : await this.taskStart(taskId, oldest, cache);
      const end = entries[0];
      const scopeId = entries.find((e) => e.scope !== undefined)?.scope;
      out.push({
        taskId,
        actionId: entries.find((e) => e.action !== null)?.action ?? null,
        ...(scopeId ? { scopeId } : {}),
        start,
        end: end.sha,
        date: end.date,
        changes:
          taskId === null
            ? await this.unionOfChanges(entries, cache)
            : opts.ownCommits
              ? await this.ownChanges(entries, start, cache)
              : await this.diff(start, end.sha, cache),
        entries,
      });
    }
    return [...out.filter((g) => g.taskId !== null), ...out.filter((g) => g.taskId === null)];
  }

  /** The tracked files commit `sha` changed against its parent. */
  async commitChanges(sha: string): Promise<FileChange[]> {
    const cache = {};
    return this.diff(await this.parentOf(sha, cache), sha, cache);
  }

  /** The files the history tracks in the folder now (relative, forward slashes). */
  trackedFiles(): Promise<string[]> {
    return this.serialize(async () => {
      const matrix = await this.statusMatrix({ filter: this.tracked });
      return matrix.filter(([, , workdir]) => workdir !== 0).map(([file]) => file);
    });
  }

  /** A file's content at commit `sha` (relative path, forward slashes); null when the commit or the file isn't there. */
  async readFileAt(sha: string | null, file: string): Promise<string | null> {
    if (sha === null) return null;
    try {
      const { blob } = await git.readBlob({ fs, gitdir: this.gitdir, oid: sha, filepath: file });
      return Buffer.from(blob).toString("utf8");
    } catch (err) {
      if ((err as { code?: string }).code === "NotFoundError") return null;
      throw err;
    }
  }

  /**
   * The text of blob `oid` (an approved version, review spec §5.4); null when the history doesn't have it, or when it
   * is over `max` bytes.
   */
  async readBlob(oid: string, max = Number.POSITIVE_INFINITY): Promise<string | null> {
    if (!/^[0-9a-f]{40}$/.test(oid)) return null;
    try {
      const { blob } = await git.readBlob({ fs, gitdir: this.gitdir, oid });
      if (blob.length > max) return null;
      return Buffer.from(blob).toString("utf8");
    } catch (err) {
      // Not there, or a commit or tree id rather than a blob's.
      const code = (err as { code?: string }).code;
      if (code === "NotFoundError" || code === "ObjectTypeError") return null;
      throw err;
    }
  }

  /** `file`'s mode and blob id at commit or tree `sha`, without reading the blob; null when it is not there. */
  private async entryAt(sha: string, file: string, cache: object = {}): Promise<{ mode: number; oid: string } | null> {
    const cut = file.lastIndexOf("/");
    const dir = cut < 0 ? undefined : file.slice(0, cut);
    const name = file.slice(cut + 1);
    try {
      const { tree } = await git.readTree({ fs, gitdir: this.gitdir, oid: sha, ...(dir ? { filepath: dir } : {}), cache });
      const e = tree.find((t) => t.path === name && t.type === "blob");
      return e ? { mode: parseInt(e.mode, 8), oid: e.oid } : null;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "NotFoundError" || code === "ObjectTypeError") return null;
      throw err;
    }
  }

  /**
   * `file`'s first `max` bytes at commit `sha`, its whole size and its blob id; null when the commit or the file isn't
   * there. Only the kept bytes outlive the call: a bigger blob is copied down to `max`, so a timeline's diff never holds
   * a whole historical file (isomorphic-git still inflates it once).
   */
  async readBytesAt(sha: string, file: string, max = Number.POSITIVE_INFINITY): Promise<{ bytes: Buffer; size: number; oid: string } | null> {
    const entry = await this.entryAt(sha, file);
    if (!entry) return null;
    try {
      const { blob } = await git.readBlob({ fs, gitdir: this.gitdir, oid: entry.oid });
      // A view when it all stays; a copy of the prefix otherwise, so the whole blob can go.
      const bytes = blob.length <= max ? Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength) : Buffer.from(blob.subarray(0, max));
      return { bytes, size: blob.length, oid: entry.oid };
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "NotFoundError" || code === "ObjectTypeError") return null;
      throw err;
    }
  }

  /**
   * `file`'s timeline, newest first (file-timeline spec §3), from at most its `max` newest commits. Approvals are
   * numbered within that window, so once an older approval falls out of it the later ones renumber.
   */
  async fileTimeline(file: string, actionLabel: (id: string | null) => string, max = MAX_TIMELINE_COMMITS): Promise<TimelineEntry[]> {
    const ids = (await this.fileCommits(file)).slice(-max);
    const cache = {};
    const commits: TimelineCommit[] = [];
    for (const id of ids) {
      const { commit } = await git.readCommit({ fs, gitdir: this.gitdir, oid: id, cache });
      const { subject, task, action, tool } = parseCommitMessage(commit.message);
      commits.push({
        id,
        parent: commit.parent[0] ?? null,
        subject,
        task,
        action,
        at: new Date(commit.author.timestamp * 1000).toISOString(),
        // The tree it already read: no second read of the commit.
        blob: (await this.entryAt(commit.tree, file, cache))?.oid ?? null,
        ...(tool ? { tool } : {}),
      });
    }
    return groupTimeline(commits, file, actionLabel);
  }

  /** What changed between two commits (tracked files only); `from` null: everything in `to` counts as added. */
  changes(from: string | null, to: string): Promise<FileChange[]> {
    return this.diff(from, to);
  }

  private async parentOf(sha: string, cache: object = {}): Promise<string | null> {
    const { commit } = await git.readCommit({ fs, gitdir: this.gitdir, oid: sha, cache });
    return commit.parent[0] ?? null;
  }

  /**
   * Follows `taskId` back from `oldest` (its oldest listed commit) while the parent carries the same task,
   * then returns that first commit when it is a "Before message" snapshot, else its parent.
   */
  private async taskStart(taskId: string, oldest: string, cache: object): Promise<string | null> {
    let first = oldest;
    let { commit } = await git.readCommit({ fs, gitdir: this.gitdir, oid: first, cache });
    for (let step = 0; step < MAX_WALK_BACK && commit.parent[0]; step++) {
      const parent = await git.readCommit({ fs, gitdir: this.gitdir, oid: commit.parent[0], cache });
      if (parseCommitMessage(parent.commit.message).task !== taskId) break;
      first = parent.oid;
      commit = parent.commit;
    }
    if (parseCommitMessage(commit.message).subject === BEFORE_MESSAGE) return first;
    return commit.parent[0] ?? null;
  }

  /** A folder the history never tracks anything in: ignored, and no `keep` entry can name a file inside it. */
  private skipsFolder(dir: string): boolean {
    const prefix = `${dir}/`;
    const keepsInside = (k: HistoryKeep): boolean => {
      if (typeof k === "string") return k.startsWith(prefix) || prefix.startsWith(k);
      if (k.prefix.startsWith(prefix)) return true;
      if (!prefix.startsWith(k.prefix)) return false;
      // Folders deeper than `depth` below the prefix hold nothing the pattern names (the fragments folder).
      return prefix.slice(k.prefix.length).split("/").filter(Boolean).length <= k.depth;
    };
    return this.ignore.some((i) => i.endsWith("/") && prefix.startsWith(i)) && !this.keep.some(keepsInside);
  }

  /** Tracked files (`all`: every file) that differ between two commits; with no `from`, every file of `to` is added. */
  private async diff(from: string | null, to: string, cache: object = {}, all = false): Promise<FileChange[]> {
    const changes: FileChange[] = [];
    const tracked = all ? () => true : this.tracked;
    const trees = from === null ? [git.TREE({ ref: to })] : [git.TREE({ ref: from }), git.TREE({ ref: to })];
    await git.walk({
      fs,
      gitdir: this.gitdir,
      trees,
      cache,
      // Returning undefined walks into a folder; null skips it.
      map: async (filepath, entries) => {
        if (filepath === ".") return undefined;
        const [a, b] = from === null ? [null, entries[0]] : entries;
        const [ta, tb] = await Promise.all([a?.type(), b?.type()]);
        const [oa, ob] = await Promise.all([a?.oid(), b?.oid()]);
        if (ta === "tree" || tb === "tree") {
          if (oa === ob || (!all && this.skipsFolder(filepath))) return null;
          // A file replaced by a folder (or the reverse): the file side is deleted or added.
          if (ta === "blob" && tracked(filepath)) changes.push({ path: filepath, kind: "deleted" });
          if (tb === "blob" && tracked(filepath)) changes.push({ path: filepath, kind: "added" });
          return undefined;
        }
        if (!tracked(filepath) || oa === ob) return undefined;
        changes.push({ path: filepath, kind: !a ? "added" : !b ? "deleted" : "modified" });
        return undefined;
      },
    });
    return changes.sort(byPath);
  }

  /** Each commit's own changes, merged: the newest kind of each file wins. */
  private async unionOfChanges(entries: HistoryEntry[], cache: object): Promise<FileChange[]> {
    const seen = new Map<string, FileChange>();
    for (const e of entries) {
      for (const c of await this.diff(await this.parentOf(e.sha, cache), e.sha, cache)) if (!seen.has(c.path)) seen.set(c.path, c);
    }
    return [...seen.values()].sort(byPath);
  }

  /**
   * A task's changes from its own commits (newest first), the commit at `start` (its opening "Before message") left
   * out. Each file's kinds fold oldest first, so with no other task in between this equals the `start` → end diff,
   * except edits later reverted (a file changed then restored still shows as modified): added then modified is added,
   * added then deleted is nothing, deleted then added is modified.
   */
  private async ownChanges(entries: HistoryEntry[], start: string | null, cache: object): Promise<FileChange[]> {
    const kinds = new Map<string, FileChange["kind"] | null>();
    for (const e of [...entries].reverse()) {
      if (e.sha === start) continue;
      for (const c of await this.diff(await this.parentOf(e.sha, cache), e.sha, cache)) {
        const prev = kinds.get(c.path);
        kinds.set(c.path, prev === undefined ? c.kind : foldKind(prev, c.kind));
      }
    }
    const out: FileChange[] = [];
    for (const [p, kind] of kinds) if (kind !== null) out.push({ path: p, kind });
    return out.sort(byPath);
  }
}

/** One file's net change after `prev` then `next` (null: no net change, the file was added then deleted). */
function foldKind(prev: FileChange["kind"] | null, next: FileChange["kind"]): FileChange["kind"] | null {
  if (prev === null) return next === "deleted" ? null : "added";
  if (prev === "added") return next === "deleted" ? null : "added";
  if (prev === "deleted") return next === "deleted" ? "deleted" : "modified";
  return next === "deleted" ? "deleted" : "modified";
}
