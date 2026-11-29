# Building a harness's mods

A harness keeps its own mods in `mods/<id>/` ([mods.md](mods.md)). Their entries may be TypeScript: they are built **before the app runs**, not by the running app (minimal-core spec §8). Core mods are built by the shell build ([mods.md](mods.md), "Core mods as packages") and the user layer's at run time ("The user layer"); all three use `bundleMod` (`@humanharness/mod-sdk/build`).

## Which entries are built

`needsBuild`: a `main` or `ui` ending in `.ts`, `.tsx`, `.mts`, `.cts` or `.jsx`. A `.js` or `.mjs` entry is loaded from the mod's folder as it is, so a mod in plain JavaScript has no build and no built files. The built files are `dist/mods/<id>/main.mjs` and `dist/mods/<id>/ui.js`.

## The checks

The same as for any mod outside the core: it imports only the shared imports and files in its own folder, and its entry is inside that folder. One difference from the user layer, whose built main names the app's shim files by absolute path: a prebuilt main reads the shared imports from `globalThis.__hhMainModules`, as a core main does, so the file works wherever the app is installed. A main part has `@humanharness/mod-sdk` and `zod`; importing `react`, `react/jsx-runtime` or `@humanharness/ui` in it is a build error.

`buildHarnessMods` builds every folder of `mods/` with a `mod.json`, declared or not, except an id the core ships (the core's mod wins over a folder of that name). `dist/mods/` is replaced only when every mod built; otherwise the last build stays, and the error names each mod and file (`The mod "<id>" does not build (mods/<id>/<file>):`). With nothing to build, `dist/mods/` is removed.

## Who builds

| | |
|---|---|
| `humanharness build` | Builds, and says how many mods it built. |
| `humanharness dev` | Builds after the check and before the app is built or opened; a failure stops it. A change to a harness mod needs `dev` again. |
| `humanharness package` | Builds before the app; `dist/` is packaged with the harness. |
| The shell build (`electron.vite.config.ts`) | Builds the mods of the harness it is built with (`HH_HARNESS_DIR`, by default the demo). The demo and the end-to-end suite start from this build alone. |
| `humanharness run` | Writes nothing into the harness: builds the declared mods into a temporary folder, loads them and removes it. A mod that fails is one warning, and the run goes on without it. |

`humanharness check` doesn't use these files: `checkMod` bundles each mod itself.

## Loading

`resolveMods` gives a harness mod with an entry to build the folder of its built files (`ResolvedMod.built`, `<harness>/dist/mods/<id>/`). `entryFile` picks the file for `main` or `ui`: the built one for an entry to build, else the one in the mod's folder. The host imports it, and [`hh-mod://`](mods.md) serves it. A mod whose built file is missing doesn't load, and its problem says `<entry> isn't built: run humanharness build`. The home folder's `harness/` layer keeps a copy of the sources, as before.
