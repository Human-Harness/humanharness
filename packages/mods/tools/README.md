# Tools

Tools is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { tools: { "<id>": "./tools/<id>.ts" } }` in its manifest. Tools are the harness's own typed code, which the AI, its screens, a task's pre-steps and job recipes call instead of
doing mechanical work by hand.

Its config is the map of the harness's tools, by id. `{}` declares the mod with no tools. `pre`, `preTokens`,
`expects` and a recipe job's `steps` are refused without it. See `docs/architecture/tools.md`.

## For agents

- `mod.json`: id `tools`, a `main` part only.
- `src/main.ts` runs only with `ctx.app`, for a harness with at least one tool: it builds the tools host
  (`src/tools-host.ts`) with the app's services, answers `hh:toolsCall` and `hh:toolsTrace` and pushes
  `hh:toolsChange`, gives the `tools` MCP server, keeps `AppState.tools`, raises the "tools off" Attention item and
  provides `{ registry, meta, descriptions, withRunTrailer, jobLimits, lastCallOf }`. It doesn't wait for the host's
  start (a main has five seconds), and begins it only once the app's own window is open
  (`ctx.app.harnessCode().windowOpen()`), so the hidden sandbox is never the app's first window. On dispose it stops the host and gives back the sandbox's Electron handlers, so it
  can be switched on again. While the mod is off the app answers its channels as if the harness had no tools
  (`packages/shell/src/main/mods/app-channels.ts`).
- The registry, the trace, `tools.json` and the IPC are `src/tool-registry.ts`, `tool-trace.ts`, `tools-json.ts` and
  `tools-ipc.ts`.
- The pre-steps, the phases' `expects`, recipe jobs and the CLI are still the shell's. While the mod is loaded, the
  core's `packages/shell/src/main/tools/tools-host.ts` starts nothing and runs them over the provided service; with the
  mod off or failed they run no tool.
- The sandbox is here: `src/tool-host.ts` (the one module that touches Electron), `src/tool-protocol.ts` (the window's
  edges), `src/tool-broker.ts` and `src/tool-files.ts` (a tool's `ctx`), `src/recorded-transport.ts` (mock mode) and
  `src/tool-fixture-files.ts`. The host page and its script stay in `packages/shell/resources/tool-host*`.
- The mod imports no shell file (types aside, which the build erases). The shell's broker, plugin protocol checks,
  fixture reader and one-line rule arrive through `src/shell-code.ts`, bound before first use (`main.ts` binds the
  app's; Electron is handed over the same way, `ctx.app.harnessCode().electron`). The core's call sites
  and the CLI reach the mod's files through the re-exports in `packages/shell/src/main/tools/`, which bind them
  (`shell-code.ts` there).
- The manifest side is `packages/harness-sdk/src/feature-mods.ts`.
- Its tests are in `test/`, and `packages/shell/test/mods/feature-core-mods.test.ts` for the switch.
