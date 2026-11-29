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
/** A channel only some harnesses have at all (D0): whether `h` declares the feature its mod brings. */
type Needs = (h: Declares) => boolean;

/** Test is there only when a connect step names one. */
const secretsTest: Needs = (h) => hasSecrets(h) && (h.setup ?? []).some((s) => s.kind === "connect" && s.test !== undefined);

const NEEDS: Partial<Record<InvokeChannel, Needs>> = {
  "hh:toolsCall": hasTools,
  "hh:toolsTrace": hasTools,
  "hh:connectionsGet": hasSecrets,
  "hh:connectionsSet": hasSecrets,
  "hh:connectionsDelete": hasSecrets,
  "hh:connectionsTest": secretsTest,
  "hh:backendCall": hasBackend,
  "hh:backendState": hasBackend,
  "hh:backendRestart": hasBackend,
};

/**
 * Registers each of `MOD_APP_CHANNELS` to the mod host: the call reaches the core mod that handles it, with the window
 * that asked and its arguments. With no host, or no mod on that handles it (the mod is off), the call is answered as
 * data (`OFF`), not thrown (the backend's say, as ever, that there is none).
 *
 * A channel of a harness's feature is registered only for a `harness` that declares it.
 */
export function registerModAppChannels(
  handleFrom: (channel: InvokeChannel, fn: (sender: CoreSender, ...args: unknown[]) => unknown) => void,
  host: () => ModHost | null,
  harness?: Declares,
): void {
  for (const channel of MOD_APP_CHANNELS) {
    const needs = NEEDS[channel];
    if (needs && !(harness && needs(harness))) continue;
    handleFrom(channel, (sender, ...args) => {
      const h = host();
      return h?.handles(channel) ? h.channel(channel, args, sender) : OFF[channel](args);
    });
  }
}
