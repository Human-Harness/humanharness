# Tools

Tools is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { tools: { "<id>": "./tools/<id>.ts" } }` in its manifest. Tools are the harness's own typed code, which the AI, its screens, a task's pre-steps and job recipes call instead of
doing mechanical work by hand.

Its config is the map of the harness's tools, by id. `{}` declares the mod with no tools. `pre`, `preTokens`,
`expects` and a recipe job's `steps` are refused without it. See `docs/architecture/tools.md`.

## For agents

- `mod.json`: id `tools`, a `main` part only.
- `src/main.ts` runs only with `ctx.app` and registers nothing yet: the core still starts the tools, and this mod is
  its switch and its place in the manifest. While the mod is off the core's channels for it answer as if the harness
  had none (`packages/shell/src/main/mods/app-channels.ts`).
- The sandbox is here: `src/tool-host.ts` (the one module that touches Electron), `src/tool-protocol.ts` (the window's
  edges), `src/tool-broker.ts` and `src/tool-files.ts` (a tool's `ctx`), `src/recorded-transport.ts` (mock mode) and
  `src/tool-fixture-files.ts`. The host page and its script stay in `packages/shell/resources/tool-host*`.
- The mod imports no shell file (types aside, which the build erases). The shell's broker, plugin protocol checks,
  fixture reader and one-line rule arrive through `src/shell-code.ts`, bound before first use. The core's call sites
  and the CLI reach the sandbox through the re-exports in `packages/shell/src/main/tools/`, which bind them
  (`shell-code.ts` there).
- The manifest side is `packages/harness-sdk/src/feature-mods.ts`.
- Its tests are in `test/`, and `packages/shell/test/mods/feature-core-mods.test.ts` for the switch.
