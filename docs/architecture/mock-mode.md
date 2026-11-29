# Mock mode

## What it is

`humanharness dev --mock [--keep]` opens the app with a fake engine that replays the harness's recordings from `<harness>/mock/`. No engine CLI runs and no tokens are spent. Everything else is the real app: the runtime, the `ui` MCP server and its blocks, notes, history, usage and the context meter.

It is for the developer only. The window shows a "Test mode (no AI)" badge (`mock.badge` in i18n, drawn in the top bar by `packages/ui/src/chrome.tsx`), so a tester never mistakes it for the real thing. Packaged apps ignore it and `mock/` is never copied into a built app.

## How it starts

`dev --mock` (`packages/cli/src/dev.ts`, `mock-session.ts`) checks the harness first, then sets this env for the shell:

- `HH_TEST_MOCK=1`, `HH_TEST_MINUTE_MS=1000` (a time-box minute is a second), `HH_TEST_USER_DATA`, `HH_TEST_SHARED_DIR` and `HH_TEST_SUGGESTED_FOLDER`.
- Not set by `dev --mock`, only by the e2e: `HH_TEST_BACKGROUND=1` (`readTestHooks`; ignored in a packaged app): the window opens with `showInactive()` after `ready-to-show` (no focus steal, `backgroundThrottling: false`) and, on macOS, the Dock icon is hidden. The e2e helpers (`launch`, `launchMock`) set it by default; `HH_E2E_FOREGROUND=1` in the environment of `pnpm e2e` turns it off so you can watch a run (it is read by the helpers, not by the app).
- `HH_TEST_ENGINES`, one entry for `claude`: the command is `fake-claude` and its env holds only `HH_FAKE_MOCK_DIR` (the `mock/` folder) and `HH_FAKE_MOCK_STATE` (a file, see below).

The shell reads them through `readTestHooks` (`packages/shell/src/main/test-hooks.ts`), the same path the end-to-end tests use. A packaged app returns no hooks. Engine envs keep only `HH_FAKE_*` variables.

- **Folders.** Everything lives under `<tmp>/hh-mock-<harness id>/`: `userData`, `shared`, the suggested work folder and `mock-state.json`. Each start deletes that root first, so the app opens at the first launch. `--keep` reuses it. The path is printed at start.
- **Inherited env.** `dev` removes every `HH_TEST_*` and `HH_DEV_ENGINE` variable it inherited, so a stray setting never leaks into the app.
- **Flags.** `--keep` needs `--mock`. `--engine` with `--mock` must be `claude`: mock mode replays as Claude, so it also needs a harness that offers Claude. Without recordings in `mock/`, `dev --mock` stops and says how to record one. Files that fail the schema are named in the output and skipped.
- **Only faked engines.** `offeredEngines` keeps the engines that have a fake, so no status check reaches a real CLI. Setup steps (install, update, login, logout) and the engine test do nothing for a faked engine and report success (`fakeSetupResult`). The fake reports installed, signed in and verified, and its legal notice counts as accepted (`hasNotice` in `packages/shell/src/main/index.ts`): there is no provider to disclose and nothing leaves the computer. Plain e2e runs with fake engines, outside mock mode, keep the real notice.

## What the tester sees

Plan 3f (spec `2026-10-14-setup-flow-design.md` §4) shows the faked engine as what it is, so a tester never sees Claude where no AI runs:

- **Home.** On the first launch, "Set up <name>" and a card with the two missing steps. The setup flow walks the folder, then the engine, then "All set".
- **The test engine.** One tile, "Simulated AI (mock)", with a generic screen icon instead of a logo. Its id stays `claude`, so config, models and the runtime don't change. The main process sends it with provider Human Harness, no requirements, no install command, `reportsLimits: false` and `mock: true` (`appState` in `packages/shell/src/main/index.ts`). Above the tiles, the setup step says there is only one engine in test mode.
- **Its details.** Engine (and the setup step) show "Test model", answers recorded in the harness's `mock/`, data that stays on this computer and a plan that is not spent. There is no sign out, plan, version or legal line. The usage line on the work screen and Settings › Usage say "Test mode: uses none of your plan." instead of "doesn't report the limits" (the last reply's tokens still show).
- **No notice.** The engine is ready at once: there is no notice to accept, nothing to install and no sign-in.
- **The test model.** `ModelsView` offers one model, `{ id: "mock", name: "Test model" }`, and every tier defaults to it (effort and cap as they are). Settings › Models shows "Test model" for each level. `fake-claude` ignores `--model`.
- **Language** (with the `language` mod on). Mock mode never translates (the language state answers `mock`): the picker opens, says "Connect an AI engine to translate the app." and offers only English and complete cached languages; every other language is disabled. The Home offer doesn't show. The e2e runs that translate use `fake-claude`'s `pseudoTranslate` step outside mock mode (`packages/mods/language/README.md`).

## The format

One file per action, `mock/<action>.json`, meant to be edited by hand. The schema is in `packages/fake-agent/src/mock.ts` (zod, strict: unknown keys are errors). The fake, `run --record` and `check` all use it.

```json
{
  "version": 1,
  "action": "manifest",
  "match": "# Topic: the manifest",
  "recordedWith": "claude",
  "fallback": { "text": "This answer is not recorded in this test." },
  "turns": [
    {
      "id": "t1",
      "text": "The manifest declares the whole harness.",
      "blocks": [
        { "tool": "show_choices", "input": { "options": [{ "label": "Go deeper", "followUp": "Tell me more." }, { "label": "Next →", "next": true }] } }
      ],
      "writes": [{ "path": "plan.md", "content": "…" }],
      "usage": { "input": 1200, "output": 300, "cacheRead": 0, "cacheWrite": 0 },
      "delayMs": 800,
      "next": { "Go deeper": "t2", "*": "t2" }
    },
    { "id": "t2", "text": "…" },
    { "id": "close", "note": { "title": "The manifest", "summary": ["…"], "decisions": [], "files": [], "open": [] } }
  ]
}
```

- `version`: always 1.
- `action`: the manifest action. The file is named `<action>.json`.
- `match`: plain text that the task's first message (its brief) contains. It must not be blank.
- `recordedWith`: informational. A recording made with Codex replays through `fake-claude` too.
- `fallback.text`: played when a reply is not recorded. Without it, a fixed English text is used.
- `turns`: at least one. Ids are unique.
- `id`: the turn's name. `close` is the closing turn.
- `text`: streamed in about eight chunks over `delayMs` (default 600 ms, up to 60 s).
- `blocks`: MCP calls on the app's `ui` server by tool name (`show_choices`, `show_<block>`). The app validates them as it does for a real engine.
- `note`: a `save_note` call (`title` required, the rest as the app's note fields).
- `writes`: file writes in the work folder. `content: null` deletes the file. Paths are relative, with no `..`. A written `.md` becomes a document card, as in a real turn (`packages/mods/documents/README.md`); `packages/e2e/fixtures/reader-mock` records one.
- `reads`: files the turn reads, at most 20, each relative to the work folder (no `..`, nothing absolute). The fake prints each as a `Read` tool call and its result, as Claude does, before the text, so the app records them in the context panel's "During the task" (`docs/architecture/context.md`). Nothing is actually read; a read that leaves the work folder, or goes through a symlink that resolves outside it, fails the turn before any of its writes runs. Optional and not defaulted, so a recording without it parses and is written exactly as before. The demo's `t1` reads `README.md`.
- `tools`: the agent's calls on the harness's `tools` server, in order, at most 20 (`[{ "tool": "weather", "args": { "city": "lima" } }]`; a tool id and an object, no own `__proto__` key). Optional and not defaulted, so a recording without it parses and is written exactly as before. They play after the text and before the blocks; see "Tools" below.
- `usage`: feeds the usage and context meters (400 in, 20 out when missing). A built-in reply that keeps the session at a turn (an off-script reply, Add now) reports that turn's usage.
- `next`: reply to next turn id. A key is the label of a choice the turn offers, or `*` for anything else. A turn with no `next` ends the script.
- `respond`: recorded answers to an input block the turn shows, each `{ "block", "value", "next" }`. An answer whose JSON equals `value` (key order aside) plays `next`; any other answer follows the turn's `next["*"]`, then the fallback.
- `setPhase`: a phase id. This turn is the recorded answer to the app's move into that part (its phase change turn, `docs/architecture/phases.md`), never a first message or a reply.
- `timeUp: true`: this turn is the recorded answer to the time box's wrap-up.

The agent's own request to move stays a recorded `set_phase` call in `blocks` (`{ "tool": "set_phase", "input": { "to": "main", "reason": "…" } }`).

The agent's review tools are recorded the same way. In a harness whose agent may edit the folder, `blocks` can call `ask_in_document` and `reply_to_comment` (and `read_review`) like any `ui` tool, with the tool's own input. The app answers them as it would a real engine's, and a refusal fails the turn (`packages/mods/documents/README.md`). Write the document in an earlier `writes` entry of the same turn: the writes land before the blocks run.

## How replay walks it

`fake-claude` runs once per engine turn, so `HH_FAKE_MOCK_STATE` is a JSON file holding each session's action and current turn. It is written atomically (temp file, then rename) and only after a turn succeeded: a failed or cancelled turn does not advance the session. A lost state file is treated as a first message. The code is in `mock-replay.ts` (the walk) and `mock-claude.ts` (the output), both in `packages/fake-agent/src`.

- **First message.** A new engine session picks the recording whose `match` appears in the prompt; the longest `match` wins. The first turn that is not `close` plays. No match: the default fallback. The session still gets its action when the prompt holds one of the briefs' matches that `dev --mock` passes in `HH_FAKE_MOCK_ACTIONS` (JSON `[{action, match}]`, each match as `--record` writes it), so the default closing note is titled after the action; a free question matches none and its note is titled "question".
- **A reply.** The prompt is turned into a choice label: the option whose `followUp` (or its `label`, when it has none) equals the reply. Then `next[label]`, else `next["*"]`. If neither leads to a turn, the fallback plays and the turn's `show_choices` blocks are offered again, so the tester can get back on the path.
- **An answer.** A prompt that ends with an answer's ```json fence (`readAnswer` in `packages/harness-sdk/src/answer.ts`) is matched against the turn's `respond` first.
- **Closing.** The app's closing prompt plays the `close` turn (its blocks dropped; a default note titled after the action when it has none). Without a `close` turn, a default note is saved.
- **Checkpoint.** A checkpoint prompt saves the closing note and changes nothing else.
- **Phase change and wrap-up.** `promptKind` knows the app's own prompts by their start: `Next part of this task:` (`PHASE_PROMPT`, whose first line names the part's id) and `Time is almost up:` (`WRAP_UP_PROMPT`). The phase change prompt may also come after a block of lines the app kept for the task (an approval's "The person approved …", `packages/mods/documents/README.md`) and a blank line; `promptKind` finds it there too, only when every line of that block starts with "The person approved ". A phase change plays the turn whose `setPhase` is that id, the wrap-up the turn with `timeUp`, and the session continues from it. An unrecorded one plays the fallback and stays where it was. The first message never plays a `setPhase` or `timeUp` turn.
- **Add now.** The context panel's prompt (`CONTEXT_ADD_PROMPT`, possibly after kept lines, like the phase change) gets a built-in reply: it reads the path the prompt names (one recorded read) and answers "I read <path> and will take it into account." The session keeps its turn, and that turn's choices and usage come back, as after an off-script reply, so the walk goes on and the app sees no compaction.
- **Time.** `dev --mock` sets `HH_TEST_MINUTE_MS=1000`: a time-box minute lasts one second, so a 15-minute box wraps up in about 13 seconds of test.
- **Free questions.** They match no recording and always get the default fallback.
- **Errors.** Any failure inside a turn (a write refused, a `ui` call rejected) becomes an error result `mock: <reason>` and exit code 1. The app shows it as an engine error. A recorded **tool** call that fails is the exception ("Tools" below): it is written to stderr and the turn goes on.
- **Write containment.** A write or delete is refused when its path leaves the work folder, lands in `.claude` or `.harness`, goes through a symlinked folder that resolves outside, or targets a symlink itself.

## Recording

`humanharness run <action> --record [--force]` runs the task with the real engine, as `run` does, and writes `mock/<action>.json` at the end (`packages/cli/src/record.ts`, `run.ts`).

- **Refuses to start** when the file exists, unless `--force`. Actions reached by a choice are recorded into their own files only when none exists yet ("Not recorded: … already exists").
- **Per turn** it saves the text, the blocks (with their tool names), the usage and the files the AI changed, found by comparing the work folder before and after the turn (`.harness`, `.claude`, `.git`, `node_modules` and the files the app generates, `AGENTS.md` and the engine's instructions file, left out). A recording's `writes` may not point into `.claude/` or `.harness/` either (`mock-schema`).
- **Files.** Text files up to 64 KB. Binary files, larger files and symlinks are skipped (a symlink is never read). The skipped paths are listed once at the end, and only those that are new or changed during the run.
- **`match`** is the first line of the brief, past any front matter and cut before a `{{` placeholder.
- **Replies.** The person's reply becomes the `next` key along the path walked: the picked choice's label, or `*` for typed text. Other branches are added by hand.
- **Answers.** `a` at `run`'s prompt answers the pending input block field by field; the accepted answer is recorded under the turn's `respond`, leading to the next turn. A typed reply after an answer that never got its turn (a Stop) links by `*` as usual, not by the stale answer.
- **Notes.** A note written right after a turn belongs to that turn. The closing turn's note becomes the `close` turn's note. A checkpoint is not a turn, and its note is replaced by the closing one.
- **Phases and the time box.** A phase change turn is recorded with `setPhase` (the part it entered) and a wrap-up turn with `timeUp: true`. Neither is linked from the previous turn's `next`: replay finds them by the app's prompt. `>phase <id>` at the prompt records no reply for the same reason.
- **Failed turns.** A failed or held attempt is dropped. The retry carries any files the attempt wrote and is linked by the same reply.
- **First visit only.** If an action is run again in the same folder as another task, only its first visit is recorded, with a warning.
- **Atomic write.** Each file is written to a temp file and renamed, so a recording is never half written.
- **Review.** The output says the recording holds what you typed and what the AI answered, and should be reviewed before committing.
- **Tools.** In a harness with tools, `run` runs them, and `--record` adds each turn's agent tool calls (`tools`) and writes every tool's fetches and commands to `mock/tools/<tool>/` ("Tools" below; `packages/mods/tools/README.md`, "`run --record`"). A harness without tools records exactly as before.

## check rules

`humanharness check` validates every `*.json` in `mock/` (`mockFindings` in `packages/cli/src/check.ts`). All are errors in `check`. `dev` without `--mock` reports them as warnings and still opens the app (a broken recording only matters to the app that replays it); `dev --mock` keeps them as errors. A harness without `mock/` gets nothing.

- `mock-schema`: the file is JSON and matches the schema.
- `mock-action`: the action is in the manifest, and the file is named after it.
- `mock-match`: `match` appears in the action's brief. It also fails when `match` appears in another action's brief, since replay could pick the wrong recording. That is allowed only when the other action has a longer `match` of its own that its brief contains (the longest match wins).
- `mock-next`: turn ids are unique and every `next` target is a turn.
- `mock-choice`: every `next` key except `*` is the label of a choice that turn's `show_choices` offers.
- `mock-schema` also covers a turn's `tools` in a harness with tools: `Turn "<id>": tools[i] calls "<x>", which is not a tool of this harness.` (every call, when the harness has none) or `…, which the agent can't call (agent: "none").`; no check when the tools don't build (`tool-build` says why).
- `mock-step`: each `mock/steps/*.json`, only in a harness with tools or recipes: a real file (not a link or hard link, ≤ 10 MB; a linked `steps` folder is one error, nothing read), valid JSON of the schema, named after its `job`, a job of the manifest with an AI step, and an `output` (and `request`) that the AI step's `output` schema accepts.
- `mock-input`: each `respond` answers an input block the turn shows (by its tool) with a value the block's `input` accepts; a `respond[].next` that is no turn is `mock-next`.

`run --record` warns up front when the match it will save is also in another brief.

`check` also warns with `setup-mock` when an interview setup step's action has no recording, since mock mode can't play the interview. It does so only when `mock/` already holds at least one recording: a harness that doesn't use mock mode gets no warning (`docs/architecture/setup.md`).

## Tests

- `packages/fake-agent/test/mock.test.ts` and `mock-replay.test.ts`: the schema and the walk (branch, `*`, fallback, close, missing close, state, phase changes and the wrap-up). `packages/fake-agent/fixtures/phases-harness/mock/session.json` is a recording with them.
- `packages/cli/test/record.test.ts`, `run.test.ts`, `dev.test.ts` and `check.test.ts`: the recorder, `run --record`, `dev --mock` and each `check` rule.
- `packages/e2e/tests/mock.spec.ts`: `launchMock` opens the demo with its recordings and walks a topic end to end, including one off-script reply, the note and the engine list (only the test engine). A second test starts from a fresh app (`makeFreshSandbox`) and walks the setup flow to the demo, then checks Settings › Models shows the test model.
- `packages/e2e/tests/review.spec.ts`: the review fixture `packages/fake-agent/fixtures/review-harness` (id `reviewer`, edit "folder", a spec part with `approve: "specs/*.md"`) and its hand-written `mock/ticket.json` walk a review from the agent's questions to the approval that moves the part, including focus mode. Its build is the fixture's own (`launchMock`'s third argument). A D0 test replays `packages/e2e/fixtures/review-d0-mock` on the demo (edit "none"): its call to `ask_in_document` finds no such tool, and no review UI or record appears.
- `packages/e2e/tests/context.spec.ts`: the demo's recordings walk the context panel (the meter, the start items and totals, the `README.md` read, Add now through a stubbed file dialog, a pin written to `.harness/context/main.json` and shown in the next task, nothing marked as summarized after Add now, an exclusion, no absolute path in `tasks.json` under either spelling of the folder), and a D0 test that leaves no `.harness/context/`, before and after the task ends.
- Tools: `packages/fake-agent/test/mock-tools.test.ts` (the `tools` key, step recordings), `mock-claude-tools.test.ts` (calls on the `tools` server, a failed call, step turns), `packages/mods/tools/test/tools-mock.test.ts` (the recorded transport, keys, the reader), `packages/shell/test/test-hooks.test.ts` (`mockToolsDir`), `packages/cli/test/record-tools.test.ts` and `check-mock-tools.test.ts`; e2e `tools-mock.spec.ts`.
- `packages/e2e/tests/scripts.ts` keeps the hand-written scripts for what a recording can't express: crashes, resume failures, model fallback.

## Plugins

In mock mode a harness's plugins run on their **fixtures**, never on the network, and their keys are never read (`docs/architecture/plugins.md`, "Fixture mode"). Each source plays the recorded exchanges in `<plugin folder>/fixtures/<source>/*.json` (for a bundled plugin, `<harness>/plugins/<id>/fixtures/`); a key is the placeholder `fixture-<id>` and the key store is not opened; a command runs nothing. A request with no fixture fails that run with "No fixture for GET https://host/path", which shows as the plugin's sync error. Which plugins run is decided as in the real app: a bundled plugin starts only when it is in `plugins.on` or the tester turns it on (the demo's `on-this-day` starts off). A harness without plugins sees no difference. The same fixture mode runs under `HH_PLUGIN_FIXTURES=1` (e2e, and `humanharness plugin dev` without `--live`). Fixtures come from `humanharness plugin record <source>` or are written by hand (`docs/architecture/authoring.md`, "Plugins").

## Tools

Tools slice 5 (`packages/mods/tools/README.md`, "Mock mode"; plan `docs/superpowers/plans/2026-10-29-tools-slice5-authoring.md`, "Decision N"). A harness's tools run **for real** in mock mode, in the mock session's folder and data, pre-steps included. Only their outside world is replayed:

- **Replies** (Decision 8): `mock/tools/<tool>/<NNN>.json`, one exchange per file in the plugin fixture format (`plugins.md`, "Fixture mode"): a fetch `{ request: { method, url, headers?, body? }, response: { status, headers, text } }` or a command `{ request: { cmd, args }, response: { code, stdout, stderr } }`. Read in file-name order with the plugin fixture files' rules (at most 200 files of 10 MB, no link or hard link, real folders); a bad file is logged as skipped. Matching ignores headers and body; the first unused match plays. `run --record` writes them, or write them by hand.
- **A miss** (Decision 10) fails that `ctx.fetch` or `ctx.exec`: "Not recorded: GET https://api.weather.test/v1/oslo" (the tool sees "The request failed: Not recorded: …") or "Not recorded: gh pr checks 12". Nothing reaches the network and no command runs.
- **Keys** are `fixture-<id>`; the key store is never opened.
- **When**: only with the mock hook and an absolute `HH_FAKE_MOCK_DIR` (`mockToolsDir`): `dev --mock` and `launchMock` set both, and the folder is `<HH_FAKE_MOCK_DIR>/tools`. A mock-hook run with a scripted engine (e2e `tools.spec.ts`) keeps the real transport and key store.
- **Read once per host**: a tool's recordings are read on its first fetch or exec and kept, a failed read too. Edit `mock/tools/` and restart.
- **The agent's calls** (`tools` in a turn, Decision 9) are made on the app's `tools` server, so they run the real tool and appear as tool lines in the chat. One that fails (the tool's error, "Not recorded", a refusal) **doesn't end the turn**: `mock: the tools server rejected <tool>: <message>` goes to stderr, and the next calls, the blocks and the note still play, as a real agent carries on after a tool error. Only a turn with calls in a session the app gave no `tools` server fails (`the app configured no tools MCP server`).
- **A recipe's AI step** (Decision 11, not in the spec): a step turn (non-empty `HH_STEP` on the `ui` server) answers from `mock/steps/<job>.json`, `{ "version": 1, "job": "<job>", "output": { … }, "request"?: { … } }`, with one `step_output` call and 0 tokens; it never touches the recordings or the session state. Without the file the turn plays nothing and the run fails "The AI step gave no valid output: it was not called". The file is opened with `O_NOFOLLOW`, refused when it is a hard link or over 10 MB, and must name its own job; a bad file fails the turn with `mock: <problem>`. A prompt job keeps its canned `job_result` (`docs/architecture/jobs.md`, "Mock mode").
- **First round or request round** is told by a heuristic: a prompt holding `### request` as a heading of its own (`\n### request\n`) is a request round and plays `request` (or `output` without one); any other plays `output`. Its limits: a tool step saved `as: "request"` puts the same heading in the first round's data, and a retried request round answers as its first prompt did.

The e2e `packages/e2e/tests/tools-mock.spec.ts` (fixture `packages/fake-agent/fixtures/mock-tools-harness`, id `mock-tools`) runs a pre-step and two recorded agent calls through a recording: one answered from `mock/tools/weather/001.json`, one "Not recorded", after which the turn's choices still show.

## The harness backend

A harness's backend (`packages/mods/backend/README.md`) runs in mock mode as in the real app: the same process, protocol and limits, with `init.mock: true`. Nothing is replayed for it; a backend that would reach the network or the person's tools checks `init.mock` and fakes that work itself. The demo's echo backend returns `mock` in its answer, and `packages/e2e/tests/backend.spec.ts` drives it in mock mode. A harness without `mods.backend` sees no difference.

## Known gaps

- Only Claude's transport (stream-json) is replayed. Codex is not.
- Free questions always get the default fallback.
- The folder step still offers the computer's real synced places. A tester who picks one creates a real folder there.
- Errors from a recording (rate limits, crashes) cannot be simulated. Use the e2e scripts.
- Recording is `run --record` only, not from the desktop app.
- A recording keeps only the first visit of an action in a run.
- Harness settings work in mock mode (the tab saves, `AGENTS.md` follows), but a recording plays the same whatever the settings.
- `run --record` does not capture reads: a recording from a real engine has no `reads`; add them by hand.
- Mock mode can't run a translation, so a tester sees the screens in English.
- AI steps: the round is told by the `### request` heuristic above.
- Tool replies are kept per tool, not per turn or action: two recordings that fetch the same URL share its files.
- Task modes: `m <id>` under `run --record` is recorded like a typed follow-up (the `*` link), even when nothing switched. Replay plays a switch as any other reply, so a recording can't branch by mode.
