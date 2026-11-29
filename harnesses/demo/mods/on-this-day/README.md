# On this day

The demo harness's own example mod: a main part (storage, a daily refresh, calls from its screen, a task it starts) and a screen part (a task view overlay).

## Purpose

Shows what happened on today's date in other years, from Wikimedia's public "On this day" feed, so a person exploring the demo sees a mod at work. The demo ships it off: the manifest has no `mods` entry for it.

## What it does

- Keeps today's selected events (year, text, the first Wikipedia page) in its storage, up to the `count` setting.
- Refreshes at the app's start and at each local midnight (`on.daily`). The panel's `events` call also refreshes when the stored day isn't today, and Retry refreshes on demand.
- Its task bar button, "On this day", opens a panel: the line, then the events newest first, with the Wikipedia page as plain text and an Explain button per row.

## Rules

- A round anniversary is an event a whole multiple of 25 years ago. The line says "<n>-year anniversary today" for the first one in the feed's order, and its row is marked. With none, it says "<n> events today".
- Only the kept events are looked at: with a lower `count`, a round anniversary may not be among them.
- A kept text is cut at 2000 characters. A page is kept only when it is an `https` Wikipedia address.
- A failed refresh shows its error with Retry. Today's list stays; another day's is never shown as today's.

## Explain

Explain starts a light task on the click (`ctx.tasks.start`), with this prompt, filled with the year and the first 200 characters of the text, without hidden or control characters:

> Explain this event from {{year}} for someone curious, in a few short paragraphs: {{text}} Say when you're unsure. Only explain: change nothing outside the app without asking.

## Configuration

| Key | Value | Default |
|---|---|---|
| `count` | How many of today's events to keep, 5 to 50 | 25 |

## Network

One request, `GET https://api.wikimedia.org/feed/v1/wikipedia/en/onthisday/selected/<MM>/<DD>` (public, no key), with an `Api-User-Agent` header. It follows no redirect and gives up after 4 s. With `ctx.fixtures` (mock mode) it answers from `fixtures/events-001.json` and nothing leaves the machine.

## Decision log

- 2026-10-28: the fixture is hand-made, synthetic events for 1901–1925 (exactly one round anniversary in any year), because tests never use the network.
- 2026-11-29: it became a mod. The inbox item and the chip are now the line and the marked row in its panel; the prepared card is gone, so Explain starts the task on the click; the agent no longer reads the events as a table.
