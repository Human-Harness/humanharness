import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type CorePlaceProps, type CoreUiCtx, Quiet } from "@humanharness/ui";
import { defineMod } from "@humanharness/mod-sdk";
import { BackupNotice, MovePlaces, needsBackupNotice, useFolderMove } from "./ui/BackupNotice";

/** In `app.always`, drawing nothing: the folder is busy while a move runs, whatever is shown. */
function BusyFlag({ client, onChange, ctx }: CorePlaceProps & { ctx: CoreUiCtx }) {
  const { moving } = useFolderMove(client, onChange);
  useLayoutEffect(() => ctx.folderBusy(moving), [moving]);
  useLayoutEffect(() => () => ctx.folderBusy(false), []);
  return null;
}

/** Under the Folder row while its list is open. */
function Places({ client, state, onChange, id }: CorePlaceProps & { id: string }) {
  const move = useFolderMove(client, onChange);
  return (
    <div id={id}>
      <MovePlaces state={state} move={move} />
    </div>
  );
}

/**
 * The Folder row's "Move folder…", which opens the places under the row (the backup notice, when it shows, offers them
 * itself). The place under the row is taken only while there is something to show there.
 */
function MoveAction({ client, state, onChange, ctx }: CorePlaceProps & { ctx: CoreUiCtx }) {
  const { t } = useTranslation();
  const move = useFolderMove(client, onChange);
  const placesId = useId();
  const [open, setOpen] = useState(false);
  const offerMove = !needsBackupNotice(state);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const shown = open && offerMove;
  useLayoutEffect(() => {
    if (shown) return ctx.place("general.folderBelow", (props: CorePlaceProps) => <Places {...props} id={placesId} />);
  }, [shown]);
  // A move that worked closes the list (the folder row shows where it is now); focus stays on its toggle.
  useEffect(() => {
    if (!move.moved) return;
    setOpen(false);
    const active = document.activeElement;
    const lost = active === null || active === document.body || document.getElementById(placesId)?.contains(active) === true;
    if (lost && toggleRef.current?.isConnected) toggleRef.current.focus();
  }, [move.moved]);
  if (!offerMove) return null;
  return (
    <Quiet ref={toggleRef} aria-expanded={open} aria-controls={placesId} onClick={() => setOpen((o) => !o)}>
      {t("backup.moveFolder")}
    </Quiet>
  );
}

export default defineMod({
  id: "move-folder",
  ui: (mod) => {
    // A core mod: its places and the folder busy flag are not in mod-sdk's `UiCtx`.
    const ctx = mod as unknown as CoreUiCtx;
    ctx.place("app.always", (p: CorePlaceProps) => <BusyFlag {...p} ctx={ctx} />);
    ctx.place("general.folderAction", (p: CorePlaceProps) => <MoveAction {...p} ctx={ctx} />);
    ctx.place("general.notice", BackupNotice);
    ctx.place("home.notice", BackupNotice);
  },
});
