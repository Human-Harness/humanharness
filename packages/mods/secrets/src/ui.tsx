import { type CoreUiCtx, type SetupStepKind } from "@humanharness/ui";
import { defineMod } from "@humanharness/mod-sdk";
import { type ConnectionsApi, connectionsApi } from "./api";
import { ConnectStep } from "./ui/ConnectStep";
import { ConnectionsTab } from "./ui/ConnectionsTab";

/** A `connect` step on the setup screen (tools spec §9): one field per key it lists. Its Next waits for every one. */
const connect = (api: ConnectionsApi): SetupStepKind => ({
  Body: (props) => <ConnectStep api={api} step={props.step} onReady={props.onReady} />,
  busy: () => false,
  reportsReady: true,
  // A catalog key: what the screen says when main refuses to complete the step.
  incomplete: "connections.stepIncomplete",
  next: ({ step, client }) => client.setupSteps.complete(step.id),
});

export default defineMod({
  id: "secrets",
  ui: (mod) => {
    // A core mod: a labelled Settings tab and setup step kinds are not in mod-sdk's `UiCtx`.
    const ctx = mod as unknown as CoreUiCtx;
    // One api for the mod's life: the screens fetch again when it changes.
    const api = connectionsApi(mod);
    // Settings › Connections: the tab draws with the mod's calls only.
    const Tab = () => <ConnectionsTab api={api} />;
    // Settings' tab strip keeps its own label and place for `connections`; this label names the tab for search.
    ctx.settingsTab("connections", Tab, {
      label: "Connections",
      shown: (state) => state.connections !== undefined,
    });
    ctx.setupStep("connect", connect(api));
  },
});
