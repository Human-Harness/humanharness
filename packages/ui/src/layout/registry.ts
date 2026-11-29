import { type ComponentType, type ReactNode, createContext, createElement, useContext, useSyncExternalStore } from "react";
import type { ActionOption, AppState, HarnessClient, HistoryFileChange, SetupStepResult, SetupStepView, TaskView, UsageSummary } from "../client";
import type { IconName } from "../guide/icons";
import type { AppValue } from "./app";

/** What a mod's block gets: the `props` the layout gives it and the app (minimal-core spec §5.2). */
export interface BlockProps {
  props: Record<string, unknown>;
  app: AppValue;
}
export type BlockComponent = ComponentType<BlockProps>;

/** What every Settings part of a mod gets: the app's client and state. */
export interface SettingsAppProps {
  client: HarnessClient;
  state: AppState;
}
/** A mod's Settings tab: `openTab` goes to another tab (by its id). */
export interface SettingsTabProps extends SettingsAppProps {
  openTab(id: string): void;
}
/**
 * A mod's Settings tab, besides its component: `label` is its button's name; `shown` says whether this state shows it
 * (default: always); `useLabel`, a hook the sheet calls while it is open, gives a name that changes (default `label`).
 */
export interface SettingsTabOptions {
  label: string;
  shown?(state: AppState): boolean;
  useLabel?(app: SettingsAppProps): string;
}
/** A task row the Models tab draws the core's way: a level picker for the task `key` (its `models.tasks` entry). */
export interface ModelsTaskRow {
  key: string;
  label: string;
  description?: string;
}
/** A mod's row in Settings › Models: `taskRow` draws a task row like the core's own. */
export interface ModelsRowProps extends SettingsAppProps {
  taskRow(row: ModelsTaskRow): ReactNode;
}
/** A mod's line in Settings › Usage: the usage the tab read (null until it is read). */
export interface UsageRowProps extends SettingsAppProps {
  usage: UsageSummary | null;
}
/** What a mod's row gets: the app's client and state, and its place's own (`taskRow` in Models, `usage` in Usage). */
export type RowProps = SettingsAppProps & Partial<Pick<ModelsRowProps, "taskRow"> & Pick<UsageRowProps, "usage">>;
/** A mod's row, besides its component: `shown` says whether it has something to draw (default: always). */
export interface RowOptions {
  shown?(props: RowProps): boolean;
}
/**
 * The core-only places a core mod's `place` draws in (mods step 5), each where the core's own piece is today:
 * Settings › General's first row (a row: it always draws), the folder row's actions after Reveal, under that row, and
 * a notice between Profiles and About; Home's offer between the one-step-missing callout and Start, and a notice after
 * Pick up. `general.folderBelow` keeps room under the row for what is there: take the part away (its disposer) while
 * it has nothing to show. `app.screen` is inside the screen (`.hh-screen`), after it: hidden and inert while Settings
 * is open (the backend's card).
 */
export type CorePlace = "general.first" | "general.folderAction" | "general.folderBelow" | "general.notice" | "home.offer" | "home.notice" | "setup.folderIntro" | "app.screen" | "app.always";
/** What a core-only place's part gets: the app's client and state, and the way to say the state changed. */
export interface CorePlaceProps extends SettingsAppProps {
  onChange(state: AppState): void;
  /** `home.offer` only: Home is ready (set up, the engine connected, Start offered). */
  ready?: boolean;
  /** `home.offer` only: puts focus on Start. */
  focusStart?(): void;
  /** `app.always` only: the harness's English strings. */
  harnessStrings?: Record<string, unknown>;
}
/** What a setup step kind's body gets: the app, its step, and the harness's block components for a chat. */
export interface SetupStepKindProps {
  client: HarnessClient;
  state: AppState;
  step: SetupStepView;
  /**
   * The chat's block components (`Message`'s own `BlockProps`), for the body to hand on as they are. Untyped here:
   * naming that type would put the whole chat in hh.d.ts, which declares this file.
   */
  blocks: Record<string, ComponentType<any>>;
  stateBlocks: string[];
  /** For a kind that `reportsReady`: whether Next may be pressed. The same function for the step's whole life. */
  onReady(ready: boolean): void;
}
/**
 * A core mod's setup step kind on the setup screen (mods step 5): the step's `Body` under its head, and its Next.
 * `busy` says Next waits; `next` is what Next does, and an ok answer moves the setup on. Both get the open tasks.
 */
export interface SetupStepKind {
  Body: ComponentType<SetupStepKindProps>;
  busy(o: { step: SetupStepView; tasks: TaskView | null }): boolean;
  /**
   * Next also waits until the body says `onReady(true)`, and takes focus when that follows an `onReady(false)`: a body
   * that is ready from its first word leaves the focus where it was.
   */
  reportsReady?: boolean;
  /** The key of the text for a Next refused as incomplete (default: the core's own). */
  incomplete?: string;
  next(o: { step: SetupStepView; client: HarnessClient; tasks: TaskView | null }): Promise<SetupStepResult>;
}
/** Where a mod's `row` goes: Settings › Models' task rows, or Settings › Usage's lines apart from the tasks. */
export type RowPlace = "models" | "usage";
/** A mod's piece in the task bar: the open task's id, or null. */
export interface TaskBarProps {
  task: string | null;
}
/** The button that opens a mod's right overlay, in the task bar. */
export interface OverlayButtonProps {
  expanded: boolean;
  /** The overlay's element id (for `aria-controls`). */
  controls: string;
  onOpen(): void;
  /** Put on the button: a close gives it focus back. */
  buttonRef(el: HTMLElement | null): void;
}
/** A mod's right overlay's content. */
export interface OverlayPanelProps {
  close(): void;
}
/** What a mod's review of a send says: send it as it is, or hold it (the mod shows why; the draft stays). */
export type ReviewVerdict = "send" | "hold";
/**
 * A mod's reviewer for the composer and the answer form: Enter reviews first (with the countdown and Send now), ⌥⏎
 * forces a review, ⌘⏎ sends at once. `signal` aborts when the person sends at once or the form goes.
 */
export interface ComposerReviewer {
  /** Spans of the draft to underline, `[start, end)`. */
  marks?(draft: string): readonly (readonly [number, number])[];
  review(text: string, signal: AbortSignal, o: { force: boolean; answer: boolean }): Promise<ReviewVerdict>;
  /** The longest wait for a review, in seconds, or "always" (default 6). */
  wait?: number | "always";
}

/**
 * What a mod's task page gets: the props the core's History panel gets, plus the client. `onBack` goes back to the
 * chat; `onRestored` says a restore went through (the chat notes it and refreshes); `onOpenFile` opens a changed file.
 */
export interface TaskPageProps {
  client: HarnessClient;
  actions: Record<string, ActionOption>;
  /** A past task search asked the page to open at. */
  openTask?: string;
  currentTask?: string;
  undoByFiles?: boolean;
  jobs?: { id: string; label: string }[];
  linkedFolders?: Record<string, { label: string }>;
  /** Going back is not allowed while a turn is live. */
  disabled: boolean;
  onBack(): void;
  onRestored(kind: "task" | "point"): void;
  onOpenFile(path: string, kind: HistoryFileChange["kind"]): void;
}
/** A mod's task page: its rail entry (icon and label) and the title the page takes the work screen with. */
export interface TaskPageOptions {
  name: string;
  rail: { icon: IconName; label: string };
  title: string;
}

/**
 * A file the task view opens: a `.md` link, a card, a History link, `client.openDocument` and the rest. `agent` names
 * who wrote it (a card), `timeline` asks for the document with its history shown, `historyOnly` for the history alone
 * (a file that is not a `.md`, or was deleted).
 */
export interface FileTarget {
  path: string;
  anchor?: string;
  agent?: string;
  timeline?: boolean;
  historyOnly?: boolean;
}
/** What a mod's panel in the reader's slot gets: what it was opened with, and the task view's side of the slot. */
export interface PanelProps {
  /** What `open(props)` was last given. */
  props: unknown;
  client: HarnessClient;
  state: AppState;
  /** A turn runs, or the task is saving its note. */
  busy: boolean;
  /** The panel takes the whole body. */
  full: boolean;
  onFull(full: boolean): void;
  onClose(): void;
  /** Opens a file the way the chat does. */
  openFile(target: FileTarget): void;
  /** A file the chat has a card for is gone: the chat checks its cards again. */
  onMissing(): void;
  /** The task view is quiet (`taskView.quiet`). */
  quiet: boolean;
}

/** What each slot holds, by kind; each entry names the mod that registered it. */
export interface Slots {
  settingsTab: { mod: string; name: string; Component: ComponentType<SettingsTabProps> } & SettingsTabOptions;
  row: { mod: string; place: RowPlace; Component: ComponentType<RowProps> } & RowOptions;
  taskBar: { mod: string; Component: ComponentType<TaskBarProps> };
  taskOverlay: { mod: string; name: string; Button: ComponentType<OverlayButtonProps>; Panel: ComponentType<OverlayPanelProps> };
  composer: { mod: string; reviewer: ComposerReviewer };
  taskPage: { mod: string; name: string; rail: TaskPageOptions["rail"]; title: string; Page: ComponentType<TaskPageProps> };
  /** What opens files; the last one counts. */
  opener: { mod: string; open(target: FileTarget): void };
  /** The panel open in the reader's slot (one at a time). */
  openPanel: { mod: string; Component: ComponentType<PanelProps>; props: unknown; close(): void };
  /** Holds the task view quiet while it is there. */
  quiet: { mod: string; end(): void };
  /** A core mod's part in one of the core-only places; `key` tells two of one mod apart. */
  place: { mod: string; key: string; place: CorePlace; Component: ComponentType<CorePlaceProps> };
  /** Core only: what draws a setup step of `kind`; the first one counts. */
  setupStep: { mod: string; kind: string } & SetupStepKind;
  /** Core only: while one is there, the folder is busy (Home's profile switcher is off). */
  folderBusy: { mod: string };
  /** Core only: the app's generated texts, awaited before its first words; the first one counts. */
  bootStrings: { mod: string; strings(language: string, english: Record<string, unknown>, client: HarnessClient): Promise<Record<string, string>> };
}
export type SlotKind = keyof Slots;

/** The blocks mods registered, by mod id and block name, and the parts they put in the core's slots. */
export interface BlockRegistry {
  /** Registers `Component` as `modId`'s block `name`; the disposer takes it away again (only if it is still that one). */
  register(modId: string, name: string, Component: BlockComponent): () => void;
  get(modId: string, name: string): BlockComponent | undefined;
  /** Puts `entry` in the slot `kind`, after the ones there; the disposer takes it away again. */
  add<K extends SlotKind>(kind: K, entry: Slots[K]): () => void;
  /** What the slot `kind` holds, in the order it was put there. */
  slot<K extends SlotKind>(kind: K): readonly Slots[K][];
  /** Calls `listener` on each change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** A number that changes on each change (for `useSyncExternalStore`). */
  version(): number;
}

export function createBlockRegistry(): BlockRegistry {
  const blocks = new Map<string, BlockComponent>();
  const slots: { [K in SlotKind]: Slots[K][] } = { settingsTab: [], row: [], taskBar: [], taskOverlay: [], composer: [], taskPage: [], opener: [], openPanel: [], quiet: [], place: [], folderBusy: [], bootStrings: [], setupStep: [] };
  const listeners = new Set<() => void>();
  let version = 0;
  const key = (modId: string, name: string) => `${modId}/${name}`;
  const changed = () => {
    version += 1;
    for (const l of listeners) l();
  };
  return {
    register(modId, name, Component) {
      const k = key(modId, name);
      blocks.set(k, Component);
      changed();
      return () => {
        if (blocks.get(k) !== Component) return;
        blocks.delete(k);
        changed();
      };
    },
    get: (modId, name) => blocks.get(key(modId, name)),
    add(kind, entry) {
      // A fresh list on each change: a render that read the old one keeps it whole.
      slots[kind] = [...slots[kind], entry] as never;
      changed();
      return () => {
        const list = slots[kind] as unknown[];
        if (!list.includes(entry)) return;
        slots[kind] = list.filter((e) => e !== entry) as never;
        changed();
      };
    },
    slot: (kind) => slots[kind],
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    version: () => version,
  };
}

/** The app's own registry: the one the screen uses unless a `ModBlocksProvider` gives another. */
export const appRegistry = createBlockRegistry();

/** Registers a block in the app's registry; returns the disposer. */
export const registerBlock = (modId: string, name: string, Component: BlockComponent): (() => void) => appRegistry.register(modId, name, Component);
/** The block `modId` registered as `name` in the app's registry. */
export const blockFor = (modId: string, name: string): BlockComponent | undefined => appRegistry.get(modId, name);

const BlocksContext = createContext<BlockRegistry>(appRegistry);

/** Gives the layout under it another registry (tests give their own). */
export function ModBlocksProvider({ registry, children }: { registry: BlockRegistry; children: ReactNode }) {
  return createElement(BlocksContext.Provider, { value: registry }, children);
}

/** The registry in use; the caller redraws when a block is registered or taken away. */
export function useBlocks(): BlockRegistry {
  const registry = useContext(BlocksContext);
  useSyncExternalStore(registry.subscribe, registry.version);
  return registry;
}
