import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { initHarness } from "../src/init";
import { buildTools } from "../src/tool-build";
import { writeDist } from "../src/tool-toolchain";
import { CORE, declareTools, dropExampleMod, dropExampleTool, tempRoot } from "./helpers";

// The shared bundler's rules, through the tool build that uses it.
const { root, cleanup } = tempRoot("hh-tool-toolchain-");
afterAll(cleanup);
let n = 0;

const TOOL = `import { defineTool, z } from "@humanharness/cli/tool";

export default defineTool({
  description: "Twice.",
  params: z.object({ n: z.number() }),
  returns: z.object({ n: z.number() }),
  uses: {},
  async run(args) {
    return { n: args.n * 2 };
  },
});
`;

/** A harness from the template with the one tool `twice` in `dir`, plus `files` (relative to the harness folder). */
async function harness(files: Record<string, string> = {}, dir = path.join(root, `h${++n}`)): Promise<string> {
  await initHarness({ dir, core: CORE, install: false });
  dropExampleTool(dir);
  declareTools(dir, JSON.stringify({ twice: "./tools/twice.ts" }));
  dropExampleMod(dir);
  for (const [name, text] of Object.entries({ "tools/twice.ts": TOOL, ...files })) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const bundle = async (dir: string) => Buffer.from((await buildTools(dir, { write: false })).files.get("tools/twice.js") as Uint8Array).toString("utf8");

describe("the tool bundler", { timeout: 120_000 }, () => {
  it("keeps machine paths out of the output, CommonJS module keys included: same bytes from two folders", async () => {
    const files = {
      "tools/lib/helper.cjs": "module.exports = { twice: (n) => n * 2 };\n",
      "tools/twice.ts": `import helper from "./lib/helper.cjs";\n${TOOL.replace("args.n * 2", "helper.twice(args.n)")}`,
    };
    const one = await harness(files);
    const two = await harness(files, path.join(root, "deeper", "er", "h"));
    const js = await bundle(one);
    expect(js).toContain("__commonJS");
    expect(await bundle(two)).toBe(js);
    for (const needle of [os.homedir(), os.tmpdir(), root, fs.realpathSync(root)]) expect(js.includes(needle), needle).toBe(false);
    expect(js).not.toMatch(/\/Users\/|\/home\/|\/private\/|\/var\/folders\/|\.\.\/\.\.\//);
  });

  it("refuses a file outside both the harness folder and the toolchain", async () => {
    fs.writeFileSync(path.join(root, "outside.ts"), "export const secret = 1;\n");
    const dir = await harness({ "tools/twice.ts": `import { secret } from "../../outside";\n${TOOL.replace("args.n * 2", "secret")}` });
    await expect(bundle(dir)).rejects.toThrow(/tools\/twice\.ts:1: .*imports only its own files and the toolchain's packages/);
  });

  it("refuses an import that is not code, .css or .json", async () => {
    const dir = await harness({ "tools/note.txt": "hi", "tools/twice.ts": `import note from "./note.txt";\n${TOOL.replace("args.n * 2", "note.length")}` });
    await expect(bundle(dir)).rejects.toThrow("imports only code, .css and .json");
  });

  it("refuses top-level await, naming the file", async () => {
    const dir = await harness({ "tools/twice.ts": `await Promise.resolve();\n${TOOL}` });
    await expect(bundle(dir)).rejects.toThrow(/tools\/twice\.ts:1: top-level await is not allowed/);
  });

  it("reports a bundling error as file:line", async () => {
    const dir = await harness({ "tools/twice.ts": `import x from "./nope";\n${TOOL.replace("args.n * 2", "x")}` });
    await expect(bundle(dir)).rejects.toThrow(/tools\/twice\.ts:1: /);
  });
});

describe("writeDist", () => {
  it("swaps a whole folder in; a failed write leaves the previous one and no temp folder", async () => {
    const parent = path.join(root, "dist-parent");
    const out = path.join(parent, "out");
    await writeDist(out, new Map([["a.js", "old"], ["stale.js", "old"]]));
    await writeDist(out, new Map([["a.js", "new"]]));
    expect(fs.readdirSync(out)).toEqual(["a.js"]);
    const real = fs.promises.writeFile;
    const spy = vi.spyOn(fs.promises, "writeFile").mockImplementation(((file: fs.PathLike, ...rest: unknown[]) =>
      String(file).endsWith("b.js") ? Promise.reject(new Error("disk full")) : (real as (...a: unknown[]) => Promise<void>)(file, ...rest)) as typeof real);
    try {
      await expect(writeDist(out, new Map([["a.js", "newer"], ["b.js", "x"]]))).rejects.toThrow("disk full");
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(path.join(out, "a.js"), "utf8")).toBe("new");
    expect(fs.readdirSync(parent)).toEqual(["out"]);
  });
});
