// Node only (`@humanharness/mod-sdk/build`): builds a mod into the one file the app loads. No relative imports, so the
// shell's build config can load it as it is.
import { randomBytes } from "node:crypto";
import { readFileSync, promises as fs } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { type Message, type Plugin, build } from "esbuild";

/** What a mod may import besides its own files; the app gives its own copy of each (minimal-core 0b2). */
export const SHARED_IMPORTS: ReadonlySet<string> = new Set(["react", "react/jsx-runtime", "@humanharness/mod-sdk", "@humanharness/ui", "zod"]);

export type BundleResult = { ok: true } | { ok: false; problems: string[] };
export interface BundleOptions {
  /** The mod's folder: nothing outside it may be imported. */
  dir: string;
  /** The source file, relative to `dir`. */
  entry: string;
  /** `main` runs in node and imports the app's copies by path; `ui` runs in the window and reads `globalThis.__hhModules`. */
  part: "main" | "ui";
  outFile: string;
  /** The app's copy of a shared import, as an absolute file path (used by a `main` that is not a core mod's). */
  resolveShared(spec: string): string;
  /**
   * A core mod, built with the app (mods-1a): besides the shared imports it may import `node:` builtins and the
   * packages its `package.json` declares. Core `@humanharness/*` packages are bundled in, with the npm packages they
   * import; the mod's own npm packages stay outside, found beside the app; another mod (`@humanharness/mod-*`) never. A core main reads the shared imports from
   * `globalThis.__hhMainModules`, which the app fills before it loads any mod.
   */
  core?: boolean;
  /**
   * A harness mod, built with the app: the checks of any mod outside the core, but its main reads the shared imports
   * from `globalThis.__hhMainModules` (as a core main does), so the built file works wherever the app is installed.
   * `resolveShared` isn't used.
   */
  prebuilt?: boolean;
  /** A core mod's worker thread entry: it has none of the app's globals, so its shared imports are bundled in (with `core`). */
  worker?: boolean;
}

/** The shared imports a main part has; react and `@humanharness/ui` are the window's. */
const MAIN_SPECS: ReadonlySet<string> = new Set(["@humanharness/mod-sdk", "zod"]);
const uiOnly = (spec: string) => `${spec} is for a mod's ui part; its main part can't import it`;

const refused = (spec: string) => `${spec} can't be imported by a mod; use react, @humanharness/ui, @humanharness/mod-sdk, zod or a file in the mod's folder`;
const refusedCore = (spec: string) =>
  `${spec} can't be imported by a core mod; use a shared import, a node: builtin, a package its package.json declares or a file in the mod's folder`;
const BUILTINS = new Set(builtinModules);
/** `@scope/name/sub` → `@scope/name`; `name/sub` → `name`. */
const packageOf = (spec: string) => spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
const isMod = (name: string) => name.startsWith("@humanharness/mod-") && name !== "@humanharness/mod-sdk";
const isBuiltin = (spec: string) => spec.startsWith("node:") || BUILTINS.has(packageOf(spec));
const bare = (spec: string) => !spec.startsWith(".") && !path.isAbsolute(spec);
function declared(dir: string): Set<string> {
  try {
    const json = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    return new Set(Object.keys(json.dependencies ?? {}));
  } catch {
    return new Set();
  }
}

const inside = (dir: string, file: string) => {
  const rel = path.relative(dir, file);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};
const SHIM = "hh-shared";

function guard(o: BundleOptions, dir: string): Plugin {
  const deps = o.core ? declared(dir) : new Set<string>();
  const global = o.part === "main" ? "__hhMainModules" : "__hhModules";
  return {
    name: "hh-mod-imports",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return undefined;
        const spec = args.path;
        if (SHARED_IMPORTS.has(spec) && o.core && o.worker) return undefined;
        if (SHARED_IMPORTS.has(spec)) {
          if (o.part === "main" && o.prebuilt) return MAIN_SPECS.has(spec) ? { path: spec, namespace: SHIM } : { errors: [{ text: uiOnly(spec) }] };
          return o.part === "main" && !o.core ? { path: pathToFileURL(o.resolveShared(spec)).href, external: true } : { path: spec, namespace: SHIM };
        }
        if (o.core) return core(spec, args.resolveDir);
        const local = spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..";
        if (local && inside(dir, path.resolve(args.resolveDir, spec))) return undefined;
        return { errors: [{ text: refused(spec) }] };
      });
      /** A core mod's import: its own files, or what the allowlist lets in; a bundled core package imports freely. */
      function core(spec: string, from: string) {
        const own = inside(dir, path.join(from, "x")) && !path.relative(dir, from).split(path.sep).includes("node_modules");
        if (!bare(spec)) return own && !inside(dir, path.resolve(from, spec)) ? { errors: [{ text: refusedCore(spec) }] } : undefined;
        const name = packageOf(spec);
        if (isBuiltin(spec)) return o.part === "main" && (!own || spec.startsWith("node:") || deps.has(name)) ? { path: spec, external: true } : { errors: [{ text: refusedCore(spec) }] };
        if (isMod(name) || (own && !deps.has(name))) return { errors: [{ text: refusedCore(spec) }] };
        // A core package's own npm imports are bundled with it: nothing beside the built mod could resolve them (the
        // app bundles them into its main the same way). The mod's own npm packages stay outside.
        return name.startsWith("@humanharness/") || !own ? undefined : { path: spec, external: true };
      }
      // A CommonJS shim, so `import { useState } from "react"` works against the object the app fills in.
      b.onLoad({ filter: /.*/, namespace: SHIM }, (args) => ({ contents: `module.exports = globalThis.${global}[${JSON.stringify(args.path)}];`, loader: "js" }));
    },
  };
}

const line = (m: Message) => (m.location ? `${m.location.file}:${m.location.line}: ${m.text}` : m.text);

/** Bundles one entry of a mod with esbuild into one ESM file; problems come back as `file:line: text`, never thrown. */
export async function bundleMod(o: BundleOptions): Promise<BundleResult> {
  try {
    // esbuild resolves through symlinks (macOS's /var is /private/var): the folder is compared as it really is.
    const dir = await fs.realpath(path.resolve(o.dir));
    await build({
      absWorkingDir: dir,
      entryPoints: [path.resolve(dir, o.entry)],
      outfile: o.outFile,
      bundle: true,
      format: "esm",
      platform: o.part === "main" ? "node" : "browser",
      target: "es2022",
      jsx: "automatic",
      write: true,
      logLevel: "silent",
      plugins: [guard(o, dir)],
      // A bundled CommonJS package's `require` of a node builtin needs a real one in an ESM file.
      ...(o.core && o.part === "main" ? { banner: { js: 'import { createRequire as __hhCreateRequire } from "node:module";\nconst require = __hhCreateRequire(import.meta.url);' } } : {}),
    });
    return { ok: true };
  } catch (err) {
    const errors = (err as { errors?: Message[] }).errors;
    if (Array.isArray(errors) && errors.length > 0) return { ok: false, problems: errors.map(line) };
    return { ok: false, problems: [err instanceof Error ? err.message : String(err)] };
  }
}

/** A harness mod's entry the app can't load as it is, so the harness build bundles it. Plain `.js` and `.mjs` load as they are. */
export const needsBuild = (entry: string): boolean => /\.(ts|tsx|mts|cts|jsx)$/.test(entry);
/** What a built harness mod's parts are called in `<harness>/dist/mods/<id>/`. */
export const BUILT_FILES = { main: "main.mjs", ui: "ui.js" } as const;

export interface ModBuildProblem {
  id: string;
  /** The mod's file that doesn't build: an entry, or `mod.json`. */
  file: string;
  reason: string;
}
export interface HarnessModsBuild {
  /** The ids that have built files now. */
  built: string[];
  problems: ModBuildProblem[];
}

const noSharedPath = (): string => {
  throw new Error("a prebuilt main reads its shared imports from the app");
};

/** The folders in `modsDir` with a `mod.json`, sorted; none when it doesn't exist. */
async function modFolders(modsDir: string): Promise<string[]> {
  const entries = await fs.readdir(modsDir, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  const found: string[] = [];
  for (const e of entries) if (e.isDirectory() && (await fs.stat(path.join(modsDir, e.name, "mod.json")).catch(() => null))) found.push(e.name);
  return found.sort();
}

/** Builds into `out` the parts of one mod that need it; what is wrong with the first that fails. */
async function buildOne(dir: string, out: string): Promise<{ built: boolean; problem?: { file: string; reason: string } }> {
  let json: Partial<Record<"main" | "ui", unknown>> | null;
  try {
    json = JSON.parse(await fs.readFile(path.join(dir, "mod.json"), "utf8")) as typeof json;
  } catch (err) {
    return { built: false, problem: { file: "mod.json", reason: err instanceof Error ? err.message : String(err) } };
  }
  let built = false;
  for (const part of ["main", "ui"] as const) {
    const entry = json?.[part];
    if (typeof entry !== "string" || !needsBuild(entry)) continue;
    // The bundler keeps a mod's imports in its folder; the entry itself must be in it too.
    if (!inside(dir, path.resolve(dir, entry))) return { built: false, problem: { file: "mod.json", reason: `${part} must be inside the mod's folder` } };
    const r = await bundleMod({ dir, entry, part, prebuilt: true, outFile: path.join(out, BUILT_FILES[part]), resolveShared: noSharedPath });
    if (!r.ok) return { built: false, problem: { file: entry, reason: r.problems.join("\n") } };
    built = true;
  }
  return { built };
}

/**
 * Builds the harness's mods (`<modsDir>/<id>/`) that have TypeScript or JSX entries into `<outDir>/<id>/` (minimal-core
 * spec §8). `outDir` is replaced only when every mod built; with `partial`, those that built are kept anyway. With
 * nothing to build, `outDir` goes away. `skip`: ids the core ships (its mod wins over a folder of that name).
 */
export async function buildHarnessMods(o: { modsDir: string; outDir: string; skip: readonly string[]; only?: readonly string[]; partial?: boolean }): Promise<HarnessModsBuild> {
  const ids = (await modFolders(o.modsDir)).filter((id) => !o.skip.includes(id) && (o.only === undefined || o.only.includes(id)));
  const temp = `${o.outDir}.tmp-${randomBytes(6).toString("hex")}`;
  const built: string[] = [];
  const problems: ModBuildProblem[] = [];
  try {
    for (const id of ids) {
      const r = await buildOne(path.join(o.modsDir, id), path.join(temp, id));
      if (r.problem) {
        problems.push({ id, ...r.problem });
        await fs.rm(path.join(temp, id), { recursive: true, force: true });
      } else if (r.built) built.push(id);
    }
    if (problems.length > 0 && !o.partial) return { built: [], problems };
    await fs.rm(o.outDir, { recursive: true, force: true });
    if (built.length > 0) await fs.rename(temp, o.outDir);
    return { built, problems };
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

/** What a failed build of a harness's mods says: each mod and file, then what is wrong. */
export const modBuildMessage = (problems: readonly ModBuildProblem[]): string =>
  problems.map((p) => `The mod "${p.id}" does not build (mods/${p.id}/${p.file}):\n${p.reason}`).join("\n");

