import { z } from "zod";

/** The mod's configuration (`mods["on-this-day"]` in the manifest): how many of today's events to keep. */
export const schema = z.object({ count: z.number().int().min(5).max(50).default(25) });

export type Config = z.infer<typeof schema>;
