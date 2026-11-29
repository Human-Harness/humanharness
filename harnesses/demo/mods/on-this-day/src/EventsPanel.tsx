import { Hidden, Rx } from "@humanharness/ui";
import { useEffect, useState } from "react";
import type { Answer } from "./main";

export type Call = (name: string, payload?: unknown) => Promise<unknown>;

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A red notice with its one action, bottom right. */
function Problem({ message, action, onAction, disabled }: { message: string; action: string; onAction: () => void; disabled?: boolean }) {
  return (
    <Rx.Callout.Root color="red" role="alert" size="1">
      <Rx.Callout.Text>{message}</Rx.Callout.Text>
      <Rx.Flex justify="end">
        <Rx.Button variant="outline" color="gray" size="1" disabled={disabled} onClick={onAction}>
          {action}
        </Rx.Button>
      </Rx.Flex>
    </Rx.Callout.Root>
  );
}

/**
 * The overlay's panel: the anniversary line and today's events, newest first, with the one the line names marked and
 * one Explain per row. A Wikipedia page is shown as text.
 */
export function EventsPanel({ call }: { call: Call }) {
  const [today, setToday] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(true);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  const load = (name: "events" | "refresh") => {
    setLoading(true);
    call(name)
      .then((a) => setToday(a as Answer))
      .catch((err: unknown) => setToday({ rows: [], line: "", error: reason(err) }))
      .finally(() => setLoading(false));
  };
  // Only when the panel opens.
  useEffect(() => load("events"), []);

  const explain = (year: number, text: string) => {
    setAsking(true);
    setRefused(null);
    call("explain", { year, text: text.slice(0, 200) })
      .then((a) => setRefused((a as { error: string | null } | undefined)?.error ?? null))
      .catch((err: unknown) => setRefused(reason(err)))
      .finally(() => setAsking(false));
  };

  const rows = [...(today?.rows ?? [])].sort((a, b) => b.year - a.year);
  return (
    <Rx.Flex direction="column" gap="3" pt="3" px="5" pb="5">
      {today?.error && <Problem message={today.error} action="Retry" disabled={loading} onAction={() => load("refresh")} />}
      {refused && <Problem message={refused} action="Dismiss" onAction={() => setRefused(null)} />}
      {today && !today.error && rows.length === 0 && (
        <Rx.Text as="p" size="1" color="gray">
          No events today.
        </Rx.Text>
      )}
      {today && rows.length > 0 && (
        <>
          <Rx.Text as="p" size="1" color="gray">
            {today.line}
          </Rx.Text>
          <Rx.Card>
            <Rx.Table.Root variant="ghost" size="1">
              <Hidden as="caption">On this day</Hidden>
              <Rx.Table.Header>
                <Rx.Table.Row>
                  <Rx.Table.ColumnHeaderCell>Year</Rx.Table.ColumnHeaderCell>
                  <Rx.Table.ColumnHeaderCell>Event</Rx.Table.ColumnHeaderCell>
                </Rx.Table.Row>
              </Rx.Table.Header>
              <Rx.Table.Body>
                {rows.map((e) => (
                  // The marked row takes the chosen amber, as the app's chosen things do.
                  <Rx.Table.Row key={e.id} aria-current={e.round ? "true" : undefined} style={e.round ? { background: "var(--hh-active)" } : undefined}>
                    <Rx.Table.RowHeaderCell>{e.year}</Rx.Table.RowHeaderCell>
                    <Rx.Table.Cell>
                      <Rx.Flex direction="column" align="start" gap="1">
                        <Rx.Text as="p">{e.text}</Rx.Text>
                        {e.page && (
                          <Rx.Text as="p" size="1" color="gray" style={{ overflowWrap: "anywhere" }}>
                            {e.page}
                          </Rx.Text>
                        )}
                        <Rx.Button variant="ghost" color="gray" size="1" disabled={asking} aria-label={`Explain the event from ${e.year}`} onClick={() => explain(e.year, e.text)}>
                          Explain
                        </Rx.Button>
                      </Rx.Flex>
                    </Rx.Table.Cell>
                  </Rx.Table.Row>
                ))}
              </Rx.Table.Body>
            </Rx.Table.Root>
          </Rx.Card>
        </>
      )}
    </Rx.Flex>
  );
}
