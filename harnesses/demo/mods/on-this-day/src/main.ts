import { type MainCtx, defineMod } from "@humanharness/mod-sdk";
import fixture from "../fixtures/events-001.json";
import { type Config, schema } from "../schema";
import { FeedError, type Fetch, type Row, explainPrompt, loadEvents } from "./events";

/** What the `events` and `refresh` calls answer. `rows` and `line` are today's, or empty. */
export type Answer = { rows: Row[]; line: string; error: string | null };
type Stored = { day: string; count: number; rows: Row[]; line: string };

const KEY = "today";
const NOT_PREPARED = "The question couldn't be prepared.";

/** With the app on fixtures (mock mode, tests), the feed's answer is the hand-made one: nothing leaves the machine. */
const fromFixture: Fetch = async () => new Response(fixture.response.text, { status: fixture.response.status });

const localDay = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

function main(ctx: MainCtx<Config>): void {
  const get: Fetch = ctx.fixtures ? fromFixture : (url, init) => fetch(url, init);
  const { count } = ctx.config;
  let running: { day: string; answer: Promise<Answer> } | undefined;

  /** Today's stored list, kept with the same count. */
  const stored = async (day: string) => {
    const s = await ctx.storage.get<Stored>(KEY);
    return s?.day === day && s.count === count ? s : undefined;
  };

  const load = async (now: Date, day: string): Promise<Answer> => {
    try {
      const today = await loadEvents({ fetch: get, now, count });
      await ctx.storage.set(KEY, { day, count, ...today } satisfies Stored);
      return { ...today, error: null };
    } catch (err) {
      ctx.log("on-this-day: no events", err);
      const error = err instanceof FeedError ? err.message : "api.wikimedia.org couldn't be reached.";
      const kept = await stored(day).catch(() => undefined);
      return { rows: kept?.rows ?? [], line: kept?.line ?? "", error };
    }
  };

  /** One request at a time for a day: whoever asks meanwhile gets the same one. Never rejects. */
  const refresh = (): Promise<Answer> => {
    const now = new Date();
    const day = localDay(now);
    if (running?.day === day) return running.answer;
    const mine = { day, answer: load(now, day) };
    running = mine;
    return mine.answer.finally(() => {
      if (running === mine) running = undefined;
    });
  };

  // At the app's start and at each local midnight. Not awaited: the hook is guarded (5 s, three strikes).
  ctx.on.daily(() => {
    void refresh();
  });

  ctx.ipc("events", async (): Promise<Answer> => {
    const kept = await stored(localDay(new Date())).catch(() => undefined);
    return kept ? { rows: kept.rows, line: kept.line, error: null } : refresh();
  });

  ctx.ipc("refresh", () => refresh());

  // A refusal is an answer, not a throw: a throw would be a strike against the mod.
  ctx.ipc("explain", async (payload): Promise<{ error: string | null }> => {
    const { year, text } = (typeof payload === "object" && payload !== null ? payload : {}) as { year?: unknown; text?: unknown };
    if (!ctx.tasks.start || typeof year !== "number" || !Number.isInteger(year) || typeof text !== "string" || !text.trim()) return { error: NOT_PREPARED };
    try {
      await ctx.tasks.start({ title: "On this day · Explain this event", prompt: explainPrompt(year, text), tier: "light" });
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err.message : NOT_PREPARED };
    }
  });
}

export default defineMod({ id: "on-this-day", schema, main });
