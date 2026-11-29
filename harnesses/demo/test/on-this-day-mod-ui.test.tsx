// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OverlayButtonProps, OverlayPanelProps } from "@humanharness/ui";
import mod from "../mods/on-this-day/src/ui";

// The demo's on-this-day mod, its ui part: the task bar button and the panel it opens, on a fake call.

afterEach(cleanup);

const ROWS = [
  { id: "1901-0", year: 1901, text: "The oldest one.", round: true },
  { id: "1969-1", year: 1969, text: "The newest one.", page: "https://en.wikipedia.org/wiki/Newest" },
];
const TODAY = { rows: ROWS, line: "125-year anniversary today", error: null };

type Overlay = { name: string; button: (p: OverlayButtonProps) => ReactNode; panel: (p: OverlayPanelProps) => ReactNode };

/** What the mod registers, and the button with the panel it opens, wired as the task view wires them. */
function mount(call: (name: string, payload?: unknown) => Promise<unknown>) {
  const overlays: Overlay[] = [];
  const blocks: string[] = [];
  mod.ui!({ id: "on-this-day", block: (name: string) => (blocks.push(name), () => {}), call, taskOverlay: (o: Overlay) => (overlays.push(o), () => {}) } as never);
  const { button: Button, panel: Panel } = overlays[0] as { button: (p: OverlayButtonProps) => React.JSX.Element; panel: (p: OverlayPanelProps) => React.JSX.Element };
  function Host() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button expanded={open} controls="otd" onOpen={() => setOpen(!open)} buttonRef={() => {}} />
        {open && (
          <aside id="otd">
            <Panel close={() => setOpen(false)} />
          </aside>
        )}
      </>
    );
  }
  render(<Host />);
  const open = () => fireEvent.click(screen.getByRole("button", { name: "On this day" }));
  return { overlays, blocks, open };
}
const answers = (by: Record<string, unknown>) => vi.fn(async (name: string, _payload?: unknown) => by[name]);

describe("the mod's overlay", () => {
  it("is one task view overlay named On this day, and no block", () => {
    const { overlays, blocks } = mount(answers({ events: TODAY }));
    expect(overlays.map((o) => o.name)).toEqual(["On this day"]);
    expect(blocks).toEqual([]);
  });

  it("registers nothing, and breaks nothing, in a ctx with no overlays (mod check)", () => {
    expect(() => mod.ui!({ id: "on-this-day", block: () => () => {} } as never)).not.toThrow();
  });

  it("has a quiet task bar button with the text only, which opens the events panel", async () => {
    const call = answers({ events: TODAY });
    const { open } = mount(call);
    const button = screen.getByRole("button", { name: "On this day" });
    expect(button.textContent).toBe("On this day");
    expect(button.querySelector("svg")).toBeNull();
    expect(button.className).toContain("rt-variant-ghost");
    expect(button.className).toContain("rt-r-size-1");
    expect(button.getAttribute("data-accent-color")).toBe("gray");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(call).not.toHaveBeenCalled();
    open();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-controls")).toBe("otd");
    expect(await screen.findByRole("table", { name: "On this day" })).toBeTruthy();
    expect(call).toHaveBeenCalledWith("events", undefined);
  });

  it("shows the anniversary line, the events newest first with their page as text, and marks the round one", async () => {
    const { open } = mount(answers({ events: TODAY }));
    open();
    expect(await screen.findByText("125-year anniversary today")).toBeTruthy();
    // The guide's table: inside a card.
    expect(screen.getByRole("table").closest(".rt-Card")).not.toBeNull();
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((r) => within(r).getByRole("rowheader").textContent)).toEqual(["1969", "1901"]);
    expect(rows[0].textContent).toContain("https://en.wikipedia.org/wiki/Newest");
    expect(screen.queryByRole("link")).toBeNull();
    expect(rows.map((r) => r.getAttribute("aria-current"))).toEqual([null, "true"]);
    expect(rows[1].style.background).toBe("var(--hh-active)");
    expect(rows[0].style.background).toBe("");
  });

  it("asks Explain for that row's year and the first 200 characters of its text, once per click", async () => {
    let done!: (v: unknown) => void;
    const call = vi.fn(async (name: string, _payload?: unknown): Promise<unknown> =>
      name === "events" ? { ...TODAY, rows: [{ id: "1-0", year: 1950, text: "z".repeat(300) }] } : new Promise((r) => (done = r)),
    );
    const { open } = mount(call);
    open();
    const explain = await screen.findByRole("button", { name: "Explain the event from 1950" });
    fireEvent.click(explain);
    fireEvent.click(explain);
    expect(call.mock.calls.filter((c) => c[0] === "explain")).toEqual([["explain", { year: 1950, text: "z".repeat(200) }]]);
    done({ error: null });
    await waitFor(() => expect((explain as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows why an Explain didn't start, until dismissed, and keeps the list", async () => {
    const { open } = mount(answers({ events: TODAY, explain: { error: "The app is closing" } }));
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Explain the event from 1901" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The app is closing");
    expect(screen.getByRole("table")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an error with Retry, which asks for a refresh", async () => {
    const call = answers({ events: { rows: [], line: "", error: "api.wikimedia.org answered 503" }, refresh: TODAY });
    const { open } = mount(call);
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("api.wikimedia.org answered 503");
    expect(screen.queryByText("No events today.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(call).toHaveBeenCalledWith("refresh", undefined);
  });

  it("shows a call that fails as an error with Retry too", async () => {
    const { open } = mount(async () => {
      throw new Error('Mod "on-this-day" is off');
    });
    open();
    expect((await screen.findByRole("alert")).textContent).toContain('Mod "on-this-day" is off');
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("says so when today has no events", async () => {
    const { open } = mount(answers({ events: { rows: [], line: "0 events today", error: null } }));
    open();
    expect(await screen.findByText("No events today.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("writes no markup of its own and opens nothing: the page link is text", () => {
    const panel = readFileSync(path.resolve(import.meta.dirname, "../mods/on-this-day/src/EventsPanel.tsx"), "utf8");
    expect(panel).not.toMatch(/<style|dangerouslySetInnerHTML|innerHTML|<a[\s>]|window\.open|className=/);
    expect(panel).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    expect(panel).not.toMatch(/@radix-ui/);
  });
});
