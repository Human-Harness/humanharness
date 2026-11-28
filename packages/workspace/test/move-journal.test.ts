// Settling a move a quit or crash cut short, from its journal. The cases here write the interrupted state by
// hand; those that cut a running move short stay with the move (shell's move-folder.test.ts).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { moveJournal, pruneReplaced, recoverMove } from "../src/move-journal";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hh-")));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

/** A folder with a file and a note naming its absolute path, a history and a config pointing at it. */
async function setup() {
  const base = fs.mkdtempSync(path.join(root, "t-"));
  const from = path.join(base, "home", "Documents", "Work");
  const to = path.join(base, "home", "Drive", "Work");
  const userData = path.join(base, "userData");
  fs.mkdirSync(path.join(from, ".harness", "notes"), { recursive: true });
  fs.mkdirSync(path.join(base, "home", "Drive"), { recursive: true });
  fs.mkdirSync(userData);
  fs.writeFileSync(path.join(from, "a.md"), "1");
  fs.writeFileSync(path.join(from, ".harness", "notes", "n.md"), `---\ntitle: "N"\nfiles: ["${from}/a.md"]\n---\n`);
  const historyDir = (folder: string) => path.join(userData, "history", folder.replaceAll(path.sep, "_"));
  const oldHistory = historyDir(from);
  fs.mkdirSync(oldHistory, { recursive: true });
  fs.writeFileSync(path.join(oldHistory, "HEAD"), "ref: refs/heads/main\n");
  let saved = from;
  const config = { load: async () => ({ folder: saved }), replaceFolder: async (next: string) => void (saved = next) };
  const journal = moveJournal(userData);
  /** What went to the Trash: recovery never trashes anything. */
  const trashed: string[] = [];
  const recoverDeps = { journal, currentFolder: async () => (await config.load()).folder, historyDir, now: () => 5678 };
  return { base, from, to, userData, config, oldHistory, journal, trashed, historyDir, recoverDeps };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** What is next to `to`: the temporary copies (`<to>.hh-moving-…`) must never stay behind. */
const siblings = (t: Setup) => fs.readdirSync(path.dirname(t.to)).filter((n) => n.startsWith(path.basename(t.to)));

/** Nothing changed: `from` and its history are where they were, `to` and its temporary copy don't exist, the config names `from`. */
async function untouched(t: Setup) {
  expect(fs.readFileSync(path.join(t.from, "a.md"), "utf8")).toBe("1");
  expect(fs.readFileSync(path.join(t.from, ".harness", "notes", "n.md"), "utf8")).toContain(`${t.from}/a.md`);
  expect(fs.existsSync(t.to)).toBe(false);
  expect(siblings(t)).toEqual([]);
  expect(fs.existsSync(path.join(t.oldHistory, "HEAD"))).toBe(true);
  expect((await t.config.load()).folder).toBe(t.from);
  expect(fs.existsSync(t.journal)).toBe(false);
  expect(t.trashed).toEqual([]);
}

/** A profiles app: `sofi` and `tomas` inside the folder, each with a history of its own; the root has none. */
async function setupProfiles() {
  const t = await setup();
  fs.rmSync(t.oldHistory, { recursive: true, force: true });
  const hist = (where: string, id: string) => t.historyDir(path.join(where, id));
  for (const id of ["sofi", "tomas"]) {
    fs.mkdirSync(path.join(t.from, id), { recursive: true });
    fs.writeFileSync(path.join(t.from, id, "a.md"), id);
    fs.mkdirSync(hist(t.from, id), { recursive: true });
    fs.writeFileSync(path.join(hist(t.from, id), "HEAD"), "ref: refs/heads/main\n");
  }
  return { ...t, hist };
}

describe("recoverMove with profiles", () => {
  it("closed right after the config was saved: moves every profile's history", async () => {
    const t = await setupProfiles();
    fs.mkdirSync(t.to, { recursive: true });
    await t.config.replaceFolder(t.to);
    fs.writeFileSync(
      t.journal,
      JSON.stringify({ from: t.from, to: t.to, temp: `${t.to}.hh-moving-abc`, stage: "config-saved", histories: [{ rel: "sofi" }, { rel: "tomas" }] }),
    );
    expect(await recoverMove(t.recoverDeps)).toEqual({ folder: t.to, leftBehind: t.from });
    for (const id of ["sofi", "tomas"]) {
      expect(fs.existsSync(t.hist(t.to, id))).toBe(true);
      expect(fs.existsSync(t.hist(t.from, id))).toBe(false);
    }
  });

  it("the config names the old place after the histories moved: puts each one back and the stale one too", async () => {
    const t = await setupProfiles();
    fs.cpSync(t.from, t.to, { recursive: true });
    const setAside = `${t.hist(t.to, "sofi")}.replaced-1`;
    fs.mkdirSync(setAside, { recursive: true });
    fs.writeFileSync(path.join(setAside, "stale"), "x");
    for (const id of ["sofi", "tomas"]) fs.renameSync(t.hist(t.from, id), t.hist(t.to, id));
    fs.writeFileSync(
      t.journal,
      JSON.stringify({ from: t.from, to: t.to, temp: `${t.to}.hh-moving-abc`, stage: "history-moved", histories: [{ rel: "sofi", setAside }, { rel: "tomas" }] }),
    );
    expect(await recoverMove(t.recoverDeps)).toEqual({ folder: t.from });
    for (const id of ["sofi", "tomas"]) expect(fs.existsSync(path.join(t.hist(t.from, id), "HEAD"))).toBe(true);
    expect(fs.readFileSync(path.join(t.hist(t.to, "sofi"), "stale"), "utf8")).toBe("x");
    expect(fs.existsSync(t.hist(t.to, "tomas"))).toBe(false);
    expect(fs.existsSync(t.to)).toBe(false);
  });

  it("drops a journal whose list of histories names something that isn't a profile, touching nothing", async () => {
    const t = await setupProfiles();
    vi.spyOn(console, "error").mockImplementation(() => {});
    fs.writeFileSync(t.journal, JSON.stringify({ from: t.from, to: t.to, temp: `${t.to}.hh-moving-abc`, stage: "config-saved", histories: [{ rel: "../x" }] }));
    expect(await recoverMove(t.recoverDeps)).toBeNull();
    expect(fs.existsSync(t.journal)).toBe(false);
    expect(fs.existsSync(t.hist(t.from, "sofi"))).toBe(true);
  });
});

describe("recoverMove", () => {
  it("does nothing without a journal", async () => {
    const t = await setup();
    expect(await recoverMove(t.recoverDeps)).toBeNull();
    await untouched(t);
  });

  it("drops a journal it can't read, touching nothing", async () => {
    const t = await setup();
    fs.writeFileSync(t.journal, "{not json");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await recoverMove(t.recoverDeps)).toBeNull();
    await untouched(t);
  });
});

describe("pruneReplaced", () => {
  it("removes only set-aside histories older than the limit", async () => {
    const dir = fs.mkdtempSync(path.join(root, "p-"));
    for (const name of ["a.replaced-100", "b.replaced-900", "c", "d.replaced-x"]) fs.mkdirSync(path.join(dir, name));
    await pruneReplaced(dir, 1000, 500);
    expect(fs.readdirSync(dir).sort()).toEqual(["b.replaced-900", "c", "d.replaced-x"]);
    await pruneReplaced(path.join(dir, "missing"), 1000, 500);
  });
});
