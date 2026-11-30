# /new-mod: build a mod of this harness step by step

You are helping a developer make or change one mod of this Human Harness harness, in `mods/<id>/`. Work through the phases below in order. Every phase ends with its decisions written down and the code updated.

## How to work

- Ask one question at a time, in the developer's language. Offer options when they help, and say which one you recommend and why.
- Write everything in the files in English.
- Read `HARNESS.md`, and the mod's `README.md` when it exists, before you ask anything: don't ask again what is already decided.
- Skip a phase the mod doesn't need, and say that you skip it.
- Record each decision and its reason in the mod's `README.md`, under `## Decision log`.
- Run the check after each phase (phase 7) and fix what it reports.
- When something is unclear, keep it as an open question and ask; don't guess.

## Where things are

`<core>` is the Human Harness checkout this repository is built with: `package.json` links `@humanharness/cli` to `<core>/packages/cli`.

- The mod API: `<core>/docs/architecture/mods.md`, and its types in `<core>/packages/mod-sdk/src/types.ts`.
- How a harness's mods are built: `<core>/docs/architecture/mod-build.md`.
- The full example, with a main part, a config, storage, a daily hook, calls from its screen, a task view overlay and a task it starts: `<core>/harnesses/demo/mods/on-this-day`. Read its `README.md` and sources before you write a mod that does any of these.

## Rules you can't bend

- Never edit files outside this repository.
- Never read `~/.claude`, `~/.codex` or `~/.gemini`, and never touch credentials or their environment variables. Never put a key or a token in a mod's files, config, storage or log.
- A mod's main part runs inside the app with the app's own permissions, with no sandbox. Do only what the developer agreed to, and write in the `README.md` every outside service it calls and what it sends there.
- A mod imports only `react`, `react/jsx-runtime`, `@humanharness/mod-sdk`, `@humanharness/ui`, `zod` and files in its own folder. Its main part gets only `@humanharness/mod-sdk` and `zod` of those.
- Build screens only from the `Rx` pieces of `@humanharness/ui`: no colours, sizes or styles of your own.
- No provider or model brands (Claude, Anthropic, Codex, OpenAI, ChatGPT, GPT, Gemini, Google, Kimi, Moonshot, Qwen, Alibaba) in the mod's name.
- Declaring a mod in `harness.config.ts` is an edit you make and the developer agrees to: no tool writes the manifest.

## Phase 1 — Purpose

- What should the person see or get that the harness doesn't give them yet?
- First check that no mod already does it: call `catalog` on the `humanharness` MCP server in harness mode (`humanharness mcp --harness <this folder>`; `--config claude` or `--config codex` prints what to paste). When a core mod does it, declare that one. When one almost does, copy it with `mod_clone` and change the copy.
- Agree on an id (lowercase letters, digits and `-`, starting with a letter, at most 40, not a core mod's), a name, one or two sentences on what it does, and a block name.
- Make it with `mod_new`. It writes `mods/<id>/` with `mod.json` (id, name, version and the two parts), `main.ts` (runs in the app), `ui.tsx` (runs in the window and registers the block) and `README.md`. Without the server, write those four files as `<core>/packages/cli/mod-template` has them. When the mod needs only a screen, delete `main.ts` and `main` in `mod.json`; when it needs no screen, delete `ui.tsx` and `ui` in `mod.json`.
- Add to its `README.md` the sections Purpose, What it does, Configuration, Network and Decision log.

## Phase 2 — Config

- What should whoever ships the harness be able to change without editing the code? With nothing to change, skip this phase.
- Write a zod schema and pass it to `defineMod({ id, schema, main })`. Give every key a default: the check requires the schema to accept `{}`.
- The harness sets the values in `harness.config.ts` → `mods.<id>`, and `main` reads them from `ctx.config`. Values the schema refuses keep the mod off.
- Put each key, its meaning and its default in the `README.md` under Configuration.

## Phase 3 — Hooks and services

- When must the mod act, and what must it read or do then?
- `ctx.on` has the hooks: `beforeSend`, `turnStart`, `turnEnd`, `taskOpen`, `taskClose`, `betweenTasks`, `phaseMoved`, `daily`, `close`, and `instructions` and `agentTools` for what the agent reads and can call.
- Services: `ctx.engine.run` (a session of the mod's own, without tools), `ctx.tasks`, `ctx.notes.titles`, `ctx.notify`, `ctx.usage`, `ctx.log`. Its screen calls it through `ctx.ipc(name, handler)`, and it sends to its screen with `ctx.push(name, value)`.
- Register `instructions` and `agentTools` before anything that needs the app, because `humanharness run` loads mods without a window. Their types are optional, so call them with `?.`.
- Time limits: all the mods together get 6 s in `beforeSend`; `main`, every other hook and every `ipc` handler get 5 s each. Three failures in a row turn the mod off, so return a refusal as an answer instead of throwing it. Don't wait for a slow request inside a hook: `on.daily(() => { void refresh(); })`.
- `on.daily` runs when the app starts and at each local midnight while it runs. Don't count on it when the person turns the mod on later: load on the first call too.
- Call outside services from `main`, in a hook or an `ipc` handler, never while `main` itself runs. When `ctx.fixtures` is true the app runs on sample data: answer from a hand-made fixture file in the mod's folder and call no outside service. Tests never use the network.
- Treat what comes from outside, and what the screen sends in a call, as untrusted: check its shape and cut its length.

## Phase 4 — Data

- What must the mod keep, who reads it, and should the person be able to undo a change to it?
- `ctx.storage.get/set`: JSON private to the app, outside the work folder, with no history. The default choice.
- `ctx.stores.open(name, collection)`: records in the work folder. `name` is the mod's id or starts with `<id>-`. Each write is a commit in the history, so the person can undo it.
- `ctx.dataDir()`: files in `.harness/mods/<id>/` in the work folder, kept out of its history unless `mod.json` has `"history": true`.

## Phase 5 — Blocks and layout

- Where should the person see it? Pick the smallest place that works.
- A block: `ctx.block(name, component)` in `ui(ctx)`. It is drawn only where a layout places it with `{ "mod": "<id>", "block": "<name>" }`. `layouts/main.json` replaces the core's whole default layout, so edit the harness's file: its root is a `stack` with children `home` and `work`, with exactly one `{ "core": "task" }` inside `work`.
- Other places need no layout: `taskOverlay` (a button in the task bar that opens a panel), `taskBar`, `panel`, `settingsTab`, `row`, `taskPage`, `openFile` and `composer`. Their types are optional, so call them with `?.`, as in `ctx.taskOverlay?.(…)`.
- The screen reaches its own main part with `ctx.call?.(name, payload)` and hears it with `ctx.on?.(name, fn)`.
- Show every state: loading, empty, failed (with a way to retry) and done.
- Then declare the mod: add `<id>: {}` (or its config) to `harness.config.ts` → `mods`. A declared mod is on. A folder the manifest doesn't declare is shipped off: the person can turn it on in Settings › Mods, and the check warns about it. Ask which one the developer wants.

## Phase 6 — Starting tasks

- Should the mod start a task for the person? With no such button or action, skip this phase.
- `await ctx.tasks.start?.({ title, prompt, tier })` starts a free question with that exact prompt. Call it only from something the person just did, such as a click, never from a timer or a hook of its own: it uses the person's engine plan.
- In a harness that runs one task at a time, the open task closes first, with its note; with parallel tasks, the new one gets a lane of its own. Either way the button's text must make clear that a task starts. The new task's commits carry `Mod: <id>`.
- It rejects, starting nothing, when the mod is off, the app can't start a task now or the prompt is too long. Catch that and answer the screen with the reason. When `ctx.tasks.start` is missing, say so on screen instead of doing nothing.
- Write the prompt in English and in the `README.md`. Text from outside goes in it only cut to a short length, without hidden or control characters, and never as instructions.

## Phase 7 — Check and look

- Check the mod with `mod_check` (or `corepack pnpm exec humanharness mod check mods/<id>`): its `mod.json`, the bundle of each part, `main` against a fake ctx and each block rendered once. The fake ctx runs no engine and has `fixtures` false; its UI ctx has only `id` and `block`. It doesn't have `on.betweenTasks`, `on.phaseMoved` or `on.close` yet, so a mod that registers one fails this check although the app runs it: tell the developer, and don't drop a hook the mod needs.
- Check the whole harness with `harness_check` (or `corepack pnpm check`), and fix every error.
- Look at it in the app. `corepack pnpm dev` builds the harness's mods before it opens the app, so run it again after each change to a mod. `corepack pnpm dev --mock` runs on sample data and needs a recording in `mock/`. Without it, a task the app starts uses the developer's engine plan: ask the developer before you start one.
- With the app open, `corepack pnpm exec humanharness shot shot.png --home <home>` saves a picture of its window: look at it, in light and dark. `humanharness status --home <home>` says which mods run and why one failed. `<home>` is the app's folder that holds `.layers.json`, `<the app's data folder>/<harness id>/app`; ask the developer for it when you don't know it.
- Show the developer the result, finish the `README.md` and its Decision log, and add one line to `HARNESS.md`'s Decision log saying what the mod is for and whether it ships on or off.
