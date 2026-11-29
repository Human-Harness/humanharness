# Tools

Tools is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { tools: { "<id>": "./tools/<id>.ts" } }` in its manifest. Tools are the harness's own typed code, which the AI, its screens, a task's pre-steps and job recipes call instead of
doing mechanical work by hand.

Its config is the map of the harness's tools, by id. `{}` declares the mod with no tools. `pre`, `preTokens`,
`expects` and a recipe job's `steps` are refused without it. See `docs/architecture/tools.md`.

## For agents

- `mod.json`: id `tools`, a `main` part only.
- `src/main.ts` runs only with `ctx.app` and registers nothing yet: the feature's code is still the core's, and this
  mod is its switch and its place in the manifest. While the mod is off the core's channels for it answer as if the
  harness had none (`packages/shell/src/main/mods/app-channels.ts`).
- The manifest side is `packages/harness-sdk/src/feature-mods.ts`.
- Its test is `packages/shell/test/mods/feature-core-mods.test.ts`.
