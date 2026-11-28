# Move folder

Moving the person's work folder from the app, mostly into a synced place so it has a copy online: "Move folder…" in
Settings › General, and the backup notice there and on Home. A move takes the files and their local history together.

Move folder is a core mod: it ships with the app and is off unless the harness declares it, with
`mods: { "move-folder": {} }` in its manifest. The person can also turn it on or off in Settings › Mods. With it off the
app offers no move and shows no backup notice, and Settings › General doesn't say the app moves the folder. The core
keeps the rest either way: the synced places at first launch, the backup status and "Remind me again" in Settings ›
General (`docs/architecture/history.md`, "Backup"), and the recovery at start-up of a move that was cut short, so it
works with the mod off too.

## What the person sees

- A quiet notice on Home and in Settings › General shows while the folder is `local` (`src/ui/BackupNotice.tsx`): "Move to <provider>" (with the account when there is one) for each synced place, "Choose another place…" or "I already have a copy". The folder keeps its name inside the place chosen. "I already have a copy" sets `backupDismissed` in the app config (a failed save shows a message; afterwards focus goes to a line saying the notice won't come back). "Remind me again", next to the status row in Settings › General, brings the notice back.
- Settings › General offers "Move folder…" next to the folder (when the notice isn't showing): the same synced places, without any the folder is already inside, and "Choose another place…". So the caption "the app moves it for you" holds whatever the backup status.
- The move is the window's (`useFolderMove`, one store per window), not one view's: closing Settings or changing tab keeps it on screen, and Home shows how it went. One status line is always there (`role="status"`, its text changes): while the folder moves it says not to close the app, and the buttons stay, disabled, with `aria-busy`. A failed move shows its own card in Spanish or English (`backup.moveError.*`: busy (a turn, a restore, a setup step or another move is running), exists, inside, unsuitable, no-space, no-permission, mismatch, failed; `pick` when the place picker can't open) and gives focus back to the button that started it, or to the card when that button is gone; the folder stays where it was. The window gets the app state after every attempt, failed or not.
- After a move the status line says where the folder is now (`backup.moved`), also when the new place is still only on this computer; when the old folder was kept (below), where it is (`backup.leftBehind`); and when the history stayed behind, that it follows at the next start (`backup.historyLeftBehind`).

## Moving the folder

The move is `precheckMove` and `moveFolder` (`src/main/move-folder.ts`), run inside the core's
`ctx.app.folder.exclusive` (`packages/shell/src/main/folder-exclusive.ts`) through `guardedMove`
(`packages/shell/src/main/guarded-move.ts`). The core does steps 0 and 2, holds off other work until the end and opens
the app again on whichever folder is its own. The journal and `recoverMove` are the core's too
(`packages/workspace/src/move-journal.ts`). The person's work is at stake, so every step keeps `from` intact until the
end, removes only what the move itself made, and never deletes anything for good.

0. Refuse while a turn, a task operation, a restore, an engine update or sign-out (a setup step that blocks turns) or another move runs (`busy`), or while the app quits.
1. Refuse the new place before anything else, touching nothing (`precheckMove`, run before the checkpoint turn so a bad place costs no turn, and again by `moveFolder`): a place inside the folder or containing it, compared as written and with links resolved (`inside`); a folder that is itself a link, or an earlier move not settled yet (its journal is still there) (`failed`); a place that exists (`exists`); one `checkFolder` refuses (`unsuitable`); less free space than the folder plus 5 % (at least 100 MB) (`no-space`). The folder's listing (relative paths, sizes, modification times, link targets) is taken here.
2. If a task is open, waiting, and has no note of its own yet nor a checkpoint note written after its last turn (tasks.json keeps `checkpointTurns`, the turn count when that note was written; an older file without it counts as stale), run the plan 3c checkpoint turn (`TaskManager.checkpointBeforeMove`: one quiet turn asking for `save_note`), because the move ends its engine session. A failed checkpoint is logged and the move goes on; the task then resumes from the notes there are (`docs/architecture/history.md`, "The open task after a move"). Quitting cancels the checkpoint, and the move then stops before copying (`busy`); so does an engine update or sign-out that started meanwhile. Then turns and restores are held off until the move ends (so is an engine change, and an update or sign-out of the engine in use), the last turn's writes are flushed and the runtime is closed. A harness backend stops with it (SIGTERM, SIGKILL after 3 s) and starts again once the move ends, moved, refused or failed, with an `init` for whichever folder is the app's then (`docs/architecture/hatches.md`, H2); a harness without `backend` runs no extra step.
3. Write the journal (`move-journal.json` in the app's data folder: `from`, `to`, the temporary place and the stage), then make the temporary place `<to>.hh-moving-<random>` next to the new place with a non-recursive `mkdir` (so it is never someone else's) and copy the folder inside it under its own name (`fs.cp`, keeping timestamps and links, never overwriting). Parent folders the move creates are removed again if it fails. A name clash inside the copy (two names the disk takes as one, by case or NFC/NFD) is `failed`, not `exists`.
4. Verify the copy there: same relative files and sizes (links by target); same bytes for the files the history tracks, hashed as streams (a tracked path the listing names differently, NFC against NFD, is hashed directly). A file that can't be read is `failed`, a difference is `mismatch`. Then the notes' `files:` entries that name the old place become relative (`relativizeNoteFiles`; a note it can't read or rewrite is skipped and logged).
5. Rename the copy to `to`, unless something took that place meanwhile (`exists`).
6. Save the new folder in the config (`ConfigStore.replaceFolder`).
7. Move the history data folder to the new folder's. A history the new place already has is set aside first as `<history>.replaced-<ms>` (whether or not the folder has a history yet); set-aside histories older than 30 days are pruned.
8. List the old folder again and compare with the listing from step 1. If anything was added, removed or changed (size or time), the old folder is kept and the window says where it is. Otherwise it goes to the system Trash (Electron's `shell.trashItem`); if that fails it is kept too, never deleted instead.

A failure before step 6 removes the temporary place (or the copy, once renamed) and the parents the move made, and the old folder stays the app's folder. A failure at step 7 (also a journal that can't record that the history moved) puts the config back on the old folder, then the history (when it had moved already) and a set-aside history, then removes the copy. If the config can't be put back, the copy stays the folder (the person never loses it): the move answers success with the old folder kept and, when the history hadn't moved yet, `historyLeftBehind`; it keeps its journal so the next start moves the history after it.

In a harness with profiles (`MoveDeps.subfolders`: the registry's ids, archived ones included) steps 4 and 7 run once per profile: each profile's tracked files are compared (prefixed with its id), its notes made relative and its history moved, and a failure at step 7 puts every moved history back. The journal then lists them from the start, `histories: [{ rel, setAside? }]`, and `recoverMove` settles each one; without profiles the journal is as before, and an older journal is read as before. In a profiles app with no active profile a move is refused as not set up: switch to a profile first.

The journal is written before each step (`copying`, `renaming`, `copied`, `config-saved`, `history-moved`) and cleared at the end. At startup, before anything opens the folder or its history, `recoverMove` settles a move a quit or crash cut short. The config decides: when it names the new place, the history is moved after it (a stale one set aside); when it names the old place, the copy the move made is removed (only once it was renamed into place, and only while the old folder is still there) and the history and a set-aside one are put back. The temporary place the journal names is removed; another `*.hh-moving-*` is left alone. The old folder is never removed at startup: it is logged as kept. A journal that can't be read is dropped without touching anything; while the config names no folder (or can't be read), nothing is touched and the journal stays for a later start.

While a move runs, quitting waits for it. From the moment turns are held (after the checkpoint turn, whose "Note: …" commit still goes in) until it ends, `hh:historyTasks` answers an empty list and no history is opened or created (`currentHistory` answers none); the tracked files are read only from a history that already exists.

One app runs per data folder: the app takes Electron's single-instance lock once its data folder is set (the lock is tied to it), so a second start can't run `recoverMove` under a move the first one is making. A second start quits and the running window comes to the front. Apps with other data folders (other harnesses, the end-to-end tests' sandboxes) run side by side.

## For agents

- `mod.json`: id `move-folder`, a `main` part and a `ui` part.
- `src/main.ts` runs only with `ctx.app`. It answers one call of its own, `move`, with `ctx.ipc`: the new place is
  checked as untrusted input, then `ctx.app.folder.exclusive` runs `precheckMove` before the checkpoint turn and
  `moveFolder` with the tools the core hands over. A refusal answers as data; a call while the app quits throws.
  `src/api.ts` is the ui's side of the call.
- `src/ui.tsx` draws in the core-only places `general.folderAction`, `general.folderBelow` (only while there is
  something to show), `general.notice` and `home.notice`, and keeps `ctx.folderBusy` on from `app.always` while a move
  runs, so Home's profile switcher is off.
- The texts of its screens (`backup.*`) stay in the core `en.json`.
- `test/`: the move itself (`move-folder.test.ts`), the mod's main (`main.test.ts`), the notice
  (`backup-notice.test.tsx`) and the ui's places (`ui.test.tsx`). The core's side is tested in
  `packages/shell/test/folder-exclusive.test.ts`, `packages/shell/test/guarded-move.test.ts` and
  `packages/workspace/test/move-journal.test.ts`.

## Known gaps

- A history the root kept before the harness added profiles is not moved by a folder move: no history tracks the root any more.
- A move whose history couldn't follow and whose config couldn't be put back leaves its journal, and the app runs on the copy until the next start. History writes meanwhile go to a new history at the new place, which `recoverMove` then sets aside (`<history>.replaced-<ms>`, kept 30 days) to move the old one in: those commits are only in the set-aside history.
- Copying into a File Provider folder (Google Drive, OneDrive, Dropbox) may make macOS ask the person for permission the first time. Not verified yet: check on a real Mac with each provider before release.
