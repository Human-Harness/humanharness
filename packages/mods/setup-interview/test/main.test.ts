// What the mod registers: the section after a new task's brief always, the step kind only inside the app.
import { describe, expect, it } from "vitest";
import { CORE_MOD_LIST } from "../../../shell/src/main/mods/core-mod-list";
import { interviewSection } from "../src/main";
import { interviewHost } from "./host";

const info = { action: "conocerte", language: "en" };
const step = { id: "conocerte", kind: "interview", label: "Get to know you", action: "conocerte", writes: "profile" };

describe("the setup-interview mod", () => {
  it("ships off: only a harness that declares it runs it", () => {
    expect(CORE_MOD_LIST["setup-interview"]).toEqual({});
  });

  it("without ctx.app (`humanharness run`): an interview step's task gets the section, and no kind is registered", async () => {
    const host = await interviewHost({ coreApp: undefined });
    expect(await host.afterBrief({ ...info, step })).toEqual([interviewSection("profile")]);
    expect(host.setupStep("interview")).toBeUndefined();
    expect(host.view()[0]).toMatchObject({ id: "setup-interview", on: true });
  });

  it("adds nothing to a task no setup step runs, nor to another kind's", async () => {
    const host = await interviewHost();
    expect(await host.afterBrief(info)).toEqual([]);
    expect(await host.afterBrief({ ...info, step: { ...step, kind: "component" } })).toEqual([]);
  });

  it("in the app it also serves the kind; turned off, it serves neither", async () => {
    const host = await interviewHost();
    expect(host.setupStep("interview")).toBeDefined();
    await host.set("setup-interview", false);
    expect(host.setupStep("interview")).toBeUndefined();
    expect(await host.afterBrief({ ...info, step })).toEqual([]);
  });
});
