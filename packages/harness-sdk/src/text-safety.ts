/**
 * Characters a reader can't see in text from outside the app: C0/C1 controls, soft hyphen, the combining grapheme joiner, Arabic
 * letter mark, Mongolian free variation selectors and vowel separator, zero-width characters and directional marks,
 * line and paragraph separators, bidi overrides and isolates, word joiners and invisible operators (U+2060–2069),
 * variation selectors (both blocks), the BOM, interlinear annotation marks and Unicode tag characters ("ASCII
 * smuggling"). Shown as plain text or handed to the agent, they could hide words, reorder them or carry text the
 * person never sees (B12). One set for every check: display text refuses it, and text bound for the agent or a
 * one-line field drops it. Build a `gu` copy to strip: `new RegExp(HIDDEN_CHARS.source, "gu")`.
 */
export const HIDDEN_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufe00-\ufe0f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/u;
