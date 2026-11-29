// A test backend for the mod's main: `startedWith` answers the init it was started with (a window's method names can't
// hold the `?` of echo.mjs's `init?`).
import { createInterface } from "node:readline";

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
let init = null;

createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "init") init = msg.params;
  else if (msg.method === "startedWith") send({ id: msg.id, result: init });
  else if (msg.method === "echo") send({ id: msg.id, result: msg.params });
});
