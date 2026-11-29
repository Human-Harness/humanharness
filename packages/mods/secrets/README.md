# Secrets

Secrets is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { secrets: { keys: [{ id: "<id>", label: "<name>" }] } }` in its manifest. Secrets are the keys the person pastes for the harness's tools: the app keeps them, and neither the AI nor the
window reads one back.

Its config is `keys`, the list of keys the harness asks for. A `connect` setup step is refused without it (its
`test` also needs the `tools` mod). See `docs/architecture/tools.md`.

## For agents

- `mod.json`: id `secrets`, a `main` part only.
- `src/main.ts` runs only with `ctx.app` and registers nothing yet: the feature's code is still the core's, and this
  mod is its switch and its place in the manifest. While the mod is off the core's channels for it answer as if the
  harness had none (`packages/shell/src/main/mods/app-channels.ts`).
- The manifest side is `packages/harness-sdk/src/feature-mods.ts`.
- Its test is `packages/shell/test/mods/feature-core-mods.test.ts`.
