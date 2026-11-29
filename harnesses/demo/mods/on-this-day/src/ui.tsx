import { defineMod } from "@humanharness/mod-sdk";
import { type OverlayButtonProps, Rx } from "@humanharness/ui";
import { type Call, EventsPanel } from "./EventsPanel";

const NAME = "On this day";

/** The task bar button that opens the mod's overlay. */
function Button({ expanded, controls, onOpen, buttonRef }: OverlayButtonProps) {
  return (
    <Rx.Button variant="ghost" color="gray" size="1" ref={buttonRef} aria-expanded={expanded} {...(controls ? { "aria-controls": controls } : {})} onClick={onOpen}>
      {NAME}
    </Rx.Button>
  );
}

export default defineMod({
  id: "on-this-day",
  ui: (ctx) => {
    const call: Call = (name, payload) => ctx.call?.(name, payload) ?? Promise.reject(new Error("This app can't reach the mod."));
    const Panel = () => <EventsPanel call={call} />;
    ctx.taskOverlay?.({ name: NAME, button: Button, panel: Panel });
  },
});
