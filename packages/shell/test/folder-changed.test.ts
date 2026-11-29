// The core mods' `folderChanged` and `windowClosed` (minimal core step 4): said where the documents mod must close the
// reader's watches (a folder change, a window closed or reloaded). A folder move is in folder-exclusive, the profile switch in
// scope-stores-refresh.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/main/validate", async (original) => ({ ...(await original<object>()), configProblem: async () => null }));
const windows = vi.hoisted(() => [] as { window: Map<string, () => void>; contents: Map<string, () => void> }[]);
vi.mock("electron", () => ({
  app: { getPath: () => "/nowhere" },
  nativeTheme: { shouldUseDarkColors: false },
  shell: {},
  BrowserWindow: class {
    on: (name: string, fn: () => void) => void;
    webContents: object;
    constructor() {
      const heard = { window: new Map<string, () => void>(), contents: new Map<string, () => void>() };
      windows.push(heard);
      this.on = (name, fn) => void heard.window.set(name, fn);
      this.webContents = {
        id: 12,
        session: { protocol: { isProtocolHandled: () => true } },
        on: (name: string, fn: () => void) => void heard.contents.set(name, fn),
        setWindowOpenHandler: () => {},
      };
    }
    loadFile = async () => {};
  },
}));

const { settingsIpc } = await import("../src/main/settings-ipc");
const { createWindow } = await import("../src/main/window");

/** Records the mods' moment. */
function recorder() {
  const order: string[] = [];
  return { order, events: { folderChanged: () => void order.push("folderChanged"), baseGone: async () => {} } };
}

/** The same, also writing down the base's moments (mods step 6a). */
function moments() {
  const r = recorder();
  return { order: r.order, events: { ...r.events, appReady: () => void r.order.push("appReady"), baseRebase: () => void r.order.push("baseRebase") } };
}

describe("folderChanged", () => {
  async function save(patch: object, r: ReturnType<typeof recorder> = recorder()) {
    const ipc = settingsIpc({
      events: r.events,
      harness: () => ({ actions: {}, data: {} }) as never,
      config: () => ({ load: async () => ({ folder: "/old", engineId: "claude" }) }) as never,
      validation: () => ({}) as never,
      pluginsCtl: () => null,
      setupCtl: () => null,
      settingsCtl: () => null,
      host: () => null,
      setJobSettings: () => {},
      currentBase: async () => null,
      hasNotice: async () => true,
      folderBusy: () => false,
      guards: { beginFolderChange: () => {}, endFolderChange: () => {} },
      interruptTasks: async () => {},
      dropRuntime: async () => {},
      saveConfigPatch: async () => {},
      dropDataStoresUnder: () => {},
      settleScopes: async () => {},
      scopesChanged: async () => {},
      validConfig: async () => null,
      jobsReady: async () => {},
      backendRebase: async () => {},
      backendReady: async () => {},
      appState: async () => ({}) as never,
    } as never);
    await ipc["hh:saveConfig"](patch);
    return r.order;
  }

  it("a saved setting says the rebase after a new folder, else that the app may be set up now", async () => {
    expect(await save({ folder: "/new" }, moments())).toEqual(["folderChanged", "baseRebase"]);
    expect(await save({ folder: "/old" }, moments())).toEqual(["appReady"]);
    expect(await save({}, moments())).toEqual(["appReady"]);
  });

  it("a new folder in Settings says it; any other change does not", async () => {
    expect(await save({ folder: "/new" })).toEqual(["folderChanged"]);
    expect(await save({ folder: "/old" })).toEqual([]);
    expect(await save({})).toEqual([]);
  });
});

describe("windowClosed", () => {
  it.each([true, false])("a window's reload and its close say whose watches go (mod host: %s)", async (withHost) => {
    const heard: number[] = [];
    await createWindow({
      harness: { name: "H" },
      hooks: {},
      here: "/app",
      paper: { light: "#fff", dark: "#000" },
      window: null,
      modHost: withHost ? { windowClosed: async (id: number) => void heard.push(id) } : null,
      pluginsCtl: null,
      devUrl: undefined,
      rendererFile: "/app/index.html",
    } as never);
    const w = windows.at(-1)!;
    w.contents.get("did-navigate")!();
    w.window.get("closed")!();
    expect(heard).toEqual(withHost ? [12, 12] : []);
  });
});
