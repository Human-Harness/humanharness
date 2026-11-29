# Secrets

Secrets is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { secrets: { keys: [{ id: "<id>", label: "<name>" }] } }` in its manifest. Secrets are the keys the person pastes for the harness's tools: the app keeps them, and neither the AI nor the
window reads one back.

Its config is `keys`, the list of keys the harness asks for. A `connect` setup step is refused without it (its
`test` also needs the `tools` mod). The key store and the broker under it are the core's (`docs/architecture/secrets.md`; its spec, plan, "Decision N" and threat rows "S1"–"S6" are named there, and are what this page's numbers refer to).

## The manifest and the `connect` step

`mods.secrets` in the manifest is strict `{ keys: [...] }` (`packages/harness-sdk/src/feature-mods.ts`; a parsed manifest carries the list as `secrets`). The keys (`packages/harness-sdk/src/secrets.ts`, Decision 3): 1 to 10 (`SECRETS_MAX`) strict `{ id, label, help? }`. `id` matches `^[a-z][a-z0-9_-]{0,39}$` (the plugin key id pattern), each once; `label` 1–80 and `help` 1–200, one line each, no hidden characters. `hasSecrets(harness)` is the D0 switch. A top-level `secrets` key is refused ("Secrets are a mod's: move the top-level `secrets` key to `mods.secrets.keys`"). A `connect` step is refused without `mods.secrets`, and its `test` without `mods.tools`.

From the e2e fixture (`packages/fake-agent/fixtures/secrets-harness`):

```ts
mods: {
  secrets: { keys: [{ id: "jira", label: "Jira API token", help: "Create one at id.atlassian.com → Security → API tokens." }] },
},
setup: [{ id: "jira", kind: "connect", label: "Connect Jira", required: true, secrets: ["jira"] }],
```

The `connect` step (`setup.ts`, Decisions 4 and 5) lists 1 to 10 declared ids, each once; a key may appear in several steps. The setup screen draws a row per listed key (label, help, Set or Not set, a password field, Save or Replace, Delete when set) and "Paste each key to go on." until all are set. **Next** is enabled once every listed key is set and marks the step done; main checks again (`SetupSteps.complete` asks the step's kind, which the mod serves with `ctx.app.setupStep("connect", …)`, `src/connect-step.ts`; it asks `ConnectionsController.allSet`, fail-closed: no answer, an error or an empty list refuse with `incomplete`). A step whose keys are already set (from Settings) shows Next at once. Skip works as for the other kinds (none on a required step). Done never proves a key is still set: the tool broker checks the store at each call. A step may name `test: <toolId>` (below). Details: `docs/architecture/setup.md`.

## Settings › Connections

A tab `connections` after Plugins and before Jobs, shown only when `AppState.connections` is there (the harness declares `mods.secrets`; `{ count }`, from the manifest, and gone while the mod is switched off). One row per declared key in manifest order, the same `SecretField` the connect step uses (`packages/ui/src/connections/SecretField.tsx`; the tab and the step are `src/ui/`): the field clears before the answer arrives; Delete has no confirm, as in a plugin's detail. A push never carries what is shown: every push and every answer fetch the view again, and only the latest answer is kept. Plugin keys stay in each plugin's detail. The Setup list's connect row has "Open", which switches to this tab.

`ConnectionsController` (`src/connections.ts`) answers the mod's own calls (`registerConnectionsIpc`, `src/connections-ipc.ts`), registered only for a harness with at least one key (Decision 7). The window makes them over the generic `hh:modCall` (so only the app's page reaches them), the arguments as one list (`connectionsApi`, `src/api.ts`):

| The mod's own name | Sends | Answers |
|---|---|---|
| `get` | none | `{ connections: [{ id, label, help?, set }] }`, or `null` when it can't be read |
| `set` | `id`, `value` | `{ ok: true }` or `{ ok: false, message }` (a fixed or store text, never the value) |
| `delete` | `id` | the same |
| `test` | `id` | the same (only when a step names a test, "Test connection" below) |
| `changed` (push) | none | the view, after a set, a delete or a test |

A malformed id (not the manifest's pattern) or a non-string or huge value gets "Invalid request" before the controller; an undeclared id gets "This harness declares no such key"; a failure, "Something went wrong". Only `set` carries a value; only `set: boolean` comes back. `missingSecretMessage(label)` ("<label> is not set — Settings › Connections", Decision 11; `packages/mod-sdk/src/core.ts`) is the text the tool broker fails a call with.

**With the mod off** (switched off or failed, or never declared) `get` answers null and the other calls answer `{ ok: false, message: "Connections are off" }`. The Connections tab is hidden, and a `connect` step shows its heading and description only: no body and no Next, so it can't be completed (Skip only when the step isn't required; Back, Cancel and the header's gear work).

## Test connection

Slice 2 (tools Decision 13, §9). A connect step may name `test: <toolId>`: a tool of the harness (`defineHarness` refuses another: "\"<id>\" is not a tool of this harness") with no required params (`toolProblems`: "a connect step's test tool can't have required params"). Each key such a step lists gets a **Test connection** button in the step and in Settings › Connections (`SecretField` `onTest`), with a `role="status"` line under the row: "Works" or "Didn't work: <message>" (this click's answer, else the last test main kept).

- `ConnectionsController.test(id)` (`connectTests(setup)`, `ConnectionTestDeps`) runs the tool through the `tools` mod's registry with `{}` as `caller: "ui"` and no scope (`src/main.ts` looks it up with `ctx.mods.get("tools")` at each test; "Tools are off" without it). Refusals: "This harness declares no such key", "This key has no test"; a throwing run: "The test couldn't run" (logged).
- It keeps `{ at, ok, message? }` per key in `~/.humanharness/<harness-id>/connections.json` (`{ tests: { <id>: … } }`; 0600, folder 0700, temp and rename, ≤ 64 KB, opened without following a link; a malformed, linked or undeclared entry reads as none). The message is the registry's error with every declared stored key hidden again, then cut to 300 code points (hidden before the cut). Never a value.
- `set` and `delete` forget that key's last test (its result was for the old key). A test whose key was replaced or deleted while it ran keeps and pushes nothing and answers "The key changed during the test: test again".
- The view gains `test: true` for a key a step tests and `lastTest` from the file. The mod's `test` (`CONNECTIONS_TEST_CALL`) is registered only when a step names a test, outside `CONNECTIONS_CALLS` (still three); a malformed id answers "Invalid request".

## D0

A harness without `mods.secrets` has none of this; the store's own rows are in `docs/architecture/secrets.md`.

| D0 item | Pinned by |
|---|---|
| No channel, step kind or file | `test/main.test.ts` "registers nothing for a harness with no key (D0)" |
| Core surface | `test/connections-surface.test.ts` "D0: the core registers no connections channel and builds no controller", "appState carries connections only when the harness declares secrets (D0)" |
| UI | `test/connections-ui.test.tsx` "D0: no Connections tab without state.connections" |
| Test connection (slice 2) | `test/connections.test.ts` "D0: without a test tool there is no Test and no connections.json"; `test/connections-ipc.test.ts` "D0: registered only when a connect step names a test" |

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
