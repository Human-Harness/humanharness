# Authoring a harness

A harness lives in its own repository and depends on `@humanharness/cli` only: until the core is published (plan 4b) that dependency is `link:<core>/packages/cli`. The CLI, `humanharness`, is in `packages/cli`.

## Commands

| Command | What it does |
|---|---|
| `init <dir> [--core <path>] [--id <id>] [--skip-install]` | The core checkout must have run `corepack pnpm install` first. Copies `packages/cli/template/` (the id replaces `example-harness`), writes `package.json` with the `link:` dependency and the `check`, `run` and `dev` scripts, appends the first entry of `HARNESS.md`'s decision log, installs the guide, then runs `corepack pnpm install` and `git init` (`--skip-install` links the CLI directly instead; tests use it). |
| `check [--json]` | Loads the manifest with the SDK and reads `HARNESS.md` (`packages/cli/src/check.ts`). Errors exit with 1. |
| `run <action> … [--mode <id>] [--time <minutes>] [--record [--force]]` | One task against a real engine, with the app's own `TaskManager` and `TurnController` (`packages/cli/src/run.ts`), the terminal as the window, and a usage report at the end. `--record` saves the run as `mock/<action>.json` (`--force` overwrites it). |
| `dev [--engine <id>] [--mock [--keep]] [--build <dir>]` | `check`, then (when the harness declares `tools`) `build`, then the shell's `electron-vite dev` with `HH_HARNESS_DIR` (and `HH_DEV_ENGINE`; `--build` builds into `<dir>` through `HH_OUT_DIR`). When electron-vite can't start, it prints why and exits with 1. `--mock` opens the app with a fake engine replaying `mock/` (see `mock-mode.md`); `--keep` reuses the previous mock session's folders. |
| `build [--harness <dir>]` | Bundles the harness's `tools` into `dist/tools/<id>.js` and `dist/tools.json` (`packages/cli/src/build.ts`, `tool-build.ts`), replacing them only when every tool built; without tools it says so and writes nothing. See Tools below. |
| `measure [--folder <dir>]` | Reads `<folder>/.harness/usage.jsonl` (the current folder by default, which must hold `.harness/`) and prints, per action, the average first-turn tokens of tasks without and with pre-steps, and the average prepared tokens and pre time (`packages/cli/src/measure.ts`). Writes nothing. See Tools below. |
| `tool test [<id>]` | Runs each tool (or `<id>`) on its fixtures, `tools/<id>/fixtures/*.json`, through the app's registry with no network and no keys; exit 1 when a fixture fails (`packages/cli/src/tool-test.ts`). See Tools below. |
| `tool run <id> [--args '<json>'] [--folder <dir>] [--scope <id>] [--yes]` | Runs one tool once, for real, and prints its result and trace (`packages/cli/src/tool-run.ts`). See Tools below. |
| `plugin <command>` | The plugin authoring tools: `init`, `build`, `check`, `record`, `test`, `dev` (see Plugins below). |

`check`, `run`, `dev`, `build` and `tool` work on the current folder, or on `--harness <dir>`. From the core repository: `corepack pnpm humanharness run manifest --harness harnesses/demo`.

## The template and what a harness imports

The template (`packages/cli/template/`) runs as is and is composed of mods: a sample mod `mods/example/` (UI only: `mod.json`, `ui.tsx` with one block `card`, a README) declared in the manifest's `mods` map (`mods: { example: {} }`), and `layouts/main.json`, which puts `example`'s `card` in the header of the core `home` mod's screen, with the task view below. `check` mod-checks every `mods/<id>` (an undeclared folder is a warning, a declared mod with no folder and no core mod is an error) and validates every `layouts/*.json`. Besides: one action (`example`, standard tier, light cost), `ui/App.tsx`, strings in `locales/en.json`, one example tool (`word-count`, with two fixtures; see Tools below) and a `HARNESS.md` that already describes it, so `check` reports nothing (after the tools' note). A harness imports `@humanharness/cli/sdk` (the SDK, `z` included: one zod for the manifest and the SDK) and `@humanharness/cli/ui` (the UI kit and `useTranslation`). The shell's renderer build dedupes React and i18n and may serve a harness folder outside the repository (`packages/shell/electron.vite.config.ts`).

## The guide

`packages/cli/guide/new-harness.md` is one engine-agnostic playbook: ten phases (task, decisions, compose, flow, mechanical work, context, models, permissions and engines, identity, verify), one question at a time, each phase ending with its `HARNESS.md` section and the code updated together. `init` installs it unchanged as `.claude/skills/new-harness/SKILL.md` (Claude Code) and between markers in `AGENTS.md` (Codex) (`packages/cli/src/guide.ts`).

- **Compose** (phase 3, minimal-core 0c2): read the catalog before writing code (the `catalog` tool of `humanharness mcp --harness <dir>`, or the core's mods and `docs/architecture/mods.md` without the server), pick core mods and a layout, `mod_clone`/`layout_clone` and adapt, `mod_new` only for what is missing, declare each mod in the manifest's `mods` (no tool writes the manifest), run `harness_check`, and record each reuse in the Decision log with its reason. See `mods.md` → "Harness mode".
- **Mechanical work** (phase 5, tools slice 5 Decision 13): the flow's moments sorted into code or AI, written as `HARNESS.md`'s "Mechanical work" table (`| Moment | Code or AI | Tool or step | Why |`), then tools, pre-steps, `expects` and job recipes proposed for the code parts, one fixture per tool, `tool test`, and `tool run` only after asking the developer (fetches and commands always run for real; `--yes` for a tool that writes).
- **Lessons** (Decision 14): a `## Lessons` section before Verify, not a phase: English ids, `returns` whenever a step reads a result, no date or counting logic in prompts, one tool per mechanical job, a fixture for every tool before wiring it. A harness that teaches a new lesson adds it there.

## HARNESS.md and check

`HARNESS.md` is the harness's living decision log: Task, Decisions, Flow, Mechanical work, Context, Models, Permissions and engines, Identity, Open questions, Decision log. `check` reads two things from it (`packages/cli/src/harness-md.ts`): the Flow table (`| Action | Tier | Cost | Purpose |`, one row per action plus `(questions)`) and the permission lines (`- edit: none — reason`, `exec`, `web`, `engines: claude, codex`).

- `check` reads nothing from "Mechanical work": an older `HARNESS.md` without it is not an error.
- Errors: `schema` (each zod issue), `i18n` (`locales/en.json`: missing, invalid JSON or not an object; other locale files are a warning; every `t("key")` in `ui/` must exist in it), `brief-missing` (an action's brief, or a mode's that is missing, unreadable or empty, right after the actions'; then a phase's brief that is missing or empty, named by action and phase; a phase without a brief is fine, it only changes the state), `brand` (`brandNames()` in `packages/engines`), `engine-not-allowed` (excluded, unknown, or pending outside development), `harness-md-missing`, `harness-md-mismatch`, for `mock/*.json` recordings `mock-schema`, `mock-action`, `mock-match`, `mock-next`, `mock-choice`, `mock-input`, and for tools `tool-build` (a tool that doesn't build: the in-memory build writes nothing), `tool-uses` (a `toolProblems` line, only when the build passed), `tool-steps` (a `stepProblems` line about an action's `pre` or a phase's `expects`, on `harness.config.ts`, after the `tool-uses` findings and only when the build passed), `tool-fixture` (a fixture that fails or isn't a valid case: `Tool "<id>": fixtures/<file>: <why>`; only `check` runs them, never `dev`) and `mock-step` (a `mock/steps/<job>.json` the AI step can't play, in a harness with tools or recipes).
- Warnings:
  - one per pillar plus resources: `pillar-decisions`, `pillar-flow`, `pillar-context`, `tier-cost`, `permissions-wide`, `open-questions`;
  - for input blocks: `input-hidden` (an input block that isn't visible), `input-form` (a field the core form can't draw, with no component in `ui/`) and `input-choice`. `input-choice` is a choice whose options can't come from the shown data (`inputUi.<field>.optionsFrom` names no list of strings or string enums, or `kind: "choice"` has no options, and the form draws it as text), or `inputUi.<field>.kind` on a field that isn't a string, where it is ignored;
  - for settings: `settings-tokens` (the settings' sentences, at their defaults, would take more than 400 tokens of `AGENTS.md`);
  - for document kinds: `documents-tokens` (the "Document kinds" part would add more than 400 tokens to `AGENTS.md`);
  - for setup steps: `setup-component` (a component step not found in `ui/`), `setup-mock` (an interview's action without a recording, once `mock/` has any) and `setup-context` (an interview's collection without `context`);
  - for jobs: `job-daily-tokens` (a job's `dailyTokens` without `every`, which caps nothing).

## run

Before anything else, `run` checks the engine as the app does before a first turn (`readyEngine`): its legal notice must already be accepted in `~/.humanharness/engines.json`, the file every Human Harness app on the computer shares. `run` never shows or accepts the notice itself; when it is missing, it stops (before running the engine's CLI) and asks the developer to accept it once in the app (`humanharness dev`). Then the engine's official CLI must be installed, current and signed in, or `run` stops with the app's own message. Only then does it make the work folder (a new `hh-run-<id>-*` folder under the OS temp dir unless `--folder` is given) and print it.

At the prompt, a number picks a choice, `a` answers the pending input block (one prompt per field: a choice by number, `pairs` until an empty line, "Skip?" first for a skippable block; a refused answer prints its errors and the prompt comes back), `m <id>` switches modes and `>phase <id>` moves to another part (see below), any other line is a follow-up and `q` closes the task (the closing turn, which asks for the note). Ctrl-C:

- during a turn cancels it, as the app's Stop does (a cancelled first, follow-up or closing turn ends the task without a note);
- while an answer's fields are asked drops that answer ("Answer dropped."); the question stays open and `a` asks it again;
- at the prompt closes the task like `q`;
- at the prompt after a close that was stopped before its turn began leaves without closing (the next `run` in that folder ends the task as unfinished).

Every way out closes the engine's runtime and prints the report; the Ctrl-C listener is removed at the end.

When the task closes, `run` prints the note's path if the closing turn wrote it. A checkpoint writes the same file, so `run` counts writes rather than comparing paths: when only the checkpoint wrote a note, it says that the checkpoint's note stands; when neither did, "No note was saved."

### Modes

`--mode <id>` starts the task in that mode, its brief after the action's; an id that isn't a mode id, or one the action doesn't list, stops the run with exit 2 before the engine or the folder. Without it the task starts as the action's `defaultMode` says, and `"ask"` starts as `"recommend"`, since the terminal can't ask first.

For an action with modes, the prompt line adds `m <mode> to switch mode`, and `m` followed by one mode id is a mode pick (`chooseMode`); any other line, `m tell me more` included, is a follow-up. A refused pick, or the current mode, keeps the choices on screen. A run keeps its tier to the end: a mode that asks for a higher one prints "<label> asks for the <tier> tier; this run is at <tier>. Switching anyway; rerun with --tier <tier> --mode <id> for it." and switches below it. A refusal prints "Not switched (<reason>)" with the action's modes, and the current mode prints "Already in <label>". A starting mode's `minTier` doesn't raise the run's tier either: pass `--tier` for it.

The terminal draws `recommend_mode` as "Recommended mode: <id>", its reasons, the alternatives under "Or:" and "Type m <mode> to pick one.", dropping ids the action doesn't list. Mode settings use the run folder's stored values or their defaults; `--set` doesn't reach them. See `docs/architecture/modes.md`.

### Phases and the time box

`--time <minutes>` starts the task with a time box of that length; one the action doesn't offer stops the run with exit 2 before the engine or the folder. Without it the task takes the action's `default` (none when it is `null`). The minutes are real ones: only the app's test hook and `dev --mock` make them short.

For an action with phases, the prompt line adds `>phase <id> to change part`, and `>phase` followed by one phase id moves the task (`setPhase`); any other line is a follow-up. A refusal prints "Not moved (<reason>)" with the action's parts, the current part "Already in that part.", and `>phase` to the current close part is its Finish: it closes the task like `q`. The terminal prints `— <label> —` before a phase change turn and "Time is almost up" before the wrap-up. After a turn whose agent asked to move without `auto`, it prints the proposal once: "The AI proposes to move to <label>: <reason>. Type >phase <id> to go there.", or, for the close part's own id, "The AI says this part is done: <reason> Type q to finish." The `set_phase` call itself never prints. See `docs/architecture/phases.md`.

### Settings

`--set name=value` (repeatable) stores harness settings in the run folder before the task, as the window would, and `run` prints them (`Settings: name=value, …`). Each value is checked as the typed text first, then as JSON (`4`, `true`). An unknown name, a value its schema refuses, or `--set` on a harness without settings stops the run with exit 2 before the engine or the folder. The run folder is throwaway, so these values are stored without a history commit of their own. Without `--set`, `run` is unchanged. See `docs/architecture/settings.md`.

### Setup steps

`setup` adds the harness's own steps to the setup screen (`docs/architecture/setup.md`): a `form` for a few fields of a one-record collection or some settings, an `interview` when the answers need a conversation (an action whose task fills a one-record collection through the data tools), and a `component` for anything else (the harness's own React step, passed to `HarnessApp setupSteps`). `check` warns with `setup-component`, `setup-mock` (only once `mock/` has recordings) and `setup-context`. A harness with an `interview` step must declare the `setup-interview` core mod (`mods: { "setup-interview": {} }`), or the manifest is refused (`packages/mods/setup-interview/README.md`). `run` skips setup steps, but an interview's action runs as in the app: `run` loads the mod headless, and the mod adds its interview section to the task's first message.

### Profiles

Declare `profiles: { label, fields }` when several people use one install on one computer and each one's work should stay apart (a family, a classroom): each gets a folder of their own inside the app's folder, with their own tasks, notes, data, settings, setup steps and history (`docs/architecture/profiles.md`). It needs a `profile` collection (`single: true`, `scoped: false`, a `name` string); its `context` is how the agent learns who it talks to. It is not a security feature: there is no password, and anyone who uses the computer can open any profile. Adding `profiles` to a harness people already use has no migration yet: their earlier files stay at the folder's root, unread. `check` reports the rules as `schema` findings; `run` works on one folder and reads no registry.

### Linked folders

Declare `linkedFolders` (it needs `scopes`) when a scope's work lives partly outside the person's folder and the folders differ per scope: a project's repositories, a book's manuscript folder. Each key is a kind of folder with a `label`, a `mode` (`read`, or `write` with `permissions.edit: "folder"`), a `history` (`auto` or `own`, git required) and `many`. The person links the folders through the system picker in Scope settings; the harness UI can open that picker with `client.scopes.linkFolder(scope, key)` but can never pass a path. `check` reports the manifest rules as `schema` findings. `run` wires no linked folders: try them in the app (`humanharness dev`). Folders every person shares and the agent never changes stay `folder.references`. See `docs/architecture/hatches.md`.

### A backend

Declare `mods: { backend: { entry: "./backend/index.ts" } }` when the harness UI needs work the window can't do: convert a file, watch a folder, keep a cache. The backend is a Node process of the harness's own (the `backend` core mod, `packages/mods/backend/README.md`):

- **The loop.** Read stdin line by line; each line is one JSON-RPC 2.0 message. The app sends `init` once (`BackendInit`: `folder`, `scopes` with their usable links, `language`, `coreVersion`, `dataDir`, `mock`), then `scopesChanged` with a full `BackendInit` whenever a scope or a link changes, and calls with an `id`. Answer each call with one line `{"jsonrpc":"2.0","id":<same id>,"result":…}` or `…"error":{"code":…,"message":"…"}}`; send events as notifications `{"jsonrpc":"2.0","method":"<event>","params":…}`. The harness UI calls with `client.backend.call(method, params)` (30 s timeout) or `useBackend(client).call`, and listens with `client.backend.on(event, cb)`.
- **Every line carries `"jsonrpc":"2.0"`.** The app drops a line without it, so a call answered that way times out after 30 s; `backend.log` says why.
- **Stdout is protocol only.** A stray `console.log` is a dropped line. Write logs to stderr: they go to `backend.log` in the app's data folder (rotated at 5 MB).
- **Ask the app for nothing.** A request from the backend gets `-32601` "The app takes no requests from a backend". History, notes, data and tasks go through the harness UI and `client`; the backend's own writes in the person's folder show as changes from outside the app.
- **Limits.** Names `^[a-zA-Z][a-zA-Z0-9_.:-]{0,99}$`, lines up to 1 MB, events up to 64 KB and 200 per second (the rest dropped), 64 calls in flight. On quit or a stop it gets SIGTERM, then SIGKILL after 3 s: finish quickly. It restarts after a crash, at most 3 times in 5 minutes; then the person sees a card with Restart.
- **TypeScript.** The backend ships and runs as its uncompiled `.ts`: no compile step, Electron's Node 24 strips the types at load. So: erasable syntax only (no `enum`, `namespace` or parameter properties), and `import type { BackendInit } from "@humanharness/cli/sdk"` only. A value import from the SDK, even of a limit constant, fails at load: the SDK is `.ts` under `node_modules`, where Node strips no types. Plain JavaScript dependencies only: native modules wait for plan 4b.
- **`init.mock`.** In mock mode (`dev --mock`, the e2e tests) the backend runs as usual with `mock: true`: fake anything that would reach the network or the person's tools.
- **`dataDir`** is a folder of its own in the app's data folder, per profile, for caches.

`check` reports the manifest rule as a `schema` finding. `run` starts no backend: try it in the app (`humanharness dev`). There, an edit of the backend's files restarts nothing: reopen the app, or kill the backend's process so the crash restart loads the new file. The demo's `harnesses/demo/backend/index.ts` is a complete one (an `echo` call and a `stream` of `tick` events), and `harnesses/demo/ui/BackendPanel.tsx` is the side panel that calls it with `useBackend`.

### Engine config per scope

Declare `enginePresets: true` (it needs `scopes`) when each scope should give the engine its own instructions, MCP servers, skills or agents: a project's coding rules and its own tools, a course's tutor agent. The files live in the person's folder, `.harness/engine/<scope>/`, written by the harness UI or backend, by an agent, or by hand; nothing reaches the engine until the person approves the scope's config in Scope settings › Engine config, and any change asks again (`docs/architecture/hatches.md`, H3).

- **Files.** `base` (`isolated` or `global`), `instructions.md`, `mcp.json`, `settings.json`, `skills/<name>/SKILL.md`, `agents/<name>.md`, `codex.toml`, and `actions/<action id>/` with `instructions.md`, `mcp.json` and `settings.json` for one action's tasks. Anything else in the folder is refused.
- **What passes.** `mcp.json`: stdio servers (`command`, `args`, `env`), renamed `scope-<name>`; no `url`, no `$`, no credential or loader env names. `settings.json`: `hooks` (command hooks) and `permissions.allow/deny/ask`; `defaultMode` is ignored; allow path rules must stay in the folder or a linked folder; an allow rule for a server's tools must name `mcp__scope-<name>`. Skills: a `description`, no `hooks`. Agents: a `description`; `tools`, `disallowedTools`, `model`, `color`, `skills`, `memory` (`project` or `local`); `permissionMode` ignored; no `hooks` or `mcpServers`. `codex.toml`: the reasoning display keys, `hooks`, and the web keys only with `permissions.web: true`.
- **Never.** Credentials, `env`, `apiKeyHelper`, `additionalDirectories`, providers, Codex profile keys (`model`, effort, compaction), `url` servers. Each is refused naming the file and key, and a config with a refusal can't be approved.
- **Limits.** 256 KB per file, 2 MB with its scripts, 200 files, 4 path parts; no symlinks or hard links.
- **Scripts.** A file a hook or server command names inside the folder or a linked folder joins the hash, so editing it asks for approval again. What it imports, and packages `npx` or `uvx` fetch, are not covered: the screen warns about them. Keep hook commands plain (no `$` other than `$CLAUDE_PROJECT_DIR`, no backquotes, globs or `cd`) or they are refused.
- **Per engine.** Instructions and servers reach every engine; settings, skills and agents only Claude; `codex.toml` only Codex. On Codex the person's own Codex config always applies, `isolated` or not.

`check` reports the manifest rule as a `schema` finding; it doesn't read a scope's engine folder. `run` passes no engine config: try it in the app (`humanharness dev`).

## run's report

Per phase (`run`, `follow-up`, `checkpoint`, `close`; a phase change turn and the wrap-up count as follow-ups here, while `usage.jsonl` keeps their own kinds): turns, input, output, cache read and cache write tokens; the tier, model (asked and reported), effort and cap; the peak context against the cap; and the verdict, "used about N tokens (input+output, uncached)" with the total cache reads and writes printed next to it (not added), then the action's cost hint. The same lines go to `<folder>/.harness/usage.jsonl`, as in the app.

## Keys

Declare `mods.secrets` when the harness's tools need a key the person pastes (an API token). It is the `secrets` core mod, off unless declared (`packages/mods/secrets/README.md`). A `connect` setup step asks for the keys and Settings › Connections lists them; a value never reaches the window or the AI:

```ts
mods: {
  secrets: { keys: [{ id: "jira", label: "Jira API token" }] },
},
setup: [{ id: "jira", kind: "connect", label: "Connect Jira", required: true, secrets: ["jira"] }],
```

A step's optional `test: <toolId>` adds Test connection and needs `mods.tools` too. The old top-level `secrets` key is refused by name.

## Tools

A harness's tools (`packages/mods/tools/README.md`) are files in its own folder, each default-exporting `defineTool` from `@humanharness/cli/tool` (which re-exports `z`), listed in the manifest's `mods.tools` (the `tools` core mod, off unless declared; `{}` turns it on with no tools):

```ts
mods: {
  tools: { "word-count": "./tools/word-count.ts" },
},
```

The old top-level `tools` key is refused by name, and so are `pre`, `expects` and a recipe's `steps` without `mods.tools`. A tool reaches the world only through `ctx` and imports only code that bundles for a browser: a Node built-in fails the build naming it. `humanharness build` writes `dist/tools/` and `dist/tools.json`, which the app reads at start; `dev` builds first, `check` builds in memory and reports `tool-build`, `tool-uses` and `tool-steps`. The app runs whatever `dist/` holds: rebuild after changing a tool (there is no staleness check). Tests rebuild a committed fixture `dist/` in memory to keep it current (`packages/cli/test/fixture-dist.test.ts`).

An action's `pre` steps run its tools when the task starts and put the results in the first message; a phase's `expects` counts the tools the agent didn't call (`packages/mods/tools/README.md`, "Pre-steps", "Expects").

Trying tools in the terminal (tools slice 5; the details are in `packages/mods/tools/README.md`, "Authoring"):

- **Fixtures and `tool test`.** One case per file, `tools/<id>/fixtures/<case>.json`: `args`, `inputs`, `scope`, the `exchanges` its fetches and commands get (the plugin fixture format), the `data` and `files` it starts from, and `expect: { result }` or `{ error }`. A case reaches no network, no command and no key (`fixture-<id>`); data stays in memory and files go to a temp folder. `humanharness tool test [<id>]` runs them, and `check` runs them all (`tool-fixture`).
- **`tool run <id> --args '{…}'`** runs one tool for real: fetches to public hosts only, commands on this computer, the folder `--folder <dir>` (else a new temp folder, kept) and `--scope <id>`. It asks each key the tool declares, hidden (it can't read the app's), and refuses without a terminal. `--yes` is needed for a tool that writes to the folder or its data; fetches and commands always run for real.
- **`run`** runs the pre-steps before the first message and serves the agent's tools, one line per call, the trace in the folder's `.harness/trace/`; it asks the reachable tools' keys at the start. It doesn't check `expects`. **`run --record`** adds the agent's calls to the recording and each tool's replies to `mock/tools/<tool>/`, keys replaced; review them before committing. **`dev --mock`** runs the tools for real on those replies only ("Not recorded: <target>" otherwise) and a recipe's AI step from `mock/steps/<job>.json` (`docs/architecture/mock-mode.md`, "Tools").
- **Not a sandbox.** `tool test`, `tool run`, `check` (when a fixture runs) and `run` run tool code in the CLI's own Node process and say so first: "Note: tool code runs in this Node process, not in the app's sandbox. Run only tools you trust." It is the same trade-off as plugins' (P12 below).

**The template's tool.** `init` gives every harness `tools/word-count.ts` (`agent: "call"`, `uses: { files: "read" }`) with `basic.json` and `outside.json` fixtures, its manifest line and a row in "Mechanical work". So on a fresh harness `check` and `run` print the note, `run` starts the `tools` server, and the agent sees `word-count` in every session (its description costs tokens, and it may call it unprompted). To remove it: delete `tools/`, the tool's line in the manifest's `mods.tools`, the `HARNESS.md` row and `"tools"` in `tsconfig.json`'s `include`.

`humanharness measure` reads the `run` lines and `pre` rows of a folder's `usage.jsonl`. A task's first turn is its first `run` line (input + cache read + cache write); a task with a `pre` row counts as "with"; `run` writes that row too since slice 5. To compare, run the same actions in two fresh folders, one on a build without the pre-steps and one with them, on the same engine and tier, then `humanharness measure --folder <folder>` on each (`packages/mods/tools/README.md`, "Measuring").

### Writing a recipe

A background job can be a recipe (`steps`) instead of a brief (`prompt`): the harness's tools do the work as code, and a model is asked only when a result needs judgment (`docs/architecture/jobs.md`, "Recipes"; the keys in `manifest.md`, "Job recipes").

- **Tools first.** Put everything a rule can decide in tool steps: fetch, filter, count, write. A recipe with no AI step costs 0 tokens and is never paused by a daily cap.
- **One AI step at most**, with a short brief of its own (`ai`), the earlier results it reads (`input`, shown to it as JSON under `## Data`) and a zod `output` it must fill through `step_output`. Keep the output small and plain (no dates or transforms: it must convert to JSON Schema). An invalid output gets one retry; a second fails the run.
- **`when` to skip it.** `{ from: "ci", where: { failed: true } }` runs the AI step only when some item of `ci` has `failed: true`; `{ from: "ci" }` only when `ci` isn't empty. When it doesn't hold, the AI step and every step after it are skipped and the run is `ok`. Name the result fields `when` reads in the `TOOL_ID` shape (lowercase, `failed`, `has-errors`): a camelCase field can't be matched.
- **The post-step applies the judgment.** The first tool step after the AI step reads its `as` through `input` and does what it decided. Only that step may call `ctx.requestAi(data)` to ask for a second look: the AI step runs again with `data` as its only `## Data` part (`### request`), then the post-step again. `maxAi` (1–3, default 1) caps the AI steps of one run; a request past it stops the run as "Needs you" and offers the `onLimit` action.
- **Say what happened.** `ctx.summary("Triaged 3 PRs")` from any step sets the run's line (the last one wins, one line, ≤ 300 characters); without one the line is "N steps · 1 AI step · <tool>: <summary>".
- **Engines and trying it.** AI steps run only with Claude for now: on Codex or OpenCode a recipe with an AI step fails "An AI step runs only with Claude for now". In `dev --mock` the AI step answers from `mock/steps/<job>.json` (`{ "version": 1, "job", "output", "request"? }`, checked by `check` as `mock-step`); without it such a recipe fails there ("The AI step gave no valid output: it was not called"). A recipe without an AI step runs as in the app. The run's tool calls and AI rounds show under "Steps" in the inbox and Settings › Jobs.

## Plugins

A plugin (`docs/architecture/plugins.md`) is authored in a folder of its own, inside a harness (`<harness>/plugins/<id>/`) or anywhere else, with `humanharness plugin <command>` (`packages/cli/src/plugin*.ts`). Every command but `init` works on the plugin in the current folder, or on `--plugin <dir>`. A plugin folder needs no `node_modules`: `build` resolves `@humanharness/plugin-ui`, `@humanharness/harness-sdk` (and its `/plugin-backend` sub-path), React and zod to the CLI's own copies.

The folder:

- `plugin.config.ts`: `export default definePlugin({ … })`, with `import { definePlugin, z } from "@humanharness/harness-sdk"`. It is `plugin.json` with zod where `plugin.json` has JSON Schemas (`data[].schema`, `settings.fields[].schema`, `actions[].vars`); `pluginJson` turns them into allowlisted JSON Schema (`z.toJSONSchema`, draft 2020-12) and checks the result as the app's loader does, so a `.regex()` or a transform fails the build. A field with a default is listed as required in the JSON Schema.
- `backend.ts`: `definePluginBackend({ sources })` from `@humanharness/harness-sdk/plugin-backend` only.
- `panels/<id>.tsx`, one per declared panel, default-exporting a React component built with `@humanharness/plugin-ui`, plus any `.css` it imports; `src/` for shared code; `assets/` for `.svg` and `.png` files.
- `fixtures/<source>/001.json…`: one recorded exchange per file (the format is in `plugins.md`, "Fixture mode").
- `PLUGIN.md`: the plugin's living doc. Sections `## Purpose`, `## Sources` (a table `| Source | Brings | TTL |`, TTL as `300`, `300 s`, `5 min`, `6 h` or `1 d`), `## Rules`, `## Panels`, `## Actions`, `## Permissions` and `## Decision log`. Permission bullets read `- Host: <pattern> — <reason>`, `- Runs: <cmd> <args…> — <reason>`, `- Key: <id> — <reason>` and `- Tasks — <reason>` (`plugin-md.ts`, on `harness-md.ts`'s section and table helpers).
- `dist/`: what the app loads. `build` writes it; commit it with the sources (the root `.gitignore` keeps `harnesses/*/plugins/*/dist/`).

| Command | What it does |
|---|---|
| `init <dir> [--harness <id>] [--name <name>]` | Creates the plugin in a new or empty folder from `packages/cli/plugin-template/` (one source `items` on `api.example.com` with one fixture, a collection, a panel `main`, a chip `count`, an action `summarize`, `PLUGIN.md`, `tsconfig.json`, `README.md`, `.gitignore`). The folder's name is the id; `--harness` defaults to `"*"`, `--name` to one made from the id and refuses brand names. `__ID__`, `__NAME__` and `__HARNESS__` are filled in one pass. A bad `--harness` or `--name` is refused before anything is written; files are written with `wx` and nothing is ever deleted. It appends the first Decision log entry and installs the guide. It doesn't build. A fresh `init` passes `build`, `check` and `test`. |
| `build [--out <dir>]` | `dist/` from the sources (below). Prints the files written. |
| `check [--json] [--harness <dir>] [--no-build]` | Builds (unless `--no-build`), then checks the built `dist/`, the sources and `PLUGIN.md` (below). Exit 1 on any error. `--harness` adds the slot check against that harness's manifest. |
| `record <source> [--yes] [--no-build]` | One real sync of `<source>`, written as its fixtures (below). |
| `test [--source <id>] [--now <iso>] [--json]` | Runs every source (or one) of the built plugin once on its fixtures, with settings at their defaults and each key as `fixture-<id>`. `--now` fixes the date the backend sees. Prints per source the records written by collection (count and the first 3 keys), the attention items, the chips and the log lines. It reads `dist/` and doesn't build. Fixtures are read with the app's own reader (`readPluginFixtures` from `@humanharness/shell/plugins`: same caps, no links or hard links); a skipped file is a `warn:` line in that source's log. Exit 1 when a source fails. |
| `dev --harness <dir> [--live] [--mock]` | Checks (and so builds) the plugin against the harness, then opens it with the harness's `dev`, with the plugin as a dev plugin (`HH_PLUGIN_DIRS`, on, no review) and, unless `--live`, `HH_PLUGIN_FIXTURES=1`. It replaces every inherited `HH_PLUGIN_*`. A check error opens nothing (exit 1). It watches the plugin folder (recursive, ignoring `dist/`, its swap folders, `fixtures/`, `node_modules` and dot-folders) and rebuilds 300 ms after the last change, one build at a time with at most one queued; a failed build keeps the last good `dist/`, and the app reloads the plugin when `dist/` changes. `--live` uses the network and the keys stored in Settings › Plugins and says which hosts it will reach; `--mock` opens the harness in mock mode; the two don't go together. `--harness` is required, and a plugin path holding the path delimiter is refused. |

A bare `humanharness plugin` prints the usage and exits with 2, as does an unknown command.

### build

`buildPlugin` (`plugin-build.ts`) runs esbuild, resolved through the copy `tsx` brings (no direct dependency yet: open question), in memory:

- `plugin.json` from `plugin.config.ts`, bundled for Node into a temp `.mjs` (removed after) and imported: the config runs in the CLI's process (every command that builds, P12 below; the app never runs it).
- `backend.js`: ESM. Each `panels/<id>.tsx` → `panel-<id>.js`, a classic-script IIFE that mounts the default export, `panel-<id>.css` and `panel-<id>.html`. A panel imports only code and `.css`. Top-level await is refused in both ("<file>:<line>: top-level await is not allowed: do the work inside a function").
- `assets/`: flat, `.svg` and `.png` only, names of 1–64 letters, digits, `_` or `-`; checked with `lstat`.
- Output is location-independent and deterministic: `NODE_ENV` is `"production"`, `minifyWhitespace` drops path comments, the plugin's own files load as `hh-plugin:<path from the plugin folder>`, and an import outside both the plugin folder and the toolchain is refused, so no machine path (or user name) ends up in a bundle. Two builds give the same bytes.
- The result is written to `<out>.tmp-<hex>` and swapped in through `<out>.old-<hex>`, so a failed build leaves the old `dist/` as it was. `--out` may not be the plugin folder or a folder holding it, and a non-empty folder without a `plugin.json` (not a previous build) is refused.

### check

`checkPlugin` (`plugin-check.ts`) reports findings as `severity rule file:line message`, or as JSON with `--json`. The source scans read `backend.ts`, `panels/**` and `src/**` (`.ts`, `.tsx`, `.js`) with fixed regexes; a URL built from parts isn't seen, and the broker stays the real enforcement.

- Errors: `schema` (`dist/plugin.json` missing, not JSON or refused by the loader's checks; a failed build), `api-version`, `host-undeclared` (a literal `https?://host[:port]` the declared hosts don't cover; `www.w3.org`, the SVG namespace, is skipped), `exec-undeclared` (`exec("cmd")`), `secret-undeclared` (`{{secret:<id>}}`), `slot-unknown` (with `--harness`: a panel or chip naming a slot the harness doesn't have with that kind; the message says where it will go instead), `fixtures-missing` (a source with no fixture), `plugin-md-mismatch` (`PLUGIN.md` missing, no Sources table, Sources ids or TTLs that differ from the manifest, or permission bullets that aren't exactly the declared hosts, commands, keys and tasks), `prompt-placeholder` (a `{{name}}` that isn't a declared var, or a required var without a default that the prompt never uses), `brand` (the plugin's name names a provider or model, as a whole word: `findBrand`, the harness check's rule).
- Warnings: `exec-wide` (`args: ["*"]`), `exec-writes` (a method other than GET or HEAD, or a writing verb such as `post`, `delete`, `merge`), `hosts-wildcard`, `sync-heavy` (a TTL under 60 s), `host-local` (`localhost`, a name under it, or an IP literal, declared or in a URL, IPv6 included: the broker refuses them), `http-url` (an `http://` URL: the broker fetches https only).
- `hosts-wildcard` can't fire today: the schema already refuses `*.<one label>`, so `check` reports that as `schema` (see `plugins.md`, Known gaps).

### record

`record <source>` builds (unless `--no-build`), then runs one real sync of that source with the live network (global `fetch`, commands found on `PATH` only, never a path), the shell's own broker (`@humanharness/shell/plugins`, with its public-address host check) and a temp data folder.

- With declared keys it refuses to run outside a terminal. It asks each key the backend names, and any other the broker asks for during the run, with the input hidden, and holds them for that run only.
- Before writing, every exchange goes through `stripSecrets`: each key's raw, URL-encoded, form, base64 and JSON-escaped forms become `{{secret:<id>}}`; a Basic `user:key` credential is stripped whole; `set-cookie` is never recorded and oversized headers are dropped. An exchange that still holds a key in a form `holdsSecret` decodes means nothing is written and exit 1. Responses are capped at 10 MB.
- No requests: nothing written, exit 0. More than 200 exchanges (the app's per-source cap): nothing written, exit 1. Old fixtures of that source are deleted first, after asking (`--yes` doesn't ask; "n" writes nothing, exit 1). Files are `fixtures/<source>/001.json`…, created exclusively.
- What it prints (failures, log lines, a leaking URL) passes `hideSecrets` first. It ends by asking to read the fixtures before committing them: hex, double-encoded, compressed, split or case-changed keys aren't seen.

### Plugin code on the author's machine (P12)

Every command that builds runs the plugin's `plugin.config.ts` in the author's Node process: `build`, `check` (unless `--no-build`), `record` (unless `--no-build`), `dev`'s first check and every `dev` rebuild. `test` and `record` also run the bundled backend, through `esbuild.transform` into an IIFE in a `vm` context with a few host-realm globals and part 1's broker. **Node's `vm` is not a sandbox**: a host-realm value leads back to `process`, so the code can do anything the author's user can, and under `record` it can read the keys typed in the terminal.

- The note ("Note: plugin code runs in this Node process, not in the app's sandbox. Run only plugins you trust.") comes before any plugin code runs: from `test` (on stderr with `--json`), from `record` before its build (a plugin that asks for keys then adds that it can read them, before the first prompt), from `check` when it builds (on stderr with `--json`; none with `--no-build`) and from `dev` before its first check, adding that every rebuild runs `plugin.config.ts` too. `build` prints no note: it is the command that runs the config by name.
- A source's synchronous part runs under the run limit (2 minutes), so an endless loop before its first `await` is stopped; one that starts after an `await` can't be stopped in this process (`plugins.md`, Known gaps).
- `test` and `record` end the process once they have printed (`exitsWhenDone` in `main.ts`), so a timer or request the plugin left behind doesn't keep the command alive.

In the app, plugin code only ever runs in the sandboxed backend window and panel frames.

### The guide

`packages/cli/guide/new-plugin.md` is the `/new-plugin` playbook in the spec's 7 phases, one question at a time, each ending with its `PLUGIN.md` section and the code updated together. `init` installs it in the plugin folder, unchanged, as `.claude/skills/new-plugin/SKILL.md` (Claude Code) and between `<!-- humanharness:plugin-guide:start -->` and `<!-- humanharness:plugin-guide:end -->` in `AGENTS.md` (Codex) (`pluginSkillFile`, `pluginAgentsFile`, `pluginGuideSection` in `guide.ts`); the harness guide's functions are unchanged. Its Verify phase runs `record`, then `check` and `test`. The agent never runs `record` with a key and never asks for one: the developer runs it in their own terminal. Fixtures written by hand, when the service isn't reachable yet, leave Verify open with a Decision log item until `record` runs.

The demo's `harnesses/demo/plugins/on-this-day/` is a complete example: one source with a hand-made fixture of 25 synthetic events, a panel, a chip, round-anniversary attention items that open the panel on the event, and an "Explain this event" action (light tier, app-wide).

## Compliance

The CLI never reads `~/.claude`, `~/.codex` or `~/.gemini` and never handles credentials: `run` reads only the shared `~/.humanharness/engines.json` (for the notice), checks the engine only through its official CLI (`detectEngine`, as the app does) and stops with the app's own message when it isn't installed, current or signed in.
