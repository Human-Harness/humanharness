// Today's selected events from Wikimedia's public "On this day" feed: what is kept, the line over the list, and the
// question that explains one event. No state: the request and the date come as arguments.

export type Event = { id: string; year: number; text: string; page?: string };
/** `round`: the event the line names, a whole multiple of 25 years ago. */
export type Row = Event & { round?: true };
export type Today = { rows: Row[]; line: string };
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

type Raw = { year?: unknown; text?: unknown; pages?: { content_urls?: { desktop?: { page?: unknown } } }[] } | null;

export const FEED = "https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected";
/** The app gives a mod's call 5 s, and three late ones turn it off: the request gives up first. */
const FETCH_MS = 4_000;
const ROUND = 25;
const TEXT_MAX = 2_000;
export const EXPLAIN_MAX = 200;
const HEADERS = { "Api-User-Agent": "HumanHarness-demo/0.1" };
const PROMPT =
  "Explain this event from {{year}} for someone curious, in a few short paragraphs: {{text}} Say when you're unsure. Only explain: change nothing outside the app without asking.";
/** Control, bidi and other characters nobody sees, but the agent would read. Tab and newline stay. */
const HIDDEN = /(?![\t\n])[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufe00-\ufe0f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;

const two = (n: number) => String(n).padStart(2, "0");

/** The first page's address, only when it is a Wikipedia page. */
function pageOf(raw: Raw): string | undefined {
  const page = raw?.pages?.[0]?.content_urls?.desktop?.page;
  if (typeof page !== "string") return undefined;
  try {
    const u = new URL(page);
    return u.protocol === "https:" && (u.hostname === "wikipedia.org" || u.hostname.endsWith(".wikipedia.org")) ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** The events of `now`'s local date, the first `count` of the feed's. Throws when the feed doesn't answer them. */
export async function loadEvents(o: { fetch: Fetch; now: Date; count: number }): Promise<Today> {
  const res = await o.fetch(`${FEED}/${two(o.now.getMonth() + 1)}/${two(o.now.getDate())}`, {
    headers: HEADERS,
    // The feed's own host only: a redirect elsewhere fails the request.
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_MS),
  });
  if (!res.ok) throw new FeedError(`api.wikimedia.org answered ${res.status}`);
  const body = (await res.json()) as { selected?: unknown } | null;
  const selected = (Array.isArray(body?.selected) ? body.selected : []) as Raw[];
  const events: Event[] = [];
  selected.forEach((raw, n) => {
    if (typeof raw?.year !== "number" || !Number.isInteger(raw.year) || typeof raw.text !== "string" || raw.text.trim() === "") return;
    const page = pageOf(raw);
    events.push({ id: `${raw.year}-${n}`, year: raw.year, text: raw.text.slice(0, TEXT_MAX), ...(page ? { page } : {}) });
  });
  const kept = events.slice(0, o.count);
  const year = o.now.getFullYear();
  const round = kept.find((e) => year - e.year > 0 && (year - e.year) % ROUND === 0);
  return {
    rows: kept.map((e) => (e === round ? { ...e, round: true } : e)),
    line: round ? `${year - round.year}-year anniversary today` : `${kept.length} events today`,
  };
}

/** An error whose text is for the person as it is. */
export class FeedError extends Error {}

/** The question about one event: filled in one pass (the text is never read as a placeholder), nothing hidden left in it. */
export function explainPrompt(year: number, text: string): string {
  const vars: Record<string, string> = { year: String(year), text: text.slice(0, EXPLAIN_MAX) };
  return PROMPT.replace(/\{\{(year|text)\}\}/g, (_m, name: string) => vars[name]).replace(HIDDEN, "");
}
