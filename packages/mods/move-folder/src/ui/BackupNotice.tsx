import { type ReactNode, type RefObject, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { type AppState, type HarnessClient, type MoveError, Rx, type SyncLocationView } from "@humanharness/ui";
import type { MoveApi } from "../api";

/** The folder's own name (its last path segment): it keeps it when it moves. */
const folderName = (folder: string) => folder.replace(/\/+$/, "").split("/").pop() || folder;
const parentOf = (folder: string) => folder.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";
const inside = (place: string, name: string) => `${place.replace(/\/+$/, "")}/${name}`;
/** The folder is the place or anywhere under it. */
const within = (folder: string, place: string) => {
  const p = place.replace(/\/+$/, "");
  return folder === p || folder.startsWith(`${p}/`);
};

/** The notice shows when the folder is only on this computer and the person hasn't said they keep a copy. */
export function needsBackupNotice(state: AppState): boolean {
  return Boolean(state.config.folder) && state.backup?.status?.kind === "local" && state.config.backupDismissed !== true;
}

/** Why a move didn't happen: what the main process said, or the place picker didn't open ("pick"). */
export type MoveProblem = MoveError | "pick";

/**
 * Moving the folder (spec 3d §2), one per window so a move in progress, its failure and how it ended survive a change
 * of view: closing Settings, another tab, Home.
 */
export interface FolderMove {
  moving: boolean;
  error: MoveProblem | null;
  /** The last move that worked: where the folder is now, and what stayed behind. */
  moved: { folder: string; leftBehind?: string; historyLeftBehind: boolean } | null;
  /** Counts failed moves: focus goes back once the buttons are enabled again. */
  failures: number;
  /** The control that started the last move. */
  trigger: RefObject<HTMLElement | null>;
  move(to: string): Promise<void>;
  /** The person picks the place; the folder goes inside it with its own name (the main process checks the place). */
  chooseAnother(folder: string): Promise<void>;
}

/** What a window's move shows, and what outlives the views that show it. */
interface Store {
  view: Pick<FolderMove, "moving" | "error" | "moved" | "failures">;
  readonly trigger: { current: HTMLElement | null };
  running: boolean;
  readonly listeners: Set<() => void>;
}

const stores = new WeakMap<HarnessClient, Store>();

function storeFor(client: HarnessClient): Store {
  let store = stores.get(client);
  if (!store) {
    store = { view: { moving: false, error: null, moved: null, failures: 0 }, trigger: { current: null }, running: false, listeners: new Set() };
    stores.set(client, store);
  }
  return store;
}

function publish(store: Store, change: Partial<Store["view"]>) {
  store.view = { ...store.view, ...change };
  for (const heard of store.listeners) heard();
}

export function useFolderMove(client: HarnessClient, api: MoveApi, onChange: (s: AppState) => void): FolderMove {
  const store = storeFor(client);
  const view = useSyncExternalStore(
    (heard) => {
      store.listeners.add(heard);
      return () => void store.listeners.delete(heard);
    },
    () => store.view,
  );
  const { trigger } = store;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const fail = (problem: MoveProblem) => {
    publish(store, { error: problem, failures: store.view.failures + 1 });
  };
  const focused = () => (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const run = async (to: string, from: HTMLElement | null) => {
    if (store.running) return;
    store.running = true;
    trigger.current = from;
    publish(store, { moving: true, error: null, moved: null });
    try {
      const result = await api.move(to);
      if (result.ok) {
        publish(store, {
          moved: {
            folder: result.state.config.folder ?? to,
            ...(result.leftBehind ? { leftBehind: result.leftBehind } : {}),
            historyLeftBehind: result.historyLeftBehind === true,
          },
        });
        onChangeRef.current(result.state);
      } else {
        fail(result.error);
        // The state as it is now: the folder stayed, but what the window shows may be stale.
        if (result.state) onChangeRef.current(result.state);
      }
    } catch {
      fail("failed");
    } finally {
      store.running = false;
      publish(store, { moving: false });
    }
  };

  return {
    ...view,
    trigger,
    move: (to) => run(to, focused()),
    chooseAnother: async (folder) => {
      if (store.running) return;
      const from = focused();
      let picked;
      try {
        picked = await client.pickFolder(parentOf(folder));
      } catch {
        trigger.current = from;
        publish(store, { moved: null });
        return fail("pick");
      }
      if (picked) await run(inside(picked.folder, folderName(folder)), from);
    },
  };
}

/** The places the folder can move to: each synced place (but one it is anywhere inside) and "Choose another place…". */
export function MovePlaces({ state, move, children }: { state: AppState; move: FolderMove; children?: ReactNode }) {
  const { t } = useTranslation();
  const folder = state.config.folder;
  if (!folder) return null;
  // Two accounts of one provider would read the same: the account tells them apart.
  const moveLabel = (l: SyncLocationView) => {
    const provider = t(`backup.provider.${l.provider}`);
    return l.account ? t("backup.moveToAccount", { provider, account: l.account }) : t("backup.moveTo", { provider });
  };
  const places = (state.backup?.locations ?? []).filter((l) => !within(folder, l.path));
  // A notice's buttons are secondaries with a border (DESIGN.md "Callout").
  return (
    <Rx.Flex wrap="wrap" gap="2" aria-busy={move.moving}>
      {places.map((l) => (
        <Rx.Button key={l.path} size="1" variant="outline" color="gray" disabled={move.moving} onClick={() => void move.move(inside(l.path, folderName(folder)))}>
          {moveLabel(l)}
        </Rx.Button>
      ))}
      <Rx.Button size="1" variant="outline" color="gray" disabled={move.moving} onClick={() => void move.chooseAnother(folder)}>
        {t("backup.chooseAnother")}
      </Rx.Button>
      {children}
    </Rx.Flex>
  );
}

const inert = (el: Element) => el.closest("[inert]") !== null;

/**
 * The quiet backup notice (spec 3d §2): move the folder to a synced place or another place the person picks,
 * or say there is already a copy. Its status line is always there (screen readers hear it change): a move
 * running, where the folder is now and what stayed behind. Each failed move shows its own message; the
 * folder stays where it was.
 */
export function BackupNotice({ client, api, state, onChange }: { client: HarnessClient; api: MoveApi; state: AppState; onChange: (s: AppState) => void }) {
  const { t } = useTranslation();
  const move = useFolderMove(client, api, onChange);
  const [dismissFailed, setDismissFailed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const handled = useRef(move.failures);
  const folder = state.config.folder;
  const show = needsBackupNotice(state);

  // A failed move: focus goes back to the button that started it, or to the message when that button is gone.
  useEffect(() => {
    if (move.moving || move.failures === handled.current) return;
    handled.current = move.failures;
    const alert = alertRef.current;
    if (!alert || inert(alert)) return;
    const from = move.trigger.current;
    if (from?.isConnected && !(from as HTMLButtonElement).disabled && !inert(from)) from.focus();
    else alert.focus();
  }, [move.failures, move.moving]);

  // "I already have a copy": the notice goes away, so focus goes to the line saying what happened.
  useEffect(() => {
    if (dismissed && !show && statusRef.current && !inert(statusRef.current)) statusRef.current.focus();
  }, [dismissed, show]);

  if (!folder) return null;

  const dismiss = () => {
    setDismissFailed(false);
    client.saveConfig({ backupDismissed: true }).then(
      (s) => {
        setDismissed(true);
        onChange(s);
      },
      () => setDismissFailed(true),
    );
  };

  const moved = move.moved;
  const status = move.moving
    ? t("backup.moving")
    : moved
      ? [
          t("backup.moved", { path: moved.folder }),
          ...(moved.leftBehind ? [t("backup.leftBehind", { path: moved.leftBehind })] : []),
          ...(moved.historyLeftBehind ? [t("backup.historyLeftBehind")] : []),
        ].join(" ")
      : dismissed && !show
        ? t("backup.dismissedNow")
        : "";
  const problem = move.error ? t(`backup.moveError.${move.error}`) : dismissFailed && show ? t("backup.dismissError") : null;

  // The notice comes and goes; the status line and the alert keep their places, so the status stays mounted.
  return (
    <>
      {show && (
        // Callout.Root can't take asChild (its Slot lands on a context provider), so it is the region itself.
        <Rx.Callout.Root color="gray" className="hh-home-box" role="region" aria-label={t("backup.title")}>
          <Rx.Callout.Text>{t("backup.notice")}</Rx.Callout.Text>
          <MovePlaces state={state} move={move}>
            <Rx.Button size="1" variant="outline" color="gray" disabled={move.moving} onClick={dismiss}>
              {t("backup.dismiss")}
            </Rx.Button>
          </MovePlaces>
        </Rx.Callout.Root>
      )}
      <Rx.Text as="p" size="1" color="gray" ref={statusRef} className="hh-backup-status" role="status" tabIndex={-1}>
        {status}
      </Rx.Text>
      {problem && (
        <Rx.Callout.Root color="red" className="hh-home-box" ref={alertRef} role="alert" tabIndex={-1}>
          <Rx.Callout.Text>{problem}</Rx.Callout.Text>
        </Rx.Callout.Root>
      )}
    </>
  );
}
