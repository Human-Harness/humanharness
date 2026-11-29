import { promises as fs } from "node:fs";
import path from "node:path";
import { type ModJson, modJsonSchema } from "@humanharness/mod-sdk";
import { BUILT_FILES, needsBuild } from "@humanharness/mod-sdk/build";
import type { ModOrigin, ModRule } from "./config";

export interface ResolvedMod {
  json: ModJson;
  dir: string;
  /** For the on/off rule: "harness" when the manifest declares it, whoever shipped it. */
  origin: ModRule;
  /** Who shipped the code. */
  shipped: ModOrigin;
  config: Record<string, unknown> | undefined;
  /** In the app's home folder (`app/mods/`): `main`/`ui` name source files the app bundles; turning on needs a review. */
  user?: true;
  /** A harness's own mod with an entry that needs a build: the folder with its built files (`dist/mods/<id>/`). */
  built?: string;
}

/**
 * The file the app loads for a mod's `main` or `ui`: the harness build's for an entry that needs one, else the file in
 * the mod's folder (a user-layer mod's is built at run time, `ModBuilds`). Undefined without that part.
 */
export function entryFile(mod: ResolvedMod, part: "main" | "ui"): { file: string; prebuilt: boolean } | undefined {
  const entry = mod.json[part];
  if (entry === undefined) return undefined;
  if (mod.built !== undefined && needsBuild(entry)) return { file: path.join(mod.built, BUILT_FILES[part]), prebuilt: true };
  return { file: path.join(mod.dir, entry), prebuilt: false };
}

export interface ResolveProblem {
  id: string;
  reason: string;
}

/** A folder's `mod.json`, checked; throws with what is wrong. */
export async function readModJson(dir: string): Promise<ModJson> {
  const raw = JSON.parse(await fs.readFile(path.join(dir, "mod.json"), "utf8")) as unknown;
  const r = modJsonSchema.safeParse(raw);
  if (!r.success) throw new Error(`mod.json: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  return r.data;
}

const why = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The mod folders in `dir`, sorted: those with a `mod.json`, hidden ones left out; none when it doesn't exist. */
async function modFolders(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith(".")) continue;
    if (await fs.stat(path.join(dir, e.name, "mod.json")).catch(() => null)) found.push(e.name);
  }
  return found.sort();
}

/**
 * Every mod this app could run, read without running code: the harness's declared ones (a core mod of that id first,
 * else `<harnessModsDir>/<id>`), then the core mods it doesn't declare, then (`listUndeclared`) the folders of
 * `harnessModsDir` it doesn't declare, off, then the person's local folders, then the folders in the home folder's
 * `mods/` (the user layer, also `local`).
 * Problems are reported, never thrown.
 */
export async function resolveMods(o: {
  declared: Record<string, Record<string, unknown>> | undefined;
  harnessModsDir: string;
  /** Where the harness's mods are built. Default: `dist/mods/` beside `harnessModsDir`. */
  harnessBuiltDir?: string;
  local: string[];
  /** Every folder in `app/mods/` with a `mod.json` (`userModFolders`). */
  user?: string[];
  core: Record<string, { dir: string }>;
  /** The app's: every mod folder in `harnessModsDir` the manifest doesn't declare is listed too, off. */
  listUndeclared?: boolean;
}): Promise<{ mods: ResolvedMod[]; problems: ResolveProblem[] }> {
  const mods: ResolvedMod[] = [];
  const problems: ResolveProblem[] = [];
  const taken = (id: string) => mods.some((m) => m.json.id === id);
  /** A harness's own mod with an entry that needs a build loads from there. */
  const builtDir = (id: string, json: ModJson) =>
    [json.main, json.ui].some((entry) => entry !== undefined && needsBuild(entry))
      ? { built: path.join(o.harnessBuiltDir ?? path.join(o.harnessModsDir, "..", "dist", "mods"), id) }
      : {};
  for (const [id, config] of Object.entries(o.declared ?? {})) {
    const core = Object.hasOwn(o.core, id) ? o.core[id] : undefined;
    const dir = core ? core.dir : path.join(o.harnessModsDir, id);
    try {
      const json = await readModJson(dir);
      if (json.id !== id) throw new Error(`mod.json says "${json.id}"`);
      mods.push({ json, dir, origin: "harness", shipped: core ? "core" : "harness", config, ...(core ? {} : builtDir(id, json)) });
    } catch (err) {
      problems.push({ id, reason: why(err) });
    }
  }
  // Core mods the manifest doesn't declare are listed too, off, so the person can turn them on; before the local
  // folders, so a local folder can't take a core id.
  for (const [id, { dir }] of Object.entries(o.core)) {
    if (taken(id)) continue;
    try {
      const json = await readModJson(dir);
      if (json.id !== id) throw new Error(`mod.json says "${json.id}"`);
      mods.push({ json, dir, origin: "core", shipped: "core", config: undefined });
    } catch (err) {
      problems.push({ id, reason: why(err) });
    }
  }
  // The harness's other mod folders, off until the person turns one on; before the local folders, as the core ids.
  for (const id of o.listUndeclared ? await modFolders(o.harnessModsDir) : []) {
    if (Object.hasOwn(o.declared ?? {}, id) || Object.hasOwn(o.core, id)) continue;
    const dir = path.join(o.harnessModsDir, id);
    try {
      const json = await readModJson(dir);
      if (json.id !== id) throw new Error(`mod.json says "${json.id}"`);
      mods.push({ json, dir, origin: "undeclared", shipped: "harness", config: undefined, ...builtDir(id, json) });
    } catch (err) {
      problems.push({ id, reason: why(err) });
    }
  }
  const folders = [...o.local.map((dir) => ({ dir, user: false })), ...(o.user ?? []).map((dir) => ({ dir, user: true }))];
  for (const { dir, user } of folders) {
    try {
      const json = await readModJson(dir);
      if (taken(json.id)) throw new Error(`the id "${json.id}" is already used`);
      mods.push({ json, dir, origin: "local", shipped: "local", config: undefined, ...(user ? { user: true as const } : {}) });
    } catch (err) {
      problems.push({ id: dir, reason: why(err) });
    }
  }
  return { mods, problems };
}
