# Backend

Backend is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { backend: { entry: "./backend/index.ts" } }` in its manifest. A backend is the harness's own process for its screens, for work the window can't do and the agent shouldn't.

Its config is `entry`, the script the app runs. See `docs/architecture/hatches.md`.

## For agents

- `mod.json`: id `backend`, a `main` part only.
- `src/main.ts` runs only with `ctx.app` and registers nothing yet: the feature's code is still the core's, and this
  mod is its switch and its place in the manifest. While the mod is off the core's channels for it answer as if the
  harness had none (`packages/shell/src/main/mods/app-channels.ts`).
- The manifest side is `packages/harness-sdk/src/feature-mods.ts`.
- Its test is `packages/shell/test/mods/feature-core-mods.test.ts`.
