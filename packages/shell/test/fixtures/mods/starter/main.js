export default {
  id: "starter",
  main(ctx) {
    // Kept past the mod going off, to try it then.
    const start = (task) => ctx.tasks.start(task);
    globalThis.__hhStarter = start;
    ctx.ipc("explain", async (task) => {
      await start(task);
      return "started";
    });
    ctx.ipc("fixtures", () => ctx.fixtures);
  },
};
