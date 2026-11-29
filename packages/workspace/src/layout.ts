import path from "node:path";
import { COLLECTION_NAME, PLUGIN_ID } from "@humanharness/harness-sdk";

// Every path under `<base>/.harness/` comes from here. `base` is the configured folder today; the profiles
// plan makes it the active profile's folder (scopes-and-data spec §7.1) by changing only what callers pass.

/** Where notes live, relative to the base (forward slashes, as the history and the index show it). */
export const NOTES_PREFIX = ".harness/notes/";

/** The implicit scope of a harness without scopes (spec D2), and the scope a migration moves old work into. */
export const MAIN_SCOPE = "main";
/** Where app-wide work goes (tasks outside any scope, app-wide collections). Never a scope id. */
export const APP_SCOPE = "_app";
/** A scope id: a slug of its title. */
export const SCOPE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A mod's id, as a commit's `Mod:` trailer and tasks.json keep it: mod.json's shape (mod-sdk's own, kept equal by a test). */
export const MOD_ID = /^[a-z][a-z0-9-]{0,39}$/;

export const isScopeId = (v: unknown): v is string => typeof v === "string" && SCOPE_ID.test(v);
/** A scope id or `_app`: the name of a scope's folder or file. */
export const isScopeDir = (v: unknown): v is string => v === APP_SCOPE || isScopeId(v);

/** `scope` when it is a scope id or `_app`; throws otherwise (it names a folder). */
export function scopeDir(scope: string): string {
  if (!isScopeDir(scope)) throw new Error(`Invalid scope: "${scope}"`);
  return scope;
}

/** The notes folder of `scope`, relative to the base: flat without scopes (D2), `notes/<scope>/` with them. */
export function notesPrefix(scoped: boolean, scope: string = MAIN_SCOPE): string {
  return scoped ? `${NOTES_PREFIX}${scopeDir(scope)}/` : NOTES_PREFIX;
}

export const harnessDir = (base: string): string => path.join(base, ".harness");
export const tasksFile = (base: string): string => path.join(base, ".harness", "tasks.json");
export const usageFile = (base: string): string => path.join(base, ".harness", "usage.jsonl");
/** The log of background job runs (parallel spec §8). Never tracked; created by a harness with jobs only (D0). */
export const jobsFile = (base: string): string => path.join(base, ".harness", "jobs.jsonl");
/** The state of the harness's setup steps (setup-steps spec §4). */
export const setupFile = (base: string): string => path.join(base, ".harness", "setup.json");
/**
 * The profile registry (profiles spec §4). It sits under the **app's** folder (the root), never under a base: in a
 * harness with profiles every base is a profile's folder inside the root.
 */
export const profilesFile = (root: string): string => path.join(root, ".harness", "profiles.json");
export const scopesFile = (base: string): string => path.join(base, ".harness", "scopes.json");
export const chatsDir = (base: string): string => path.join(base, ".harness", "chats");
/** One chat per scope; `main.jsonl` for `main`, which is also the chat of a harness without scopes. */
export const chatFile = (base: string, scope: string = MAIN_SCOPE): string => path.join(chatsDir(base), `${scopeDir(scope)}.jsonl`);
/**
 * A task id that may name a chat file: a UUID or a test's `t1`, at most 200 characters, lowercase (`T1` and `t1` are
 * one file on macOS), never a dot, a separator, a leading `_` or `-`. The same shape as the shell's lane ids
 * (`isLaneId`), which are task ids.
 */
const TASK_ID = /^[a-z0-9][a-z0-9_-]{0,199}$/;
export const isTaskId = (v: unknown): v is string => typeof v === "string" && TASK_ID.test(v);
/** The folder of archived chats, `chats/archive/`: never a scope's folder of task chats. */
const ARCHIVE_DIR = "archive";
/** A task's chat in a harness with parallel tasks (parallel spec §6): `chats/<scope>/<task id>.jsonl`. */
export function taskChatFile(base: string, scope: string, task: string): string {
  if (!isTaskId(task)) throw new Error(`Invalid task id: "${String(task).slice(0, 40)}"`);
  if (scope === ARCHIVE_DIR) throw new Error(`Invalid scope for task chats: "${scope}" holds the archived chats`);
  return path.join(chatsDir(base), scopeDir(scope), `${task}.jsonl`);
}

/** Where harness data lives, relative to the base: `<scope>/<collection>.json`. Tracked by the history (spec D4). */
export const DATA_PREFIX = ".harness/data/";
/** Review records (review spec §3): `.harness/reviews/<document path>.json`, tracked by the history. */
export const REVIEWS_PREFIX = ".harness/reviews/";
/** Pins and exclusions per scope (context-panel spec §4.2): `.harness/context/<scope>.json`, tracked by the history. */
export const CONTEXT_PREFIX = ".harness/context/";
export const contextFile = (base: string, scope: string): string => path.join(base, ".harness", "context", `${scopeDir(scope)}.json`);
/** When each record last changed (for "most recently changed", spec §4.4). Never tracked. */
export const DATA_META_PREFIX = ".harness/data-meta/";

/** `name` when it is a collection name; throws otherwise (it names a file). */
export function collectionName(name: string): string {
  if (!COLLECTION_NAME.test(name)) throw new Error(`Invalid collection: "${name}"`);
  return name;
}

/** The folder of one scope's collections. */
export const dataDir = (base: string, scope: string): string => path.join(base, ...`${DATA_PREFIX}${scopeDir(scope)}`.split("/"));

/** A collection file's path relative to the base (forward slashes, as the history shows it). */
export const dataPath = (scope: string, collection: string): string => `${DATA_PREFIX}${scopeDir(scope)}/${collectionName(collection)}.json`;
export const dataFile = (base: string, scope: string, collection: string): string => path.join(base, ...dataPath(scope, collection).split("/"));
export const dataMetaFile = (base: string, scope: string, collection: string): string =>
  path.join(base, ...`${DATA_META_PREFIX}${scopeDir(scope)}/${collectionName(collection)}.json`.split("/"));

/** The scope and collection of a `.harness/data/<scope>/<collection>.json` path; null for anything else. */
export function parseDataPath(rel: string): { scope: string; collection: string } | null {
  const m = /^\.harness\/data\/([^/]+)\/([^/]+)\.json$/.exec(rel);
  return m && isScopeDir(m[1]) && COLLECTION_NAME.test(m[2]) ? { scope: m[1], collection: m[2] } : null;
}

/** A scope's engine config (hatches spec §5.1), relative to the base. Tracked only with `enginePresets` (D0). */
export const ENGINE_PREFIX = ".harness/engine/";

/** The engine config folder of `scope`: a scope id, never `_app`. Throws otherwise: it names a folder. */
export function engineConfigDir(base: string, scope: string): string {
  if (!isScopeId(scope)) throw new Error(`Invalid engine config scope: "${String(scope).slice(0, 40)}"`);
  return path.join(base, ".harness", "engine", scope);
}

/** The person's originals, visible and theirs (material spec §4): `material/<scope>/`. */
export const MATERIAL_DIR = "material";

/** A material scope: a scope id, never `_app` (app-wide work has no material). Throws otherwise: it names a folder. */
function materialScope(scope: string): string {
  if (!isScopeId(scope)) throw new Error(`Invalid material scope: "${scope}"`);
  return scope;
}

export const materialDir = (base: string, scope: string): string => path.join(base, MATERIAL_DIR, materialScope(scope));
/** Everything the program builds from the originals, plus the person's decisions (§4). */
export const materialStoreDir = (base: string, scope: string): string => path.join(base, ".harness", "material", materialScope(scope));
/** Which fragments each task opened (§11). Never tracked. */
export const materialReadsFile = (base: string): string => path.join(base, ".harness", "material-reads.jsonl");

/**
 * The hidden material files the history tracks (§4 "History"): the registry, the conflicts and the grounding mode hold
 * the person's decisions; fragments, the index and the sheet are rebuilt from the originals.
 */
export const MATERIAL_KEEP = {
  prefix: ".harness/material/",
  match: /^\.harness\/material\/[a-z0-9][a-z0-9-]{0,63}\/(sources\.json|conflicts\.md|grounding\.json)$/,
  depth: 1,
} as const;

/** `id` when it is a plugin id; throws otherwise (it names a folder). */
function pluginId(id: string): string {
  if (!PLUGIN_ID.test(id)) throw new Error(`Invalid plugin: "${id}"`);
  return id;
}

/** A plugin's on/off, approval, settings and error log (plugins spec §3.3). Never tracked. */
export const pluginStateDir = (base: string, id: string): string => path.join(base, ".harness", "plugins", pluginId(id));
/** A plugin's data: a rebuildable cache (plugins spec D10). Never tracked. */
export const pluginDataDir = (base: string, id: string): string => path.join(base, ".harness", "plugin-data", pluginId(id));
/** The Attention inbox (plugins spec §6). Never tracked. */
export const attentionFile = (base: string): string => path.join(base, ".harness", "attention.json");
