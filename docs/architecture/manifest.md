# The manifest

A harness is a folder whose `harness.config.ts` default-exports `defineHarness({...})` from `@humanharness/harness-sdk`. `defineHarness` validates the object with zod and fills the defaults; `loadHarness` imports it from plain Node (so the manifest holds no React), records the harness folder as `root` and checks every action's, mode's and phase's brief.

A harness in its own repository imports the same functions from `@humanharness/cli/sdk`, its only dependency (see `authoring.md`); harnesses inside this repository, like the demo, import `@humanharness/harness-sdk` directly.

## What each field does

Every text in the manifest is one English string.

| Field | What the core does with it |
|---|---|
| `id`, `name`, `tagline`, `logo` | The app's name and data folder, the Home screen |
| `author`, `donate` | Settings → About |
| `release` | Optional boolean. `true` marks an official harness the release workflow publishes on a `v*` tag; absent, it is never published (the demo has none) |
| `tone` | One English line on how the translated screens should sound; the app ships in English and will translate (plan 5b) on the person's engine |
| `engines` | Engines the harness was tested with; `availableEngines` in `packages/engines` keeps the ones whose legal status allows it |
| `folder.suggested`, `folder.seed` | Where the person's work lives; the seed is copied there when the folder is empty (`prepareFolder`) |
| `folder.references` | Folders the agent may read but never change; `"app-source"` is the repository the app runs from, in development only. They give file access only: nothing in their `.claude/` (skills, commands, agents) is loaded (`docs/architecture/engines.md`) |
| `instructions` | The base `AGENTS.md`; the core appends a managed section (`writeInstructions`) |
| `permissions` | `edit` (`folder` or `none`), `exec`, `web`: turned into Claude's allowed and denied tools and into Codex's permission answers. Optional `subagents` (boolean): on Claude, `Task` and `Agent` are in `--disallowedTools` unless it is `true` (or the scope's engine preset ships `agentsFile`); absent means denied, and a job's `permissions.subagents` may only turn it off. Codex and OpenCode don't read it yet. `edit: "folder"` also turns on document reviews (`packages/mods/documents/README.md`) |
| `blocks` | `defineBlock({ description, visible, schema, example })`: one MCP tool per block, served by the `ui` server |
| `actions` | Tasks: `label`, optional `description`, `prompt` (the brief that opens the task's session), `cost` (`light`, `medium`, `heavy`), optional `modes` and `defaultMode` (`docs/architecture/modes.md`), optional `phases` and `timeBox` (`docs/architecture/phases.md`), and optional `pre` and `preTokens` (tool steps run when the task starts; `packages/mods/tools/README.md`) |
| `path` | The optional guided order of action ids (the "Recorrido") |
| `mcp` | Extra MCP servers (files in the harness folder) the agent gets next to `ui` and `data` |
| `scopes` | Optional. The label and plural of the harness's unit of work (a topic, a project); actions may set `scope: "none"` to run app-wide (`docs/architecture/data.md`) |
| `data` | Optional. Collections of records with a schema, key, agent permission, context budget and rules (`docs/architecture/data.md`) |
| `settings` | Optional. Knobs the person sets in a Settings tab of the harness's own; their sentences go into `AGENTS.md` (`docs/architecture/settings.md`) |
| `modes` | Optional. Ways the AI works inside a task: `label`, `description`, `brief`, `minTier`, a `recommend` hint only the agent reads, and mode settings (`docs/architecture/modes.md`) |
| `setup` | Optional. The harness's own setup steps, after the folder and the engine: a form, an interview, a component or a connect step (`docs/architecture/setup.md`) |
| `material` | Optional. The person's own files (PDF, Word, spreadsheets, slides, ebooks, web pages, text), cut into fragments a task fetches on demand: the families it `accepts`, the `sheet` sections, `fragmentKinds`, the `items` collection fragments link to, `grounding`, the index `budget` and per-stage `tiers` (`docs/architecture/material.md`) |
| `profiles` | Optional. Several people on one install, each with a folder of their own: `label` (what to call one, "student") and `fields` (the `profile` collection's fields the add and edit form asks for, `name` first) (`docs/architecture/profiles.md`) |
| `mods` | Optional. The mods this harness turns on, by id: its own in `mods/<id>/`, or a core mod. Each value is that mod's config. `mods.sidekick` gives the prompt coach (`{}` for the defaults): its `default` state, `tips`, the pre-send mode per action, `checks`, and the harness's `places` and `presets` (below; `packages/mods/sidekick/README.md`) |
| `plugins` | Optional. Whether the harness takes plugins: `bundled` (ids under `<harness>/plugins/<id>/dist/`), `on` (bundled ones that start on, without a review) and `local` (the person may add plugins from a folder; default `false`). Absent, or with no bundled plugin and `local: false`, nothing of plugins runs (`docs/architecture/plugins.md`) |
| `parallel` | Optional. Suggested caps on turns running at once, `{ tasks, jobs }`, each an integer 1–8, default 1 (strict: a typo is refused). Declared, the app keeps several tasks open, each with its own chat and session, and queues turns past the cap; absent, the app runs one task at a time as before. The person can change the caps in Settings › General (`docs/architecture/parallel.md`) |
| `jobs` | Optional. Background jobs by id: `label`, `prompt` (the brief) or `steps` (a recipe: tool steps and at most one AI step, with `maxAi` and `onLimit`; below), `tier` (default `light`), `on` (`start`, `manual`, `afterTask`, `every`), `scope` (`none`, `each`, `trigger`), `dailyTokens` (required with `every` for a job that uses AI) and, for a prompt job, `permissions` that only narrow the harness's. Each run has no chat and can't ask the person; a prompt job's ends with `job_result`. Without `parallel` the app keeps one task at a time and runs the jobs beside it (`docs/architecture/jobs.md`) |
| `inbox` | Optional; matters only with `parallel`. `false` hides the core inbox and its button; `client.tasks` stays for the harness's own panel. Top level, since `ui` is the custom UI path (`docs/architecture/parallel.md`) |
| `linkedFolders` | Optional; needs `scopes`. Kinds of folders outside the work folder a scope may link, by key: `label`, `mode` (`read` or `write`), `history` (`auto`: tracked by the core unless it has git; `own`: must be a git repository) and `many`. The person links each folder through the system picker in Scope settings; the agent of a task in that scope gets file access to it. Absent or empty, nothing of it runs (`docs/architecture/hatches.md`) |
| `mods.backend` | Optional (a core mod's config, under `mods`, strict `{ entry }`). `entry`: a relative path to the harness's own Node process (`.ts`, `.mts`, `.js` or `.mjs`; a `.ts` one uses erasable syntax only). Main launches it after setup on the MCP servers' launcher, with the harness folder as cwd, sends it `init`, and the harness UI talks to it with `client.backend` (JSON-RPC 2.0 over stdio). It restarts after a crash (3 times in 5 minutes, then a card with Restart) and stops on quit and around a folder move or profile switch. Absent, nothing of it runs. The old top-level `backend` key is refused by name (`packages/mods/backend/README.md`) |
| `enginePresets` | Optional, `true` only; needs `scopes`. Each scope may carry its own engine config in `.harness/engine/<scope>/` (instructions, MCP servers, Claude settings, skills and agents, `codex.toml`, layers per action). The person approves it by hash in Scope settings; until then new tasks start without it. Absent, `.harness/engine/` is never read (`docs/architecture/hatches.md`, H3) |
| `mods.secrets` | Optional (a core mod's config, under `mods`, strict `{ keys }`). `keys` the person pastes for the harness (an API token): 1 to 10 `{ id, label, help? }`. A `connect` setup step asks for them and Settings › Connections lists them; a value never reaches the window. Absent, there is no Connections tab, no channel and no key folder of the harness. The old top-level `secrets` key is refused by name (`packages/mods/secrets/README.md`; the key store is `docs/architecture/secrets.md`) |
| `mods.tools` | Optional (a core mod's config, under `mods`; `{}` is the mod with no tools). The harness's typed tools: id → a `./` tool file (`.ts`, `.mts`, `.js` or `.mjs`) that default-exports `defineTool({ description, params, returns?, agent?, uses?, timeout?, summary?, run })`, at most 50. `humanharness build` bundles them into `dist/tools/` and `dist/tools.json`; the app runs them in one sandboxed window, the agent calls the `agent: "call"` ones through the core `tools` MCP server and the harness UI through `client.tools`. A connect step's `test` names one. Absent, nothing of tools runs. The old top-level `tools` key is refused by name (`packages/mods/tools/README.md`) |
| `slots` | Optional. Places of the harness's own screen where plugin panels or chips go, next to the core's `plugins` and `chips` slots (below; `docs/architecture/plugins.md`) |
| `mods["context-panel"]` | Optional (a mod's config, under `mods`). `pinnedTokens` (an integer from 0 to 50,000, 3,000 when `context` is given without it): the harness's suggestion for the pinned files budget, the tokens of pinned text a new task gets whole. The person's Settings › Models value wins; without either, 3,000 (`packages/mods/context-panel/README.md`, `settings.md`). The old top-level `context` key is refused by name. Absent, nothing changes |
| `mods["documents"]` | Optional (a mod's config, under `mods`). `kinds`: the kinds of documents the agent writes, each with its `##` sections and an optional `reviewTier`; `AGENTS.md` lists them and the reader checks them, only warning (`packages/mods/documents/README.md`). The bare `{}` only declares the mod. The old top-level `documents` key is refused by name. Absent, only the base writing guide |

### Phases and the time box

An action may split into ordered parts inside one task and one session, and offer lengths the person picks at the start (`docs/architecture/phases.md`). From the `tutor` test fixture (`packages/fake-agent/fixtures/phases-harness`):

```ts
session: {
  label: "Session",
  prompt: "./agent/tasks/session.md",
  cost: "light",
  modes: ["socratic", "feynman"],
  defaultMode: "socratic",
  phases: [
    { id: "warmup", label: "Warm-up", brief: "./agent/phases/warmup.md", auto: true, modes: "none" },
    { id: "main", label: "Main block", brief: "./agent/phases/main.md" },
    { id: "close", label: "Close", brief: "./agent/phases/close.md", close: true, modes: "none" },
  ],
  timeBox: { options: [15, 30, 45], default: null, wrapUpAt: 0.85 },
},
```

- `phases`: 1 to 12. Each has an `id` (the action id pattern), a `label` (≤ 80), an optional `brief` file (filled with `{{language}}`, `{{phase}}`, `{{previousPhase}}`, `{{timeLeft}}`), `auto` (the agent may move on alone), `modes` (`"any"`, `"none"` or a list of the action's modes) `close: true` (the part that ends with the core closing turn) and `approve` (a glob of `.md` paths in the folder, such as `specs/*.md`: approving a matching document moves the waiting task to the next part; `packages/mods/documents/README.md`).
- `timeBox`: `options` (1 to 6 whole minutes, 1–240), `default` (one of them, or `null` for no limit; absent is `null`), `wrapUpAt` (optional, `0 < x ≤ 1`). It works with or without phases.

### Pre-steps and expects

With `mods.tools`, an action may run tool steps when its task starts, and a phase may name the tools its agent should call (`packages/mods/tools/README.md`, "Pre-steps" and "Expects"). From the `toolbox` test fixture (`packages/fake-agent/fixtures/tools-harness`):

```ts
study: {
  label: "Study",
  prompt: "./agent/tasks/study.md",
  cost: "light",
  pre: [
    { tool: "due-today", as: "today" },
    { tool: "pick-two", input: ["today"], as: "warmup" },
  ],
  phases: [
    { id: "main", label: "Main", brief: "./agent/phases/main.md", auto: true },
    { id: "close", label: "Close", brief: "./agent/phases/close.md", close: true, expects: ["count-notes"] },
  ],
},
```

- `pre`: 1 to 10 steps, strict objects: `tool`, `args?`, `input?` (1 to 10 earlier `as` names, the tool's `ctx.inputs`), `forEach?` (an earlier `as` holding an array), `as?` (unique within the action) and `required?` (`true`: the task doesn't start when the step fails). The results go into the first message under `## Prepared data`.
- `preTokens`: an integer 500–20,000, the cap on that section; 4000 when absent. Only with `pre`.
- A phase's `expects`: 1 to 10 tool ids; each one the agent didn't call by the time the task leaves the part is counted (`docs/architecture/phases.md`).
- A manifest without them parses to the same object as before (D0).

### Job recipes

With `mods.tools`, a job may declare `steps` instead of `prompt` (`docs/architecture/jobs.md`, "Recipes"):

```ts
sync: {
  label: "Sync",
  on: { manual: true },
  steps: [
    { tool: "open-prs", as: "prs" },
    { tool: "pr-ci", forEach: "prs", as: "ci" },
    { ai: "./jobs/classify-ci.md", input: ["ci"], when: { from: "ci", where: { failed: true } },
      output: z.object({ ids: z.array(z.string()), again: z.boolean() }), as: "triage" },
    { tool: "apply-triage", input: ["triage"] },
  ],
  maxAi: 2,
  onLimit: "review-ci",
},
```

- `steps`: 1 to 20. A tool step is a pre-step without `required` (`tool`, `args?`, `input?`, `forEach?`, `as?`). The AI step, at most one: `ai` (a brief in the harness folder), `input` (1 to 10 earlier `as` names), `output` (a zod object that converts to JSON Schema), `when?`, `tier?` (default `light`), `as?`.
- `when`: `{ from }` (that earlier result exists and isn't empty) or `{ from, where }` (it is a list with an item whose fields equal every value; 1 to 10 fields, each a string ≤ 200, a number, a boolean or null). `from` and every `where` field name must match `TOOL_ID`, so they are lowercase: a camelCase result field can't be matched.
- `maxAi`: 1 to 3, default 1, the AI steps one run may run. `onLimit`: an action id, offered when a run stops at `maxAi`. Both only with an AI step.
- A recipe has no `permissions`; `dailyTokens` is needed with `every` only when it has an AI step.
- A manifest whose jobs all declare `prompt` parses to the same object as before (D0).

### Sidekick places and presets

Two optional lists in `mods.sidekick` (`sidekickSchema` in `packages/mods/sidekick/src/schema.ts`). From a manifest:

```ts
mods: {
  sidekick: {
    default: "off",
    places: [{ id: "summary", label: "Summary", description: "The session summary the harness shows at the end." }],
    presets: [
      { name: "Guard", mark: "guardian", personality: "Calm and brief.", purposes: [{ id: "process-guard" }] },
      { name: "Reader", mark: "mentor", personality: "", purposes: [{ id: "custom", text: "Point out what the summary leaves out.", moments: ["place:summary"] }] },
    ],
  },
},
```

- `places[]`: at most 12. `id` (`^[a-z][a-z0-9_-]{0,63}$`, unique), `label` (≤ 40), `description` (≤ 300): a part of the harness's screen where its UI can ask a sidekick about some content with `client.sidekick.ask(id, content)` and show the short free-text answer.
- `presets[]`: at most 8 ready-made sidekicks the person is offered in Settings and may add. `name` (≤ 40, unique: adopting one finds it by name), `mark` (an icon name from `SIDEKICK_MARKS`), `personality` (≤ 1,500, may be empty), `purposes` (1–6): `{ id: "prompt-coach" | "focus" | "process-guard" | "mentor" | "daily-summary" }` or `{ id: "custom", text (≤ 600), moments (1–7) }`. A moment is `pre-send`, `after-reply`, `heads-up`, `before-approve`, `phase-change`, `daily` or `place:<id>`.
- A manifest without them parses to the same object as before (D0).

### Plugins and slots

`plugins` says whether the harness takes plugins; `slots` adds places for them on the harness's own screen. From a manifest:

```ts
plugins: { bundled: ["on-this-day"], on: [], local: true },
slots: [
  { id: "status-bar", label: "Status bar", kind: "chip" },
  { id: "board", label: "Board", kind: "panel" },
],
```

- `plugins.bundled`: plugin ids under `<harness>/plugins/<id>/dist/`. `plugins.on`: bundled ones that start on without a review (the demo leaves it empty, so `on-this-day` starts off). `plugins.local`: the person may add plugins from a folder (default `false`).
- `slots[]`: at most 10. `id` (`^[a-z][a-z0-9-]{0,39}$`, unique, never the core's `plugins` or `chips`), `label` (≤ 40, no hidden characters), `kind` (`panel` or `chip`).
- The core's two slots always exist: `plugins` is the Plugins section of the side panel, `chips` sits in the top bar after the usage meter. A plugin's panel or chip that names no slot, an undeclared one or one of the other kind goes to the core's slot of its kind.
- The harness draws its own slots with `<PluginSlot id="board" />` from `@humanharness/ui`, in the UI it passes as `renderSide`. A slot it declares but never mounts shows nothing, and `humanharness plugin check` can't tell.
- A manifest without `slots` parses to the same object as before (D0).

### Document kinds

Every harness's agent gets a "Writing for the reader" guide in `AGENTS.md`. A harness may also declare the kinds of documents its agent writes, each with a template of `##` sections (`packages/mods/documents/README.md`). It is the documents mod's config, under `mods.documents`; its schema is the mod's (`packages/mods/documents/src/schema.ts`). The bare `documents: {}` there only declares the mod. From the spec:

```ts
mods: {
  documents: {
    kinds: {
      adr: {
        when: "A decision with real alternatives.",
        sections: ["Status", "Context", "Decision", "Alternatives considered", "Consequences"],
        status: ["proposed", "accepted", "superseded"],
      },
      analysis: {
        when: "Exploring options before deciding.",
        sections: ["Context", "Options", "Comparison", "Recommendation", "Risks"],
      },
    },
  },
}
```

- `kinds` keys are ids matching `/^[a-z][a-z0-9-]*$/` (`DOCUMENT_KIND_ID`). With `kinds: {}` `AGENTS.md` gets no "Document kinds" part and nothing is checked.
- `when`: one sentence, 1 to 300 characters.
- `sections`: 1 to 20 `##` headings in order, each 1 to 120 characters (trimmed).
- `status` (optional): 1 to 10 values a document's front-matter `status` may take, each 1 to 40 characters.
- `reviewTier` (optional): `light`, `standard` or `deep`, the tier of a core "Review <title>" task that a review round of this kind of document starts; `standard` when absent (`packages/mods/documents/README.md`).

The harness's screen is `ui/App.tsx`: the shell build (`packages/shell/electron.vite.config.ts`) bundles it from the harness folder.

## Checks

- Block and action names follow fixed patterns. `choices`, `save_note`, `annotate`, `recommend_mode` and `set_phase` are reserved: every harness gets the first two as core blocks, a harness with input blocks gets `annotate`, a harness with modes gets `recommend_mode` and a harness where some action has phases gets `set_phase` (`allBlocks`). `ask_in_document`, `reply_to_comment` and `read_review` are reserved too: they are the agent's review tools on the `ui` server (`packages/mods/documents/README.md`), so no block may take their names or tool names.
- Every id in `path` must be an action, once; reference ids are unique.
- A block's `example` must match its `schema`.
- An action may set `scope` only when the harness declares `scopes`, and a `scope: "none"` action can't be in `path`.
- A collection needs a key (or `single: true`); the key must be a field of the schema declared exactly as `z.string()` or `z.number()` (no enum, literal, optional, nullable or default). Its `context` fields must be fields of the schema, and a collection hidden from the agent (`agent: "none"`) can't have a `context`. `settings` is a reserved collection name.
- Settings: at least one field, of its own or of a mode; every field has a `default` that matches its `schema` (the schema itself takes no `.default()` or `.optional()`); each control has its zod type; `options` only on segmented, select and toggle, with keys that are values of the schema; section ids are unique and every `section` is declared; agent sentences use only `{{value}}` and `{{value:label}}` (the latter on segmented, select and toggle), and a `text` field whose sentence uses the value has a `.max(n)` on its schema. `modes` is a reserved setting name.
- Modes: ids follow the action id pattern and aren't `recommend` or `ask`; an action's `modes` name declared modes, once each; `defaultMode` is one of them, `recommend` or `ask`, and only on an action with modes; mode settings pass the settings checks (no `section`) and need the harness's `settings` (its tab draws them). `humanharness check` also reports a mode brief that is missing, unreadable or empty (`brief-missing`).
- Phases: ids unique within the action; `close` only on the last phase; an `approve` glob that is relative, ends in `.md`, isn't under `.harness/`, has no `..`, `[`, `]`, `{`, `}` or backslash and is at most 200 characters; a phase's list of `modes` only on an action with modes, each one of its modes. A time box's options are each offered once and its `default` is one of them or `null`. `humanharness check` also reports a phase brief that is missing or empty (`brief-missing`).
- Secrets: `mods.secrets.keys` holds 1 to 10 (`SECRETS_MAX`) strict objects; `id` matches `^[a-z][a-z0-9_-]{0,39}$` (the plugin key id pattern) and is declared once; `label` 1 to 80 and `help` 1 to 200 characters, one line each, no hidden characters (`secretsSchema`). A manifest without `mods.secrets` parses to the same object as before (D0).
- Tools: `mods.tools` holds at most 50 (`TOOLS_MAX`); an id matches `^[a-z][a-z0-9_-]{0,63}$` (`TOOL_ID`) and can't be an action id, a job id, a block tool name (the harness's, the core's, the review tools, `job_result`) or a core MCP server name (`ui`, `data`, `translate`, `review`, `material`, `tools`); a file is a `./` path to a `.ts`, `.mts`, `.js` or `.mjs` file, which `loadHarness` resolves inside the folder. A connect step's `test` must be one of the tools. `humanharness check` builds them in memory (`tool-build`) and then checks each tool's `uses` against the harness and `dist/tools.json` (`tool-uses`, `toolProblems`): hosts need `web`, commands `exec`, collections and secret ids must be declared, `files: "write"` is refused for now, an `agent: "call"` tool needs a description of at least 20 characters, and a test tool has no required params; then `tool-steps` (`stepProblems`): a result read through `input` or `forEach` comes from a tool with `returns`, a `forEach` result is an array whose items carry the tool's required params that `args` doesn't give, and `expects` names `agent: "call"` tools (`packages/mods/tools/README.md`). Pre-steps and expects: each step's tool and each `expects` id is a declared tool, each `as` once, `input` and `forEach` name an earlier step's `as`, `preTokens` only with `pre`. Without `mods.tools`, `pre`, `preTokens`, `expects` and a recipe's `steps` are refused, each by name. A manifest without `mods.tools` parses to the same object as before (D0).
- Jobs: an id has the action id shape and isn't an action id; `prompt` or `steps`, not both and not neither; at least one trigger; `every` 15 minutes or more and, for a job that uses AI, `dailyTokens`; `afterTask` names actions; a scope other than `none` needs `scopes`, and `trigger` needs `afterTask` or `manual` and no other; `permissions` only narrow (`subagents: true` needs the harness's own `subagents: true`), and not on a recipe. Recipes (`recipeProblems`): at most one AI step; each tool is declared; each `as` once; `input`, `forEach` and `when.from` name an earlier `as`; the AI step's output converts to JSON Schema; `maxAi` (1–3) and `onLimit` only with an AI step, `onLimit` an action. `step_output` is reserved like `job_result`. `humanharness check` reports a missing or empty AI step brief (`brief-missing`), the recipe's `tool-steps` lines against `tools.json` (`recipeSourceProblems`: a result read through `input` or `forEach` comes from a tool with `returns`) and warns about `dailyTokens` on a recipe with no AI step (`job-daily-tokens`) (`docs/architecture/jobs.md`).
- Setup steps: 1 to 8, ids unique. A connect step needs `mods.secrets` and lists 1 to 10 of its key ids, each once; its `test` also needs `mods.tools`. A form takes a `single`, unscoped collection and fields the core form can draw, or settings of the harness, not both. An interview step needs `mods: { "setup-interview": {} }`; without it the manifest is a parse error that names that key (`packages/mods/setup-interview/README.md`). An interview's action isn't in `path`, isn't `deep`, runs app-wide and backs one interview; its `writes` collection is `single`, unscoped and `agent: "write"`. `humanharness check` also warns about a component it can't find in `ui/` (`setup-component`), an interview's action without a recording once `mock/` has recordings (`setup-mock`) and an interview's collection without `context` (`setup-context`) (`docs/architecture/setup.md`).
- Profiles: `profiles` needs a `profile` collection with `single: true`, `scoped: false` and a `name` field that is a string (`z.string()`, with or without bounds). `fields` has 1 to 6 entries, each once, starts with `name`, and names only fields of that collection the core form can draw (`docs/architecture/profiles.md`).
- Material: `accepts` and `fragmentKinds` list each value once; `sheet.sections` ids are unique and aren't the core's (`notation`, `not-covered`); `items.collection` is declared in `data`, has a key (not `single`) and isn't hidden from the agent (`agent: "none"`), and `items.label` is one of its fields; the action ids `material-review`, `material-repair`, `material-label`, `material-sheet` and `material-link` are reserved. `humanharness check` also warns about a `light` review tier (`material-review-tier`) and an app-wide `items` collection in a harness with scopes (`material-items-scope`) (`docs/architecture/material.md`).
- Sidekick: a top-level `sidekick` key is a parse error that names `mods.sidekick`, and `mods.sidekick` is checked against Sidekick's schema. `sidekick` can't be an action id or a collection name; every action in `mods.sidekick.actions` must exist; place ids and preset names are unique; a preset's custom `place:<id>` moment must name a place declared in `mods.sidekick.places` (all parse errors). `humanharness check` warns about tips over 300 tokens (`sidekick-tips`) (`packages/mods/sidekick/README.md`).
- Plugins: `plugins.bundled` holds at most 20 plugin ids (`^[a-z0-9][a-z0-9-]{0,63}$`), each once; every id in `plugins.on` is bundled, once; unknown keys are refused (`harnessPluginsSchema`). A bundled plugin's own `plugin.json` is checked when the app loads it, not by `defineHarness`: a broken one shows as an error in Settings › Plugins (`docs/architecture/plugins.md`). `slots`: at most 10, ids unique and not `plugins` or `chips` (`harnessSlotsSchema`); `humanharness plugin check --harness <dir>` reports a plugin's panel or chip naming a slot the harness doesn't have with that kind (`slot-unknown`).
- Document kinds: a top-level `documents` key is a parse error that names `mods.documents`, and a `mods.documents` that isn't empty is checked against the documents mod's schema. A kind's sections are each listed once (compared trimmed, without case), and so are its status values (without case). `humanharness check` also warns when the "Document kinds" part would add more than 400 tokens to `AGENTS.md` (`documents-tokens`).
- Linked folders: at most 8 keys, each `^[a-z][a-z0-9_-]{0,63}$`; a label of 1 to 40 characters with no hidden characters; unknown keys are refused. `linkedFolders` needs `scopes`, and a `write` key needs `permissions.edit: "folder"` (`hatchProblems`, `docs/architecture/hatches.md`).
- Permissions: `permissions.subagents` must be `true` or `false`; anything else is a parse error that names the field (`humanharness check` shows it with the other `defineHarness` errors).
- Engine presets: `enginePresets` is `true` or absent, and needs `scopes` (`hatchProblems`). What a scope's engine folder may hold is checked by the app when it reads the folder, not by `defineHarness` (`docs/architecture/hatches.md`, H3).
- Backend: `mods.backend.entry` is a relative path ending in `.ts`, `.mts`, `.js` or `.mjs`; `loadHarness` resolves it with `resolveInHarness`, and the app refuses at each start an entry whose real path leads out of the harness folder.
- A harness whose id is `ui` or `data` can't have `mcp` entries (those are the built-in server names); nor can one whose id is `tools` and that declares `mods.tools`, or `material` and that declares `material` (its own servers would shadow that core server). Without the feature the id stays free (D0).
- `resolveInHarness` refuses any path that leaves the harness folder: every action's prompt, every mode's brief and every phase's brief (checked by `loadHarness`), and the instructions, seed, logo and MCP servers when they are used.

## Where to look

- `packages/harness-sdk/src/index.ts`: the schema, `defineHarness`, `loadHarness`, `resolveInHarness`.
- `packages/harness-sdk/src/block.ts` and `core-blocks.ts`: blocks and the core blocks.
- `packages/harness-sdk/src/settings.ts`: the `settings` schema and its helpers.
- `packages/harness-sdk/src/modes.ts`: mode ids and `defaultModeOf`.
- `packages/harness-sdk/src/phases.ts`: phase ids, `TIME_BOX_MAX`, `phaseModes`.
- `packages/harness-sdk/src/setup.ts`: the `setup` schema, `interviewCollections`, `setupFormSpec`.
- `packages/harness-sdk/src/secrets.ts`: the `secrets` schema (`secretsSchema`, `harnessSecretSchema`, `SECRETS_MAX`) and `hasSecrets`.
- `packages/harness-sdk/src/tools.ts`: the `tools` schema (`toolsSchema`, `TOOL_ID`, `TOOLS_MAX`, `CORE_SERVER_NAMES`), `hasTools`, `toolsJsonSchema`, `toolMeta`, `toolProblems`; `tool.ts`: `defineTool` and `ToolContext`; `steps.ts`: the `pre`, `preTokens` and `expects` schemas, `hasPre`, `hasExpects`, `preProblems`, `stepProblems`.
- `packages/harness-sdk/src/jobs.ts`: the `jobs` schema (`jobSchema`, `jobProblems`, `jobResultSchema`, `hasJobs`); `recipes.ts`: `steps`, the AI step, `when`, `maxAi`, `onLimit` (`aiStepSchema`, `whenSchema`, `recipeProblems`, `recipeSourceProblems`, `hasRecipes`, `jobUsesAi`).
- `packages/harness-sdk/src/material.ts`: the `material` schema, `MATERIAL_FAMILIES`, `MATERIAL_STAGES`, `hasMaterial`, `materialStageKey`, `stageTier`.
- `packages/harness-sdk/src/profiles.ts`: the `profiles` schema, `PROFILE_COLLECTION`, `PROFILE_COLORS`, `hasProfiles`, `profileFormSpec`.
- `packages/mods/sidekick/src/schema.ts`: the `mods.sidekick` schema, with its places and presets.
- `packages/mods/sidekick/src/manifest.ts`: the marks, moments, purposes and the `sidekick` collection's records.
- `packages/harness-sdk/src/plugin.ts`: the `plugins` schema (`harnessPluginsSchema`, `pluginsAccepted`), the `slots` schema (`harnessSlotsSchema`, `DEFAULT_SLOTS`, `slotFor`) and `plugin.json`'s.
- `packages/harness-sdk/src/documents.ts`: `DocumentKind`, `DOCUMENT_KIND_ID`, `checkTemplate` and the document helpers.
- `packages/harness-sdk/src/review.ts`: `REVIEW_TOOLS`, `validApproveGlob`, `matchGlob` and the review logic.
- `packages/harness-sdk/src/hatches.ts`: the `linkedFolders` schema, `hasLinkedFolders`, `hatchProblems`; the `backend` schema and `hasBackend`; `hasEnginePresets`. `harness-backend.ts`: the backend protocol's types (`BackendInit`, `BackendScope`) and limits.
- `harnesses/demo/harness.config.ts`: a complete manifest.
