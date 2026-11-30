import { Buffer } from "node:buffer";
import { constants as fsConstants, promises as fs } from "node:fs";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { type FixtureExchange, stripSecrets } from "@humanharness/harness-sdk/plugin-fixtures";
import { CliError } from "./cli";

/** Asks for a key with the typed characters hidden. */
export type ReadSecret = (question: string) => Promise<string>;

/** A base64 run long enough to hold a credential, e.g. Basic auth's `user:key`. */
const B64_RUN = /[A-Za-z0-9+/_-]{8,}={0,2}/g;

/**
 * Basic auth credentials, `<user>:<key>` base64-encoded as a whole: the key's own base64 can't be seen at that
 * offset, so the whole credential is stripped as if it were the key.
 */
function wrappedKeys(exchange: FixtureExchange, keys: Map<string, string>): [string, string][] {
  const found: [string, string][] = [];
  const text = JSON.stringify(exchange);
  for (const m of text.matchAll(B64_RUN)) {
    const decoded = Buffer.from(m[0], "base64").toString("utf8");
    if (decoded.length > 1024 || /[\x00-\x1f\x7f]/.test(decoded)) continue;
    // Only Basic auth's shape, `<user>:<key>`: any other key inside a base64 blob stays a leak (nothing is written).
    for (const [id, key] of keys) if (decoded.endsWith(`:${key}`) && !decoded.slice(0, -key.length - 1).includes(":")) found.push([id, decoded]);
  }
  return found;
}

/** P11: every key's forms replaced by `{{secret:<id>}}`; `leaked` when one still shows in any form we can decode. */
export function stripExchange(exchange: FixtureExchange, keys: Map<string, string>): { exchange: FixtureExchange; leaked: boolean } {
  let out = exchange;
  for (const [id, wrapped] of wrappedKeys(exchange, keys)) out = stripSecrets(out, { [id]: wrapped }).exchange;
  const r = stripSecrets(out, Object.fromEntries(keys));
  return { exchange: r.exchange, leaked: r.leaked.length > 0 };
}

/** A key typed with nothing echoed: raw mode, character by character. Ctrl-C or Ctrl-D on an empty line cancels. */
export function hiddenReader(input: Readable & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown }, output: Writable): ReadSecret {
  return (question) =>
    new Promise((resolve, reject) => {
      output.write(question);
      const raw = typeof input.setRawMode === "function";
      if (raw) input.setRawMode?.(true);
      let value = "";
      const finish = (err?: Error) => {
        input.off("data", onData);
        input.off("end", onEnd);
        if (raw) input.setRawMode?.(false);
        input.pause();
        output.write("\n");
        if (err) reject(err);
        else resolve(value);
      };
      const onEnd = () => finish(new CliError("The input ended before a key was typed."));
      const onData = (chunk: Buffer | string) => {
        for (const ch of String(chunk)) {
          if (ch === "\r" || ch === "\n") return finish();
          if (ch === "\u0003" || (ch === "\u0004" && value === "")) return finish(new CliError("Cancelled."));
          if (ch === "\u007f" || ch === "\b") value = [...value].slice(0, -1).join("");
          else if (ch >= " ") value += ch;
        }
      };
      input.on("data", onData);
      input.on("end", onEnd);
      input.resume();
    });
}

/** A command on this terminal's PATH, as the person would run it; a name with a slash is never looked up. */
export async function resolveOnPath(cmd: string): Promise<string | null> {
  if (cmd === "" || cmd.includes("/") || cmd.includes("\\")) return null;
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    const file = path.join(dir, cmd);
    const ok = await fs
      .access(file, fsConstants.X_OK)
      .then(() => fs.stat(file))
      .then((st) => st.isFile())
      .catch(() => false);
    if (ok) return file;
  }
  return null;
}

/** A fixture run's keys: `fixture-<id>` for each id, so nothing real is asked or sent. */
export async function fixtureSecrets(ids: string[]): Promise<Record<string, string>> {
  return Object.fromEntries(ids.map((id) => [id, `fixture-${id}`]));
}
