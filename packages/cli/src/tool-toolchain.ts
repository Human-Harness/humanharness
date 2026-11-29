import { randomBytes } from "node:crypto";
import { promises as fs, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CliError } from "./cli";

/** The part of esbuild's API the tool build uses (esbuild comes through tsx: no types of its own here). */
interface EsbuildMessage {
  text: string;
  location?: { file: string; line: number } | null;
}
interface Esbuild {
  build(options: Record<string, unknown>): Promise<{ outputFiles: { path: string; contents: Uint8Array }[] }>;
}

const req = createRequire(import.meta.url);
/** The folder of a package, found from `from` (a file or package.json path). */
const packageDir = (from: string, name: string) => path.dirname(createRequire(from).resolve(`${name}/package.json`));

/**
 * esbuild as tsx carries it (no install: spike P-S8; making it a direct CLI dependency is an open question), and the
 * CLI's own copies of what a tool's bundle may pull in, so a harness folder outside the repo builds without node_modules.
 */
export function toolchain() {
  const esbuild = createRequire(req.resolve("tsx/package.json"))("esbuild") as Esbuild;
  const sdk = req.resolve("@humanharness/harness-sdk");
  const folders = {
    react: packageDir(fileURLToPath(import.meta.url), "react"),
    // react-dom doesn't resolve from the CLI (spike P-S9): take the ui package's.
    "react-dom": packageDir(req.resolve("@humanharness/ui"), "react-dom"),
  };
  // The SDK's folder counts for `root`: the tool aliases point into it.
  const real = [sdk, ...Object.values(folders)].map((p) => realpathSync(p));
  return { esbuild, folders, sdk, zod: packageDir(sdk, "zod"), root: commonAncestor(real) };
}

/** The deepest folder holding every path: the workspace root in the monorepo. */
function commonAncestor(paths: string[]): string {
  let parts = path.dirname(paths[0]).split(path.sep);
  for (const p of paths.slice(1)) {
    const other = path.dirname(p).split(path.sep);
    let i = 0;
    while (i < parts.length && i < other.length && parts[i] === other[i]) i++;
    parts = parts.slice(0, i);
  }
  return parts.join(path.sep) || path.sep;
}

export type Toolchain = ReturnType<typeof toolchain>;

interface ResolveArgs {
  path: string;
  importer: string;
  namespace: string;
  resolveDir: string;
  kind: string;
  pluginData?: unknown;
}
interface ResolveResult {
  path: string;
  namespace: string;
  external?: boolean;
  errors: unknown[];
  warnings: unknown[];
  sideEffects?: boolean;
  suffix?: string;
}
interface PluginBuild {
  onResolve(o: { filter: RegExp; namespace?: string }, f: (a: ResolveArgs) => unknown): void;
  onLoad(o: { filter: RegExp; namespace: string }, f: (a: { path: string }) => unknown): void;
  resolve(path: string, o: { importer: string; namespace: string; resolveDir: string; kind: string; pluginData: unknown }): Promise<ResolveResult>;
}

/** Resolves a tool's `@humanharness/…` imports to the CLI's files, by exact name (no regex from author input). */
function aliasPlugin(files: Record<string, string>) {
  const names = new Map(Object.entries(files));
  return {
    name: "hh-plugin-aliases",
    setup(b: PluginBuild) {
      b.onResolve({ filter: /^@humanharness\// }, (a) => {
        const hit = names.get(a.path);
        return hit ? { path: hit } : undefined;
      });
    },
  };
}

/** The namespace the harness's own files load under, by their path relative to the harness folder. */
const LOCAL = "hh-plugin";
const LOADERS: Record<string, string> = { ".ts": "ts", ".mts": "ts", ".cts": "ts", ".tsx": "tsx", ".js": "js", ".mjs": "js", ".cjs": "js", ".jsx": "jsx", ".css": "css", ".json": "json" };
const isInside = (folder: string, p: string) => {
  const rel = path.relative(folder, p);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/**
 * Every file of the harness's own loads as `hh-plugin:<path from the harness folder>`, so whatever esbuild prints of
 * a module's name (a CommonJS wrapper's key, an error's file) is the same wherever the folder sits. esbuild
 * resolves as usual; only the result is renamed. A file outside both the harness folder and the toolchain is refused:
 * its name could only be a machine path.
 */
function localPlugin(dir: string, root: string) {
  const realDir = realpathSync(dir);
  const skip = { hhLocal: true };
  return {
    name: "hh-plugin-local",
    setup(b: PluginBuild) {
      b.onResolve({ filter: /.*/ }, async (a) => {
        if (a.pluginData === skip) return undefined;
        const r = await b.resolve(a.path, { importer: a.importer, namespace: a.namespace === LOCAL ? "file" : a.namespace, resolveDir: a.resolveDir, kind: a.kind, pluginData: skip });
        if (r.errors.length > 0) return { errors: r.errors };
        if (r.external || r.namespace !== "file") return r;
        const real = realpathSync(r.path);
        if (isInside(realDir, real)) return { path: path.relative(realDir, real).split(path.sep).join("/"), namespace: LOCAL, sideEffects: r.sideEffects, suffix: r.suffix };
        if (isInside(root, real)) return r;
        return { errors: [{ text: `${a.path}: a plugin imports only its own files and the toolchain's packages` }] };
      });
      b.onLoad({ filter: /.*/, namespace: LOCAL }, async (a) => {
        const abs = path.join(realDir, ...a.path.split("/"));
        const loader = LOADERS[path.extname(abs)];
        if (!loader) return { errors: [{ text: `${a.path}: a plugin imports only code, .css and .json` }] };
        return { contents: await fs.readFile(abs), loader, resolveDir: path.dirname(abs) };
      });
    },
  };
}

/**
 * The options every bundle shares (Decision 17, spike P-S9). `absWorkingDir` is the folder the aliases point into
 * and `minifyWhitespace` drops the path comments; the harness's own files load under `hh-plugin:` (localPlugin; that
 * name is part of the built bytes), so the output names no machine path and doesn't depend on where the harness sits.
 * Top-level await is refused.
 */
export function common(t: Toolchain, dir: string, files: Record<string, string>) {
  return {
    bundle: true,
    write: false,
    minify: false,
    minifyWhitespace: true,
    legalComments: "none",
    charset: "utf8",
    logLevel: "silent",
    metafile: false,
    absWorkingDir: t.root,
    alias: t.folders,
    plugins: [aliasPlugin(files), localPlugin(dir, t.root)],
    define: { "process.env.NODE_ENV": '"production"' },
    supported: { "top-level-await": false },
    jsx: "automatic",
  };
}

/** esbuild's errors as one CliError, each "file:line: text" with the file relative to the harness folder. */
export function bundleError(err: unknown, t: Toolchain, dir: string): unknown {
  const errors = (err as { errors?: EsbuildMessage[] }).errors;
  if (!Array.isArray(errors) || errors.length === 0) return err;
  const lines = errors.map((e) => {
    const text = /top-level await/i.test(e.text) ? "top-level await is not allowed: do the work inside a function" : e.text;
    if (!e.location?.file) return text;
    if (e.location.file.startsWith(`${LOCAL}:`)) return `${e.location.file.slice(LOCAL.length + 1)}:${e.location.line}: ${text}`;
    const file = path.relative(realpathSync(dir), path.resolve(t.root, e.location.file)).split(path.sep).join("/");
    return `${file}:${e.location.line}: ${text}`;
  });
  return new CliError(lines.join("\n"));
}

/** Writes `files` to a temp folder beside `out`, then swaps it in: a failed write leaves the previous build whole. */
export async function writeDist(out: string, files: Map<string, Uint8Array | string>): Promise<void> {
  const tag = randomBytes(6).toString("hex");
  const temp = `${out}.tmp-${tag}`;
  const old = `${out}.old-${tag}`;
  try {
    await fs.mkdir(temp, { recursive: true });
    for (const [name, contents] of files) {
      await fs.mkdir(path.dirname(path.join(temp, name)), { recursive: true });
      await fs.writeFile(path.join(temp, name), contents);
    }
  } catch (err) {
    await fs.rm(temp, { recursive: true, force: true });
    throw err;
  }
  const had = await fs.lstat(out).then(
    () => true,
    () => false,
  );
  if (had) await fs.rename(out, old);
  try {
    await fs.rename(temp, out);
  } catch (err) {
    if (had) await fs.rename(old, out).catch(() => undefined);
    await fs.rm(temp, { recursive: true, force: true });
    throw err;
  }
  if (had) await fs.rm(old, { recursive: true, force: true });
}
