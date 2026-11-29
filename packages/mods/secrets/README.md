# Secrets

Secrets is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { secrets: { keys: [{ id: "<id>", label: "<name>" }] } }` in its manifest. Secrets are the keys the person pastes for the harness's tools: the app keeps them, and neither the AI nor the
window reads one back.

Its config is `keys`, the list of keys the harness asks for. A `connect` setup step is refused without it (its
`test` also needs the `tools` mod). See `docs/architecture/tools.md`.

## For agents

- `mod.json`: id `secrets`, a `main` and a `ui` part.
- `src/ui.tsx` registers the Connections tab (`settingsTab("connections")`, shown only with `state.connections`) and
  the `connect` setup step's body and Next (`setupStep("connect")`, core-only); the components are in `src/ui/`. The
  key's field (`SecretField`) stays in `@humanharness/ui`, which Plugins uses too. With the mod off the tab is gone and
  a `connect` step shows its heading and description only, with no Next.
- `src/main.ts` runs only with `ctx.app` and at least one key. It answers the mod's own calls (`get`, `set`,
  `delete`, and `test` only when a `connect` step names a test), pushes `changed` with the view, and serves the
  `connect` setup step's view and check (`src/connect-step.ts`).
- `src/api.ts` is the window's side of those calls (`connectionsApi`), which `src/ui.tsx` hands to the components.
- `src/connections.ts` is the controller. The encrypted key store is the app's, reached through `ctx.app.secrets`; a
  value goes in and never comes out to the window or a log. Test outcomes are kept in `connections.json`
  (`ctx.app.secrets.testsFile()`).
- Test connection calls the `tools` mod's registry through `ctx.mods.get("tools")`; with that mod off it answers
  "Tools are off".
- While this mod is off `get` answers null and the other calls answer "Connections are off" (`src/api.ts`), and a
  `connect` step cannot be completed.
- The core builds no controller: it keeps the key store (`packages/shell/src/main/secrets/secret-store.ts`), and the
  app state's `connections` comes from the manifest.
- The manifest side is `packages/harness-sdk/src/feature-mods.ts`.
- Tests are in `test/`; also `packages/shell/test/mods/feature-core-mods.test.ts`.
