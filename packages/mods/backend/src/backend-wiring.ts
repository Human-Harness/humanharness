import { promises as fs } from "node:fs";
import type { BackendInit } from "@humanharness/harness-sdk";
import type { ScopeEntry } from "@humanharness/workspace";
import { BackendGeneration, backendInit, usableLinks } from "./backend-ipc";
import type { BackendSupervisor } from "./backend-supervisor";

/** What a backend's `init` is built from, in the base the app is in now (`ctx.app.backend.base()`). */
export interface BackendBase {
  base: string;
  language: string;
  /** With profiles, the active profile's id. */
  profile?: string;
  /** The base's scopes; none without scopes. */
  scopes: ScopeEntry[];
  /** Scope `id`'s entries as a turn would use their links now (the scope access's checks); absent without linked folders. */
  links?: (id: string) => Promise<ScopeEntry[]>;
}

/**
 * The backend's `init` from what the app says of its base (hatches Decisions 3, 4), its data folder made; null before
 * setup.
 */
export async function backendInitIn(
  from: BackendBase | null,
  o: { coreVersion: string; userData: string; mock: boolean },
): Promise<BackendInit | null> {
  if (!from) return null;
  const init = backendInit({
    base: from.base,
    scopes: from.scopes,
    ...(from.links ? { links: await usableLinks(from.scopes, from.links) } : {}),
    language: from.language,
    coreVersion: o.coreVersion,
    userData: o.userData,
    ...(from.profile ? { profile: from.profile } : {}),
    mock: o.mock,
  });
  await fs.mkdir(init.dataDir, { recursive: true });
  return init;
}

/** The harness backend's start, rebase, scopes update and stop as the app's base changes (hatches spec §4). */
export interface BackendWiring {
  backendReady(): Promise<void>;
  backendRebase(): Promise<void>;
  backendScopes(): Promise<void>;
  backendLeaveBase(): Promise<void>;
}

/** What the wiring reads, each time a call needs it. */
export interface BackendWiringSources {
  /** The supervisor to drive; null without a backend. */
  backend(): Pick<BackendSupervisor, "start" | "rebase" | "scopesChanged" | "stop"> | null;
  /** The app is quitting: nothing starts. */
  quitting(): boolean;
  /** The backend's `init` for the base the app is in now (backendInitIn); null before setup. */
  initNow(): Promise<BackendInit | null>;
}

export function createBackendWiring(d: BackendWiringSources): BackendWiring {
  /** The backend was started here (Decision 5): from then on a base change is a rebase. */
  let backendStarted = false;
  /** Bumped when the backend's base changes: a scopes update read before it is stale and dropped. */
  const backendGen = new BackendGeneration();
  const initNow = () => d.initNow();

  /** The backend starts the first time the app is set up in this process (Decision 5); never while quitting. */
  async function backendReady(): Promise<void> {
    const b = d.backend();
    if (!b || d.quitting() || backendStarted) return;
    backendGen.bump();
    // Null when another start, rebase or profile switch began meanwhile: that one's base wins.
    const init = await backendGen.readFresh(initNow);
    if (!init || d.quitting() || backendStarted) return;
    backendStarted = true;
    await b.start(init);
  }

  /** The base changed (profile switch, another folder, a move's end): a started backend starts again there. */
  async function backendRebase(): Promise<void> {
    const b = d.backend();
    if (!b || d.quitting()) return;
    if (!backendStarted) return backendReady();
    backendGen.bump();
    // Null when a later rebase or profile switch began meanwhile: this base is already stale.
    const init = await backendGen.readFresh(initNow);
    if (init && !d.quitting()) await b.rebase(init);
  }

  async function backendScopes(): Promise<void> {
    const b = d.backend();
    if (!b || !backendStarted || d.quitting()) return;
    // Null when a rebase began meanwhile: its own init is newer than these scopes.
    const init = await backendGen.readFresh(initNow);
    // The supervisor drops scopes of another folder (Settings changed it; the rebase comes after).
    if (init) b.scopesChanged(init.scopes, init.folder);
  }

  /** A profile switch begins: a started backend stops before anything reads the new base (backendRebase starts it). */
  async function backendLeaveBase(): Promise<void> {
    backendGen.bump();
    const b = d.backend();
    if (b && backendStarted) await b.stop().catch((err: unknown) => console.error("Could not stop the backend", err));
  }

  return { backendReady, backendRebase, backendScopes, backendLeaveBase };
}
