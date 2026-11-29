import path from "node:path";
import { buildHarnessMods, modBuildMessage } from "@humanharness/mod-sdk/build";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { type Plugin, searchForWorkspaceRoot } from "vite";
import { noBareDirname } from "./src/build/bundle-guard";
import { buildCoreMods } from "./src/main/mods/bundle";
import { CORE_MOD_SWITCHES } from "./src/main/mods/core-mods";

const harnessDir = path.resolve(process.env.HH_HARNESS_DIR ?? path.join(__dirname, "../../harnesses/demo"));
// `humanharness dev --build <dir>`: the build goes to <dir>/{main,preload,renderer} instead of out/.
const outDir = process.env.HH_OUT_DIR ? path.resolve(process.env.HH_OUT_DIR) : undefined;
const out = (part: string) => (outDir ? { outDir: path.join(outDir, part) } : {});
// Workspace packages ship TypeScript source, so they are bundled; other dependencies stay external.
const workspacePackages = [
  "@humanharness/blocks",
  "@humanharness/engines",
  "@humanharness/harness-sdk",
  "@humanharness/i18n",
  "@humanharness/material",
  "@humanharness/mod-context-panel",
  "@humanharness/mod-documents",
  "@humanharness/mod-history-view",
  "@humanharness/mod-home",
  "@humanharness/mod-language",
  "@humanharness/mod-move-folder",
  "@humanharness/mod-tools",
  "@humanharness/mod-secrets",
  "@humanharness/mod-backend",
  "@humanharness/mod-search",
  "@humanharness/mod-setup-interview",
  "@humanharness/mod-sidekick",
  "@humanharness/mod-usage",
  "@humanharness/mod-sdk",
  "@humanharness/policies",
  "@humanharness/protocol",
  "@humanharness/runtime",
  "@humanharness/search",
  "@humanharness/workspace",
  "@humanharness/ui",
];

/**
 * Copies each core mod's `mod.json`, `README.md` and `src/` from `packages/mods/<id>/` to `core-mods/<id>/` beside the
 * main build, where `CORE_MODS[id].dir` points at runtime and the home folder's `core/` layer is written from, and
 * bundles its main part there (mods-1a).
 */
function copyCoreMods(): Plugin {
  return {
    name: "hh-copy-core-mods",
    async writeBundle(options) {
      if (!options.dir) return;
      await buildCoreMods(path.join(__dirname, "../mods"), path.join(options.dir, "..", "core-mods"), Object.keys(CORE_MOD_SWITCHES));
    },
  };
}

/**
 * Builds the harness's own mods into `<harness>/dist/mods/`, as `humanharness build` does: the demo and the end-to-end
 * suite start from this build alone.
 */
function buildOwnMods(): Plugin {
  return {
    name: "hh-build-harness-mods",
    async writeBundle() {
      const r = await buildHarnessMods({ modsDir: path.join(harnessDir, "mods"), outDir: path.join(harnessDir, "dist", "mods"), skip: Object.keys(CORE_MOD_SWITCHES) });
      if (r.problems.length > 0) throw new Error(modBuildMessage(r.problems));
    },
  };
}

export default defineConfig({
  main: {
    // __SHELL_RESOURCES__: the plugin and tool hosts' files and the Dock icon, wherever HH_OUT_DIR puts main.
    define: { __HARNESS_DIR__: JSON.stringify(harnessDir), __SHELL_RESOURCES__: JSON.stringify(path.join(__dirname, "resources")) },
    // The build fails on a bare __dirname/__filename: its ESM shim once landed inside a bundled comment.
    plugins: [noBareDirname(), copyCoreMods(), buildOwnMods()],
    build: {
      ...out("main"),
      externalizeDeps: { exclude: workspacePackages },
      // Entries go in `lib.entry`, not `rollupOptions.input`: with Vite 8, a user `rollupOptions`
      // makes electron-vite 5's presets (externals, output format, file names) get ignored.
      lib: {
        entry: {
          index: path.join(__dirname, "src/main/index.ts"),
          "ui-server": path.join(__dirname, "../blocks/src/ui-server-bin.ts"),
          "data-server": path.join(__dirname, "../blocks/src/data-server-bin.ts"),
          "translate-server": path.join(__dirname, "../blocks/src/translate-server-bin.ts"),
          // The core `tools` MCP server (tools spec §5): in slots only when the harness has an agent: "call" tool.
          "tools-server": path.join(__dirname, "../blocks/src/tools-server-bin.ts"),
          "material-server": path.join(__dirname, "../material/src/server-bin.ts"),
          // The converter's worker thread (material convert/isolate.ts): the app passes this built file as its entry.
          "material-worker": path.join(__dirname, "../material/src/convert/worker.ts"),
          // A file diff's worker thread (the documents mod's main/diff-runner.ts): the app passes this built file to `workerDiff`.
          "diff-worker": path.join(__dirname, "../mods/documents/src/main/diff-worker.ts"),
          harness: path.join(harnessDir, "harness.config.ts"),
        },
      },
    },
  },
  // The preload entry is the default src/preload/index.ts (see the note above).
  preload: {
    build: { ...out("preload"), externalizeDeps: { exclude: ["@humanharness/ui", "@humanharness/protocol", "@humanharness/workspace"] } },
  },
  renderer: {
    root: path.join(__dirname, "src/renderer"),
    plugins: [react()],
    resolve: {
      alias: { "@harness/ui": path.join(harnessDir, "ui/App.tsx") },
      // A harness repo depends only on @humanharness/cli: its UI uses the shell's React and i18n, one copy each.
      dedupe: ["react", "react-dom", "react-i18next", "i18next", "@humanharness/ui", "@humanharness/protocol"],
    },
    // The dev server may serve the harness folder, which may live outside this repository.
    server: { fs: { allow: [searchForWorkspaceRoot(__dirname), harnessDir] } },
    build: { ...out("renderer"), rollupOptions: { input: path.join(__dirname, "src/renderer/index.html") } },
  },
});
