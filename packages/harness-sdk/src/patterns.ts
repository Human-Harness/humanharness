// Ids, hosts and commands the manifest, the keys and the tool broker check. No Node API.
import { z } from "zod";

/** A slug id: lower-case letters, digits and `-`. Key owners and the history's old trailers are checked with it. */
export const SLUG_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** An id inside the harness: a key's, a tool's key reference. */
export const LOCAL_ID = /^[a-z][a-z0-9_-]{0,39}$/;
/** A command name for `exec`: a bare name, never a path (Decision 9). */
export const EXEC_CMD = /^[A-Za-z0-9._-]{1,64}$/;
/** A host pattern: `host`, `*.host` (one label or more), optional `:port`; lower case (Decision 8). */
export const HOST_PATTERN = /^(\*\.)?([a-z0-9-]+\.)+[a-z0-9-]+(:[0-9]{1,5})?$|^[a-z0-9-]+(:[0-9]{1,5})?$/;

/** An `exec` pattern: a bare command and its argument tokens, `*` only last, no secret (Decision 9). */
export const execPattern = z
  .strictObject({
    cmd: z.string().regex(EXEC_CMD),
    args: z.array(z.string().min(1).max(200)).max(20),
  })
  .superRefine((p, ctx) => {
    p.args.forEach((a, i) => {
      if (a === "*" && i !== p.args.length - 1) ctx.addIssue({ code: "custom", path: ["args", i], message: "* can only be the last token" });
      if (a.includes("{{secret:")) ctx.addIssue({ code: "custom", path: ["args", i], message: "Secrets never go into a command" });
    });
  });
export type ExecPattern = z.infer<typeof execPattern>;
