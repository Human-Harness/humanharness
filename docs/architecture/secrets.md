# The broker and secrets

Spec: `docs/superpowers/specs/2026-10-28-tools-and-recipes-design.md` ("§" below), §2 D7 and D9, §4.2, §9. Plan: `docs/superpowers/plans/2026-10-29-tools-slice1-core-broker.md` (slice 1, "Decision N" and the threat rows "S1"–"S6" below). Slice 2 (`2026-10-29-tools-slice2-tools.md`) adds tools on top of what this page describes (`packages/mods/tools/README.md`).

## What it is

- **Secrets are a core service** (D9). The plugins' key store and the generic part of their broker moved into the core, so plugins (now) and the harness's tools (slice 2) share them. Plugin behaviour did not change: every plugin test is byte-identical to before the move.
- A harness may declare its own keys (`mods.secrets`, the `secrets` core mod): keys the person pastes once (an API token for Jira, say). A **`connect` setup step** asks for them, and **Settings › Connections** lists them. A value goes in and never comes out to the window: the screens only ever learn whether a key is set.
- Slice 2's tool broker is the one reader of a harness key's value (`harnessValues`), filling `{{secret:<id>}}` in a tool's `ctx.fetch` when the tool's `uses.secrets` names it, and the tools registry reads the same values to hide them in errors, results and the trace (`packages/mods/tools/README.md`).
- A harness without `mods.secrets` (and so without a `connect` step) is the app without keys (D0, below).

## The core broker

`Broker` (`packages/shell/src/main/broker/broker.ts`, §4.2, D7) is the engine every `ctx` call of sandboxed code lands in. It knows nothing about plugins or tools: its owner builds one per caller identity, with a **`BrokerGrant`** saying what that caller may reach, so an identity or a permission is never taken from a call.

- **`BrokerGrant`**: `hosts`, `secrets` (the ids the caller may name as `{{secret:<id>}}`; only these are ever asked of the store), `exec` patterns, `collection(name, write)` (own-property safe) and `refusals`, the texts that say where each thing would have to be declared.
- **`CORE_CALLS`**: `fetch`, `exec`, `data.get/query/put/patch/delete/replaceAll`, `log`. The owner passes the subset its callers get in `calls`, plus handlers of its own by name in `extra`. An `extra` that takes a core call's name throws at construction: it would skip the grant checks.
- **Runs**: `startRun(key)` gives a run id every call must carry; `endRun(id)` kills it and aborts its in-flight fetches and commands; `killAll()`. A call on a dead run answers the owner's `ended` text. The per-call budget, the in-flight cap and the fetch/exec slots are as `docs/architecture/plugins.md` ("The broker") describes. A refusal is an answer, never a throw.
- `fetch` and `exec` still go through `plugin-fetch.ts` and `plugin-exec.ts` (Decision 12: the names stay for now; `plugin-cli-entry.test.ts` pins them in the CLI's import graph). Nothing under `broker/` imports Electron.
- **The checks** (`broker/broker-checks.ts`): the pure argument checks and helpers moved verbatim from `plugin-broker.ts` (`checkBudget`, `checkJson`, `record`, `query`, `fetchRequest`, `oneLine`, …), `Slots` and `BROKER_LIMITS`.

Who builds a `Broker`:

- **`PluginBroker`** (`plugin-broker.ts`), now: the plugin adapter. Same constructor, methods and exports as before. Its grant is the manifest's `permissions` (`hosts`, `secrets`, `exec`) and its own declared collections, with the plugin refusal texts unchanged ("… is not declared in permissions.secrets"); it adds `settings.get`, `attention.*` and `chip.*` as `extra` handlers.
- **`ToolBroker`** (`packages/mods/tools/src/tool-broker.ts`, slice 2): a grant from each tool's `uses`, with its own refusal texts ("… is not declared in uses.hosts"), `files.read`/`files.list` as `extra` handlers, and every fetch hop's host checked by `isPublicHost` (`packages/mods/tools/README.md`).

## The store

`SecretStore` (`packages/shell/src/main/secrets/secret-store.ts`), moved from `plugin-secrets.ts` (now a one-line re-export, so plugin code and tests compile unchanged). `safeStorageCrypto` moved to `secrets/safe-storage.ts` (`plugin-ipc.ts` re-exports it).

| Whose | File | Read by |
|---|---|---|
| A plugin's key | `~/.humanharness/<harness-id>/secrets/<plugin>/<id>.bin` (unchanged) | `values(plugin, ids)`, the plugin's broker |
| The harness's key | `~/.humanharness/<harness-id>/secrets/_harness/<id>.bin` | `harnessValues(ids)`: the tool broker, and the tools host and Connections to hide values |

- **`_harness/`** (`HARNESS_SECRETS_OWNER`) can never be a plugin's folder: no plugin id starts with `_`. The plugin methods refuse it as a plugin; the harness methods (`storedHarness`, `setHarness`, `deleteHarness`, `harnessValues`) only ever name it.
- **Logical names** (§9, Decision 2): `secretName("harness", "jira")` is `jira`, `secretName({ plugin: "oncall" }, "jira")` is `plugin.oncall.jira`. They are the spec's logical names, defined for slice 2's traces and messages and not used in logs yet: log lines start with `[secrets] harness` or `[plugins] <plugin>`, then the bare id. The files keep the paths above.
- The rules are the plugins' (`plugins.md`, "Keys"): 8 to 8,192 characters, trimmed, one line; one encrypted file per key (0700/0600, temp file and rename); no storing when encryption is unavailable (Linux `basic_text` counts as unavailable); no link or hard link followed or written through. A value never reaches a renderer or a log.
- **One store** (Decision 8): `index.ts` builds it (`secretStore()`) when the harness takes plugins, has dev plugins, or declares keys, and the same instance serves `PluginsController` and the core mods, through `ctx.app.secrets` (the `secrets` mod and the tools host). Otherwise none. Keys are per harness, not per profile (Decision 9).
- `harnessValues` doesn't cap how many ids it is given: the tool broker dedupes the ids, keeps those in `uses.secrets` and caps them at `SECRETS_MAX` first.

## The Connections half

The manifest's keys, the `connect` setup step, Settings › Connections and Test connection are the `secrets` core mod's: `packages/mods/secrets/README.md`. This page keeps what the core does: the broker and the key store. The mod reaches the store only through `ctx.app.secrets` (core-only, `packages/shell/src/main/mods/core-secrets.ts`): `has`, `set`, `delete`, `values(ids)` (an id the manifest doesn't declare is refused with "This harness declares no such key") and `testsFile()`.

## The test hook

`HH_TEST_FAKE_SECRETS=1` (`readTestHooks`, `test-hooks.ts`; Decision 10) swaps `safeStorageCrypto(safeStorage)` for `testCrypto()` (`secrets/test-crypto.ts`): a reversible stand-in that writes `hh-test:` and the value's hex, so a file never holds the plaintext and the e2e never touches the Keychain. Only exactly `"1"` turns it on, and **a packaged app ignores it**, like every test hook. Plugins' e2e never set it. Unit tests give every `SecretStore` a fake `SecretCrypto`.

The e2e (`packages/e2e/tests/connections.spec.ts`, fixture `packages/fake-agent/fixtures/secrets-harness`, id `secrets`) goes through the connect step, checks the key file under `<shared>/secrets/secrets/_harness/jira.bin` (`<shared>/<harness-id>/secrets/_harness/<id>.bin`) starts with `hh-test:` and lacks the value, that the page never holds the value, then deletes the key from Settings › Connections.

## D0

A harness that declares no `mods.secrets` runs nothing of this beyond the moved modules, which behave exactly as before: `defineHarness` gives no `secrets` key; form, interview and component step views are unchanged; no `SecretStore` unless it takes plugins (as before); no `_harness/` folder; no call of the `secrets` mod; no `AppState.connections`; no Connections tab. The mod's own D0 rows are in its README. Nothing in slice 1 reaches the runtime (argv, `AGENTS.md`, first messages, history, usage lines).

| D0 item | Pinned by |
|---|---|
| Manifest | `packages/harness-sdk/test/secrets.test.ts` "D0: no secrets key without it" |
| Setup kinds | `packages/harness-sdk/test/setup.test.ts` (earlier tests unchanged); `packages/shell/test/setup-steps.test.ts` "D0: views of form, interview and component steps are unchanged by connect" |
| Store | `packages/mods/secrets/test/connections-surface.test.ts` "D0: the SecretStore is built only for plugins or secrets" |
| Runtime and history | `packages/runtime/test/runtime-d0.test.ts`, `hatches-d0.test.ts`, `claude-cli.test.ts` (goldens), `packages/shell/test/hatches-surface.test.ts`, `packages/e2e/tests/history.spec.ts`: byte-identical to before slice 1 |
| Plugins | every plugin test (`packages/shell/test/plugin-*.test.ts`, `plugins-*.test.ts`, `plugins-fixtures.ts`, `packages/cli/test/plugin-*.test.ts`, `packages/harness-sdk/test/plugin*.test.ts`, `define-plugin.test.ts`, `packages/ui/test/plugin*.test.ts(x)`, the plugins e2e): byte-identical to before slice 1 |

## Threat model

The harness's store holds the person's API tokens. The plugins' rows (B6, B8, `plugins.md`) stay as they are; these add the harness side.

| # | Boundary | What enforces it | Test |
|---|---|---|---|
| S1 | A value never reaches a renderer | the view is `{ id, label, help?, set }` only; IPC answers fixed refusals; `set` answers `{ ok }` or a message without the value | `packages/mods/secrets/test/connections.test.ts` "set and delete change only the state, push the view, and no value in the view or any answer"; the e2e checks the page |
| S2 | Harness and plugin keys never mix | harness keys under `_harness/`, which no plugin id can name; plugins ask only `values(plugin, ids)`; `harnessValues` never reads a plugin folder | `packages/shell/test/secrets/secret-store.test.ts` "a plugin can't read the harness's keys, nor the other way" |
| S3 | Only declared ids | `set`/`delete` refuse an id the manifest doesn't declare (found with `some`, never an object index); bounded strings at IPC | `packages/mods/secrets/test/connections-ipc.test.ts` "undeclared, too long or non-string ids are refused" |
| S4 | No storage in the clear | the plugins' `available()` gate; Linux `basic_text` counts as unavailable | `packages/shell/test/secrets/secret-store.test.ts` "harness keys refuse to store without encryption, and create nothing" |
| S5 | Links and hard links | the store's `lstat`/`O_NOFOLLOW`/`nlink` rules apply to `_harness/` | `packages/shell/test/secrets/secret-store.test.ts` "a linked _harness folder reads as no keys and is never written through" |
| S6 | Tests never touch the Keychain | fakes in unit tests; `HH_TEST_FAKE_SECRETS=1`, ignored in a packaged app, in the e2e | `test-hooks.test.ts` "fake secrets only when not packaged" |

## Known gaps

- **`plugin-fetch.ts` and `plugin-exec.ts` keep their plugin names** although the core broker uses them; their refusal texts name the plugin manifest (a refused host says "… is not declared in permissions.hosts"): plugins don't set `BrokerGrant.refusals.host`, which the tool broker uses for its own texts ("… is not declared in uses.hosts"). A rename is a later cleanup.
- **No per-profile keys**: one set of harness keys per harness, shared by every profile (Decision 9).

## Where to look

- `packages/shell/src/main/broker/broker.ts`, `broker-checks.ts`: the core broker and its checks. `plugin-broker.ts`: the plugin adapter.
- `packages/shell/src/main/secrets/secret-store.ts`, `safe-storage.ts`, `test-crypto.ts`: the store, the OS crypto and the test crypto. `plugin-secrets.ts`: the re-export.
- `packages/shell/src/main/index.ts`: `secretStore()` and `secretCrypto`. `mods/core-secrets.ts`: `ctx.app.secrets`. `app-state.ts`: `AppState.connections`.
- `packages/shell/src/main/setup-steps.ts`: asks the mod that serves a step kind for its view and its completion.
- `packages/harness-sdk/src/secrets.ts`, `feature-mods.ts`, `setup.ts`, `index.ts`: the keys, the `connect` kind and their checks.
- The Connections half (controller, calls, tab, connect step) and its tests: `packages/mods/secrets/`.
- Tests: `packages/shell/test/broker/`, `packages/shell/test/secrets/`, `packages/shell/test/setup-steps.test.ts`, `packages/shell/test/test-hooks.test.ts`; `packages/harness-sdk/test/secrets.test.ts`, `setup.test.ts`; `packages/e2e/tests/connections.spec.ts`.
