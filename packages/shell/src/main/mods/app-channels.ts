import { type LoadedHarness, hasBackend, hasSecrets, hasTools } from "@humanharness/harness-sdk";
import type { CoreSender } from "@humanharness/mod-sdk/core";
import type { InvokeChannel } from "@humanharness/protocol/channels";
import type { ModHost } from "./host";

/**
 * The app channels a core mod answers (`ctx.handle`): the reader's five, the nine of reviews and the file timeline's
 * three, all the documents mod's; then those of tools, secrets (Connections) and the backend.
 * Sidekick's 26 left for the mod's own channels in 1b, the context panel's seven in context-cleanup, search's two in
 * search-cleanup, language's five in language-channels, the folder move in folder-channels.
 */
export const MOD_APP_CHANNELS = [
  "hh:readDocument",
  "hh:readImage",
  "hh:documentsExist",
  "hh:watchDocument",
  "hh:unwatchDocument",
  "hh:reviewView",
  "hh:reviewSummaries",
  "hh:reviewAnswer",
  "hh:reviewComment",
  "hh:reviewEditDraft",
  "hh:reviewReopen",
  "hh:reviewSend",
  "hh:reviewApprove",
  "hh:reviewApprovedText",
  "hh:fileTimeline",
  "hh:fileDiff",
  "hh:fileRestore",
  "hh:toolsCall",
  "hh:toolsTrace",
  "hh:connectionsGet",
  "hh:connectionsSet",
  "hh:connectionsDelete",
  "hh:connectionsTest",
  "hh:backendCall",
  "hh:backendState",
  "hh:backendRestart",
] as const satisfies readonly InvokeChannel[];

type AppChannel = (typeof MOD_APP_CHANNELS)[number];

const notReady = () => ({ ok: false, reason: "not-ready" });
const connectionsOff = () => ({ ok: false, message: "Connections are off" });
/** Thrown, as the window's backend client has no other way to hear it; the preload keeps the message. */
const noBackend = () => {
  throw new Error("This harness has no backend");
};

/** What each call answers while the mod that handles it is off: what the window already handles. */
const OFF: Record<AppChannel, (args: unknown[]) => unknown> = {
  "hh:readDocument": () => ({ ok: false, reason: "not-ready" }),
  "hh:readImage": () => null,
  // One answer per path, as the window expects.
  "hh:documentsExist": ([paths]) => (Array.isArray(paths) ? paths.map(() => false) : []),
  "hh:watchDocument": () => null,
  "hh:unwatchDocument": () => undefined,
  "hh:reviewView": notReady,
  // One entry per path, as the window expects.
  "hh:reviewSummaries": ([paths]) => (Array.isArray(paths) ? paths.map(() => null) : []),
  "hh:reviewAnswer": notReady,
  "hh:reviewComment": notReady,
  "hh:reviewEditDraft": notReady,
  "hh:reviewReopen": notReady,
  "hh:reviewSend": notReady,
  "hh:reviewApprove": notReady,
  "hh:reviewApprovedText": notReady,
  "hh:fileTimeline": notReady,
  "hh:fileDiff": notReady,
  "hh:fileRestore": notReady,
  "hh:toolsCall": () => ({ ok: false, error: "Tools are off" }),
  "hh:toolsTrace": () => [],
  // The window shows that Connections can't be read.
  "hh:connectionsGet": () => null,
  "hh:connectionsSet": connectionsOff,
  "hh:connectionsDelete": connectionsOff,
  "hh:connectionsTest": connectionsOff,
  "hh:backendCall": noBackend,
  "hh:backendState": noBackend,
  "hh:backendRestart": noBackend,
};

type Declares = Pick<LoadedHarness, "tools" | "secrets" | "backend" | "setup">;
/** A channel that is leaving the core for a feature's mod: whose it is, and which harness has it at all (D0). */
interface Moved {
  mod: "tools" | "secrets" | "backend";
  declared(h: Declares): boolean;
}

const tools: Moved = { mod: "tools", declared: hasTools };
const secrets: Moved = { mod: "secrets", declared: hasSecrets };
/** Test is there only when a connect step names one. */
const secretsTest: Moved = { mod: "secrets", declared: (h) => hasSecrets(h) && (h.setup ?? []).some((s) => s.kind === "connect" && s.test !== undefined) };
const backend: Moved = { mod: "backend", declared: hasBackend };

const MOVED: Partial<Record<InvokeChannel, Moved>> = {
  "hh:toolsCall": tools,
  "hh:toolsTrace": tools,
  "hh:connectionsGet": secrets,
  "hh:connectionsSet": secrets,
  "hh:connectionsDelete": secrets,
  "hh:connectionsTest": secretsTest,
  "hh:backendCall": backend,
  "hh:backendState": backend,
  "hh:backendRestart": backend,
};

/** The core's own handlers of the moved channels, until their code leaves it. */
export type CoreAnswers = Map<InvokeChannel, (...args: unknown[]) => unknown>;

/**
 * Keeps the core's handler of a moved channel for `registerModAppChannels`, which registers it once for both: true when
 * kept, so the caller registers nothing (Electron takes one handler per channel).
 */
export function keepCoreAnswer(kept: CoreAnswers, channel: InvokeChannel, fn: (...args: never[]) => unknown): boolean {
  if (!MOVED[channel]) return false;
  kept.set(channel, fn as (...args: unknown[]) => unknown);
  return true;
}

export interface MovedChannels {
  /** The loaded harness: a moved channel is registered only when it declares the feature. */
  harness: Declares;
  core: CoreAnswers;
}

/**
 * Registers each of `MOD_APP_CHANNELS` to the mod host: the call reaches the core mod that handles it, with the window
 * that asked and its arguments. With no host, or no mod on that handles it (the mod is off), the call is answered as
 * data (`OFF`), not thrown (the backend's say, as ever, that there is none).
 *
 * A moved channel is registered only with `moved` and for a harness with its feature. Until a mod serves it, the core's
 * own handler answers it, unless that feature's mod is switched off.
 */
export function registerModAppChannels(
  handleFrom: (channel: InvokeChannel, fn: (sender: CoreSender, ...args: unknown[]) => unknown) => void,
  host: () => ModHost | null,
  moved?: MovedChannels,
): void {
  for (const channel of MOD_APP_CHANNELS) {
    const leaving = MOVED[channel];
    if (leaving && !(moved && leaving.declared(moved.harness))) continue;
    handleFrom(channel, (sender, ...args) => {
      const h = host();
      if (h?.handles(channel)) return h.channel(channel, args, sender);
      const core = leaving && !h?.switchedOff(leaving.mod) ? moved!.core.get(channel) : undefined;
      return core ? core(...args) : OFF[channel](args);
    });
  }
}
