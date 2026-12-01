# The broker and secrets

Spec: `docs/superpowers/specs/2026-10-28-tools-and-recipes-design.md` ("§" below), §2 D7 and D9, §4.2, §9. Plan: `docs/superpowers/plans/2026-10-29-tools-slice1-core-broker.md` (slice 1, "Decision N" and the threat rows "S1"–"S6" below). Slice 2 (`2026-10-29-tools-slice2-tools.md`) adds tools on top of what this page describes (`packages/mods/tools/README.md`).

## What it is

- **Secrets are a core service** (D9). The key store is the core's, and the broker that every `ctx` call of sandboxed code lands in belongs to the `tools` core mod (`packages/mods/tools/src/broker/`). Both began with the plugin runtime, which step 6b deleted; the plans and threat rows that name plugins are history.
- A harness may declare its own keys (`mods.secrets`, the `secrets` core mod): keys the person pastes once (an API token for Jira, say). A **`connect` setup step** asks for them, and **Settings › Connections** lists them. A value goes in and never comes out to the window: the screens only ever learn whether a key is set.
- Slice 2's tool broker is the one reader of a harness key's value (`harnessValues`), filling `{{secret:<id>}}` in a tool's `ctx.fetch` when the tool's `uses.secrets` names it, and the tools registry reads the same values to hide them in errors, results and the trace (`packages/mods/tools/README.md`).
- A harness without `mods.secrets` (and so without a `connect` step) is the app without keys (D0, below).

## The core broker

`Broker` (`packages/mods/tools/src/broker/broker.ts`, §4.2, D7) is the engine every `ctx` call of sandboxed code lands in. It knows nothing about tools: its owner builds one per caller identity, with a **`BrokerGrant`** saying what that caller may reach, so an identity or a permission is never taken from a call.

- **`BrokerGrant`**: `hosts`, `secrets` (the ids the caller may name as `{{secret:<id>}}`; only these are ever asked of the store), `exec` patterns, `collection(name, write)` (own-property safe) and `refusals`, the texts that say where each thing would have to be declared.
- **`CORE_CALLS`**: `fetch`, `exec`, `data.get/query/put/patch/delete/replaceAll`, `log`. The owner passes the subset its callers get in `calls`, plus handlers of its own by name in `extra`. An `extra` that takes a core call's name throws at construction: it would skip the grant checks.
- **Runs**: `startRun(key)` gives a run id every call must carry; `endRun(id)` kills it and aborts its in-flight fetches and commands; `killAll()`. A call on a dead run answers the owner's `ended` text. A refusal is an answer, never a throw.
- **Limits** (`BROKER_LIMITS`): at most 16 calls in flight per broker and 4 concurrent `fetch`/`exec`. A whole call is first checked against one budget (200,000 values reached, a shared reference counting each time; 10 M text characters), then each argument's shape (plain JSON, at most 32 deep, no `__proto__` key). A malformed call is refused and logged with its name and the reason, never its arguments.
- **`fetch`** (`broker-fetch.ts`): `https:` only; the WHATWG-parsed URL is what is fetched, and its host must match a granted pattern (exact or under `*.`; the default port unless the pattern names one; no user info). `GET HEAD POST PUT PATCH DELETE`; URL at most 8,192 characters, at most 50 headers of 8,192 characters of visible text, no hop-by-hop, `host`, `content-length` or `proxy-authorization` header, body text at most 1 MB and none on GET or HEAD. `{{secret:<id>}}` goes only in header values and the body, never in the URL, and only for granted, stored ids. Redirects are followed by hand, at most 5, and every hop is checked like the first; on a host change the headers that held a key, `authorization` and `cookie` are dropped, and a keyed body is never re-sent (refused instead). 30 s and 10 MB. Every filled value is redacted from the answer's headers, text, final URL and errors, in its raw and common encoded forms.
- **`exec`** (`broker-exec.ts`): only a command and arguments a granted pattern matches (`execAllowed`; after a final `*`, an argument may not set again an option the pattern pins), run by the path the login shell's `PATH` resolves, with no shell, stdin closed, a minimal env (`PATH`, `HOME`, `LANG`, `TERM=dumb`), an empty folder as cwd and its own process group, killed past 30 s or 10 MB of output. Keys never go into a command. Nothing under `broker/` imports Electron.
- **The checks** (`broker-checks.ts`): the pure argument checks and helpers (`checkBudget`, `checkJson`, `record`, `query`, `fetchRequest`, `oneLine`, …), `Slots` and `BROKER_LIMITS`.

Who builds a `Broker`: **`ToolBroker`** (`packages/mods/tools/src/tool-broker.ts`), with a grant from each tool's `uses`, its own refusal texts ("… is not declared in uses.hosts"), `files.read`, `files.list`, `scope`, `summary` and `requestAi` as `extra` handlers, and every fetch hop's host checked by `isPublicHost` (`packages/mods/tools/README.md`).

## The store

`SecretStore` (`packages/shell/src/main/secrets/secret-store.ts`). `safeStorageCrypto` is in `secrets/safe-storage.ts`.

| Whose | File | Read by |
|---|---|---|
| A deleted plugin's key (left on disk; nothing in the app writes or reads it now) | `~/.humanharness/<harness-id>/secrets/<plugin>/<id>.bin` | `values(plugin, ids)`: no caller left in the app |
| The harness's key | `~/.humanharness/<harness-id>/secrets/_harness/<id>.bin` | `harnessValues(ids)`: the tool broker, and the tools host and Connections to hide values |

- **`_harness/`** (`HARNESS_SECRETS_OWNER`) can never be another owner's folder: no plugin id starts with `_`. The `{ plugin }` owner's methods, which the store still has, refuse it; the harness methods (`storedHarness`, `setHarness`, `deleteHarness`, `harnessValues`) only ever name it.
- **Logical names** (§9, Decision 2): `secretName("harness", "jira")` is `jira`, `secretName({ plugin: "oncall" }, "jira")` is `plugin.oncall.jira`. They are the spec's logical names and aren't used in logs: log lines start with `[secrets] harness` or, for the other owner, `[plugins] <plugin>`, then the bare id.
- **The rules**: 8 to 8,192 characters, trimmed, one line; one encrypted file per key (at most 64 KB; 0700/0600, temp file and rename); no storing when encryption is unavailable (Linux `basic_text` counts as unavailable); no link or hard link followed or written through. A value never reaches a renderer or a log.
- **One store** (Decision 8): `index.ts` builds it (`secretStore()`) only when the harness declares keys (`hasSecrets`), and the core mods share it through `ctx.app.secrets` (the `secrets` mod and the tools host). Otherwise none. Keys are per harness, not per profile (Decision 9).
- `harnessValues` doesn't cap how many ids it is given: the tool broker dedupes the ids, keeps those in `uses.secrets` and caps them at `SECRETS_MAX` first.

## The Connections half

The manifest's keys, the `connect` setup step, Settings › Connections and Test connection are the `secrets` core mod's: `packages/mods/secrets/README.md`. This page keeps what the core does: the broker and the key store. The mod reaches the store only through `ctx.app.secrets` (core-only, `packages/shell/src/main/mods/core-secrets.ts`): `has`, `set`, `delete`, `values(ids)` (an id the manifest doesn't declare is refused with "This harness declares no such key") and `testsFile()`.

## The test hook

`HH_TEST_FAKE_SECRETS=1` (`readTestHooks`, `test-hooks.ts`; Decision 10) swaps `safeStorageCrypto(safeStorage)` for `testCrypto()` (`secrets/test-crypto.ts`): a reversible stand-in that writes `hh-test:` and the value's hex, so a file never holds the plaintext and the e2e never touches the Keychain. Only exactly `"1"` turns it on, and **a packaged app ignores it**, like every test hook. Unit tests give every `SecretStore` a fake `SecretCrypto`.

The e2e (`packages/e2e/tests/connections.spec.ts`, fixture `packages/fake-agent/fixtures/secrets-harness`, id `secrets`) goes through the connect step, checks the key file under `<shared>/secrets/secrets/_harness/jira.bin` (`<shared>/<harness-id>/secrets/_harness/<id>.bin`) starts with `hh-test:` and lacks the value, that the page never holds the value, then deletes the key from Settings › Connections.

## D0

A harness that declares no `mods.secrets` runs nothing of this: `defineHarness` gives no `secrets` key; form, interview and component step views are unchanged; no `SecretStore`; no `_harness/` folder; no call of the `secrets` mod; no `AppState.connections`; no Connections tab. The mod's own D0 rows are in its README. Nothing here reaches the runtime (argv, `AGENTS.md`, first messages, history, usage lines).

| D0 item | Pinned by |
|---|---|
| Manifest | `packages/harness-sdk/test/secrets.test.ts` "D0: no secrets key without it" |
| Setup kinds | `packages/harness-sdk/test/setup.test.ts` (earlier tests unchanged); `packages/shell/test/setup-steps.test.ts` "D0: views of form, interview and component steps are unchanged by connect" |
| Store | `packages/mods/secrets/test/connections-surface.test.ts` "D0: the SecretStore is built only for secrets" |
| Runtime and history | `packages/runtime/test/runtime-d0.test.ts`, `hatches-d0.test.ts`, `claude-cli.test.ts` (goldens), `packages/shell/test/hatches-surface.test.ts`, `packages/e2e/tests/history.spec.ts`: byte-identical to before slice 1 |

## Threat model

The harness's store holds the person's API tokens.

| # | Boundary | What enforces it | Test |
|---|---|---|---|
| S1 | A value never reaches a renderer | the view is `{ id, label, help?, set }` only; IPC answers fixed refusals; `set` answers `{ ok }` or a message without the value | `packages/mods/secrets/test/connections.test.ts` "set and delete change only the state, push the view, and no value in the view or any answer"; the e2e checks the page |
| S2 | Harness keys stay apart | harness keys under `_harness/`, which no `{ plugin }` owner can name; `harnessValues` never reads another owner's folder | `packages/shell/test/secrets/secret-store.test.ts` "a plugin can't read the harness's keys, nor the other way" |
| S3 | Only declared ids | `set`/`delete` refuse an id the manifest doesn't declare (found with `some`, never an object index); bounded strings at IPC | `packages/mods/secrets/test/connections-ipc.test.ts` "undeclared, too long or non-string ids are refused" |
| S4 | No storage in the clear | the `available()` gate; Linux `basic_text` counts as unavailable | `packages/shell/test/secrets/secret-store.test.ts` "harness keys refuse to store without encryption, and create nothing" |
| S5 | Links and hard links | the store's `lstat`/`O_NOFOLLOW`/`nlink` rules apply to `_harness/` | `packages/shell/test/secrets/secret-store.test.ts` "a linked _harness folder reads as no keys and is never written through" |
| S6 | Tests never touch the Keychain | fakes in unit tests; `HH_TEST_FAKE_SECRETS=1`, ignored in a packaged app, in the e2e | `test-hooks.test.ts` "fake secrets only when not packaged" |

## Known gaps

- **The broker keeps some of the plugins' wording**: without `BrokerGrant.refusals.host`, a refused host says "… is not declared in permissions.hosts" (the tool broker sets its own, "… is not declared in uses.hosts"), and an aborted fetch or command says "The sync run ended".
- **The store keeps the `{ plugin }` owner** and its methods, with no caller in the app: removing them is a later cleanup.
- **No per-profile keys**: one set of harness keys per harness, shared by every profile (Decision 9).

## Where to look

- `packages/mods/tools/src/broker/`: the core broker, its checks, `fetch` and `exec`. `tool-broker.ts`: the tools' adapter.
- `packages/shell/src/main/secrets/secret-store.ts`, `safe-storage.ts`, `test-crypto.ts`: the store, the OS crypto and the test crypto.
- `packages/shell/src/main/index.ts`: `secretStore()` and `secretCrypto`. `mods/core-secrets.ts`: `ctx.app.secrets`. `app-state.ts`: `AppState.connections`.
- `packages/shell/src/main/setup-steps.ts`: asks the mod that serves a step kind for its view and its completion.
- `packages/harness-sdk/src/secrets.ts`, `feature-mods.ts`, `setup.ts`, `index.ts`: the keys, the `connect` kind and their checks.
- The Connections half (controller, calls, tab, connect step) and its tests: `packages/mods/secrets/`.
- Tests: `packages/mods/tools/test/broker/`, `broker-fetch.test.ts`, `broker-exec.test.ts` and `tool-broker.test.ts` beside it; `packages/shell/test/secrets/`, `packages/shell/test/setup-steps.test.ts`, `packages/shell/test/test-hooks.test.ts`; `packages/harness-sdk/test/secrets.test.ts`, `setup.test.ts`; `packages/e2e/tests/connections.spec.ts`.
