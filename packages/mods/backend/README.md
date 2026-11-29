# Backend

Backend is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { backend: { entry: "./backend/index.ts" } }` in its manifest. A backend is the harness's own process for its screens, for work the window can't do and the agent shouldn't.

Its config is `entry`, the script the app runs. See `docs/architecture/hatches.md`.

## For agents

- `mod.json`: id `backend`, a `main` part only.
- `src/main.ts` runs only with `ctx.app` and an `entry`. It answers `hh:backendCall`, `hh:backendState` and
  `hh:backendRestart`, and pushes `hh:backendEvent` and `hh:backendStateChange`. The process starts when the app is
  set up (`on.appReady`), stops when the base is left (`on.baseLeave`), starts again after a folder move, a new folder
  or a profile switch (`on.baseRebase`), hears the scopes (`on.scopesChanged`), and stops for good when the app quits
  or the mod is turned off.
- `src/backend-wiring.ts` says when it starts and builds its `init` from `ctx.app.backend` (the base, scopes and
  usable links, the app's version and the launcher). `src/backend-ipc.ts` has the channels and the supervisor's
  wiring; `backend-supervisor.ts` the restarts; `backend-process.ts` and `backend-protocol.ts` the child process and
  its lines; `backend-log.ts` writes `backend.log`.
- Nothing here names an engine's folder or reads a credential (B9, checked in `test/backend-wiring.test.ts`).
- While this mod is off the channels answer as if the harness had none
  (`packages/shell/src/main/mods/app-channels.ts`).
- `packages/shell/src/main/backend/` re-exports these files. Its `backend-wiring.ts` is the app's side:
  `ctx.app.backend`, and the core's own wiring, which does nothing once this mod is there.
- The manifest side is `packages/harness-sdk/src/feature-mods.ts`.
- Tests are in `test/`; also `packages/shell/test/backend/backend-core.test.ts` and
  `packages/shell/test/mods/feature-core-mods.test.ts`.
