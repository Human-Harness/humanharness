import type { TFunction } from "i18next";
import type { AppState, SearchSettingsTab } from "./client";
import { type BlockRegistry, appRegistry } from "./layout/registry";

// Settings' tabs, apart from the sheet: search's rows read them without loading the sheet's components. Mods (minimal-core
// spec §3.1) is a tab search doesn't open yet: `SearchSettingsTab` lives in the protocol's views.
/** The tabs the list places: the core's own, and two core mods' (Connections, Usage); every other tab is a mod's. */
type CoreTab = "general" | "harness" | "engine" | "models" | "mods" | "connections" | "jobs" | "usage";
export type SettingsTab = CoreTab | ModTab;
/** A tab a mod put in Settings (`ctx.settingsTab(name, …)`): its id is the name the mod gave it. */
export type ModTab = string & {};
/**
 * The tabs search may open (every tab but Mods). A mod's tab is offered too: search's command opens it by its id
 * (its `SearchSettingsTab` typing is the protocol's, which names only the core's tabs).
 */
export const searchable = (id: SettingsTab): id is SearchSettingsTab => id !== "mods";
/**
 * `harness` is the harness's own tab (manifest `settings`), right after General (harness-settings spec §4); Mods after
 * Models, always shown: it is core (minimal-core spec §3.1); Connections after Mods (tools spec §9); Jobs before Usage
 * (parallel spec §9).
 */
const TABS: SettingsTab[] = ["general", "harness", "engine", "models", "mods", "connections", "jobs", "usage"];
/**
 * The tabs this state shows (the sheet's own list, and search's: a row of a hidden tab isn't offered). Mods' tabs go
 * right after Models, before Mods, in the order they were registered, each while its `shown` says so; a name a core
 * tab has is not added twice.
 */
export function visibleTabs(state: AppState, registry: BlockRegistry = appRegistry): SettingsTab[] {
  const core = TABS.filter(
    (id) =>
      (id !== "models" || state.models !== undefined) &&
      (id !== "harness" || state.settings !== undefined || state.setup !== undefined) &&
      (id !== "jobs" || state.jobs !== undefined) &&
      // Connections is the secrets mod's tab and Usage the usage mod's: each keeps its place while its mod is on and shows.
      ((id !== "connections" && id !== "usage") || modTabs(registry).some((m) => m.name === id && (m.shown?.(state) ?? true))),
  );
  const own = modTabs(registry)
    .filter((m) => m.shown?.(state) ?? true)
    .map((m) => m.name)
    .filter((name, i, all) => !TABS.includes(name) && all.indexOf(name) === i);
  const at = core.indexOf("mods");
  return [...core.slice(0, at), ...own, ...core.slice(at)];
}

/** A screen inside the section: the top bar's Volver names the list and goes back to it (DESIGN.md "Settings"). */
export interface SettingsSub {
  label: string;
  back: () => void;
}

/** The Settings tabs mods registered. */
export const modTabs = (registry: BlockRegistry = appRegistry) => registry.slot("settingsTab");

/** A tab's name as its button says it; a mod's tab, its `label` (the sheet passes the names its `useLabel` gave in `own`). */
export function tabLabel(t: TFunction, state: AppState, id: SettingsTab, registry: BlockRegistry = appRegistry, own: Record<string, string> = {}): string {
  const mod = TABS.includes(id) ? undefined : modTabs(registry).find((m) => m.name === id);
  if (mod) return own[id] ?? mod.label;
  return id === "harness" ? (state.settings?.tab ?? t("settings.tabs.setup")) : id === "mods" ? t("mods.tab") : id === "connections" ? t("connections.tab") : id === "jobs" ? t("parallel.jobsTab") : t(`settings.tabs.${id}`);
}

