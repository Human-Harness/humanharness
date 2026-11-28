// @vitest-environment happy-dom
// The mod's UI as the app draws it: its parts in the core's places, and the folder busy flag while a move runs.
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ModBlocksProvider, createBlockRegistry } from "@humanharness/ui";
import homeMod from "../../home/src/ui";
import { HarnessApp } from "../../../ui/src/HarnessApp";
import { FakeClient } from "../../../ui/test/fake-client";
import { moveFolderRegistry } from "../../../ui/test/move-folder-mod";
import { renderIn } from "../../../ui/test/render";

afterEach(cleanup);

const fixed = "Don't move or rename it by hand: the app moves it for you, with its history.";
const ready = { language: "en" as const, folder: "/Users/me/Documents/Family", engineId: "claude", profile: "sofi" };
const drive = "/Users/me/Library/CloudStorage/GoogleDrive-me@example.com/My Drive";

/** A set-up app with profiles, on a folder that is only on this computer. */
function family() {
  const client = new FakeClient(ready);
  client.state = {
    ...client.state,
    profiles: { label: "student", form: { fields: [] } },
    backup: { status: { kind: "local" }, locations: [{ provider: "google-drive", path: drive, suggested: `${drive}/Family` }] },
  };
  client.profileList = ["sofi", "tomas"].map((id) => ({ id, title: id, createdAt: "2026-10-27T10:00:00.000Z", archived: false }));
  return client;
}

async function app(client: FakeClient, withMove = true) {
  const registry = createBlockRegistry();
  homeMod.ui?.({ id: "home", block: (name: string, component: never) => registry.register("home", name, component) } as never);
  if (withMove) moveFolderRegistry(registry);
  await renderIn(
    "en",
    <ModBlocksProvider registry={registry}>
      <HarnessApp client={client} />
    </ModBlocksProvider>,
    { theme: true },
  );
  return registry;
}

const switcher = async () => (await screen.findByRole("combobox", { name: "Choose student" })) as HTMLSelectElement;
const openSettings = () => {
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  return screen.getByRole("main", { name: "Settings" });
};

describe("the move-folder mod's UI", () => {
  it("disables Home's profile switcher while the folder moves", async () => {
    const client = family();
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const move = client.moveFolder.bind(client);
    client.moveFolder = async (to: string) => {
      await gate;
      return move(to);
    };
    const registry = await app(client);
    expect((await switcher()).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Move to Google Drive" }));
    await waitFor(async () => expect((await switcher()).disabled).toBe(true));
    expect((screen.getByRole("button", { name: "Add student" }) as HTMLButtonElement).disabled).toBe(true);
    finish();
    await waitFor(async () => expect((await switcher()).disabled).toBe(false));
    expect(registry.slot("folderBusy")).toEqual([]);
  });

  it("closes the Folder row's places and gives focus back to its button after a move from them", async () => {
    const client = family();
    client.state = { ...client.state, backup: { status: { kind: "synced", provider: "google-drive" }, locations: [] } };
    await app(client);
    await switcher();
    const sheet = openSettings();
    const toggle = within(sheet).getByRole("button", { name: "Move folder…" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const places = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    const choose = within(places).getByRole("button", { name: "Choose another place…" });
    choose.focus();
    fireEvent.click(choose);
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("false"));
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  it("says under the folder that the app moves it, with the Move button or with the backup notice", async () => {
    for (const status of [{ kind: "synced", provider: "google-drive" }, { kind: "local" }] as const) {
      const client = family();
      client.state = { ...client.state, backup: { status, locations: [] } };
      await app(client);
      await switcher();
      expect(within(openSettings()).getByText(fixed, { exact: false })).toBeTruthy();
      cleanup();
    }
  });

  it("without the mod there is no way to move the folder, and no line that says the app moves it", async () => {
    await app(family(), false);
    await switcher();
    expect(screen.queryByRole("region", { name: "Backup" })).toBeNull();
    const sheet = openSettings();
    expect(within(sheet).queryByRole("button", { name: "Move folder…" })).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "Move to Google Drive" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Show in Finder" })).toBeTruthy();
    expect(within(sheet).queryByText(fixed, { exact: false })).toBeNull();
    // The folder's hint is its path alone, with no empty line left under it.
    expect(sheet.querySelector('[data-setting="general.folder"] .hh-gd-path')!.nextElementSibling).toBeNull();
  });
});
