import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Language, canonicalLanguage, offeredLanguage } from "@humanharness/harness-sdk/language";
import { type AppConfig, type CorePlaceProps, type LanguageState, Rx, isConfigured, ownName, systemLanguage } from "@humanharness/ui";
import { LanguageChooser } from "./LanguageChooser";
import type { LanguageControl } from "./language-control";

/** English and its variants (en-GB) show the bundled English: nothing to offer (D0). */
const isEnglish = (tag: string): boolean => tag === "en" || tag.startsWith("en-");

/** Stands for the language's name in a translated sentence, so the name can be wrapped in its own element. */
const NAME_MARK = "\u0000";

/** A tag worth offering: canonical, left to right, not English; else null. */
function suggestion(tag: string | undefined): Language | null {
  const canonical = tag ? canonicalLanguage(tag) : null;
  return canonical && !isEnglish(canonical) && offeredLanguage(canonical) ? canonical : null;
}

/**
 * The language Home would offer before the state is known, or null: only then does the card ask for it (asking runs an
 * engine check). Only on a ready Home (set up, engine connected, Start offered), outside mock mode, not yet answered;
 * the saved language if it isn't English, else the system language if it isn't. An English person on an English system gets null (D0).
 */
function offerCandidate(state: { config: AppConfig; mock?: boolean }, ready: boolean | null, system: Language): Language | null {
  if (ready !== true || state.mock || state.config.languageOffered === true || !isConfigured(state.config)) return null;
  const saved = canonicalLanguage(state.config.language);
  if (saved && !isEnglish(saved)) return suggestion(saved);
  return suggestion(system);
}

/**
 * The language to offer on Home once (spec §3, §10), or null. Only on a ready Home, outside mock mode, never once
 * answered, and only with a non-English suggestion (D0: an English person and an English system see nothing new):
 * the saved language when it has no translation at all (a started one is Settings' "finish translating"), else the
 * system language. Never during a run.
 */
export function languageOffer(state: { config: AppConfig; mock?: boolean }, view: LanguageState | null, ready: boolean | null, system: Language): Language | null {
  if (!view || view.run?.status === "running" || offerCandidate(state, ready, system) === null) return null;
  const saved = canonicalLanguage(view.language);
  if (saved && !isEnglish(saved)) {
    const started = view.cached.some((c) => canonicalLanguage(c.tag) === saved);
    return view.missing > 0 && !started ? suggestion(saved) : null;
  }
  return suggestion(system);
}

/**
 * Home's language offer card and the chooser it opens (spec §3, §10), in Home's `home.offer` place. Without a language
 * control (D0): nothing.
 */
export function LanguageOffer({ client, state, onChange, ready = false, focusStart, language }: CorePlaceProps & { language?: LanguageControl }) {
  const { t } = useTranslation();
  const name = state.harness.name;
  // The language offer (spec §3, §10): asked for only when there is a non-English suggestion (an engine check runs).
  const offerId = useId();
  const [choosing, setChoosing] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const system = systemLanguage();
  const wantsOffer = language !== undefined && !dismissed && offerCandidate(state, ready, system) !== null;
  const offer = language && !dismissed ? languageOffer(state, language.view, ready, system) : null;
  // The chooser keeps the suggestion after the card goes (the answer is saved as soon as the card is acted on).
  const offered = useRef<Language | null>(null);
  if (offer) offered.current = offer;
  // `language` is a new object on every render; `load` is stable.
  const load = language?.load;
  useEffect(() => {
    if (wantsOffer) load?.();
  }, [wantsOffer, load]);
  // The card's buttons are gone once it is answered (and the chooser's opener with them): focus lands on Start, not on
  // nothing. Runs after the closed chooser's own focus return, so a focus it put back is kept.
  const [refocus, setRefocus] = useState(0);
  const focusRef = useRef(focusStart);
  focusRef.current = focusStart;
  useEffect(() => {
    if (refocus === 0) return;
    const active = document.activeElement;
    if (!active || active === document.body) focusRef.current?.();
  }, [refocus]);
  const answerOffer = () => {
    setDismissed(true);
    void client.saveConfig({ languageOffered: true }).then(onChange, () => undefined);
  };

  return (
    <>
      {offer && (
        // Callout.Root can't take asChild (its Slot lands on a context provider), so it is the region itself.
        <Rx.Callout.Root color="gray" className="hh-home-box" role="region" aria-labelledby={offerId}>
          <Rx.Heading as="h2" size="2" id={offerId}>
            {t("language.offerTitle", { name })}
          </Rx.Heading>
          <Rx.Callout.Text size="1">
            {/* The language's own name is marked with its tag so a screen reader says it in that language. */}
            {t("language.offerSuggested", { language: NAME_MARK })
              .split(NAME_MARK)
              .flatMap((part, i) => (i === 0 ? [part] : [<span key={i} lang={offer}>{ownName(offer)}</span>, part]))}
          </Rx.Callout.Text>
          {/* A notice's buttons are secondaries, from the left like the backup notice's: the screen's one primary is Start, just below. */}
          <Rx.Flex wrap="wrap" gap="2">
            <Rx.Button
              size="1"
              variant="outline"
              color="gray"
              onClick={() => {
                answerOffer();
                setRefocus((n) => n + 1);
              }}
            >
              {t("language.offerLater")}
            </Rx.Button>
            <Rx.Button
              size="1"
              variant="outline"
              color="gray"
              onClick={() => {
                setChoosing(true);
                answerOffer();
              }}
            >
              {t("language.offerChoose")}
            </Rx.Button>
          </Rx.Flex>
        </Rx.Callout.Root>
      )}
      {language && choosing && (
        <LanguageChooser
          control={language}
          start={offered.current ? { pick: offered.current } : {}}
          harnessName={name}
          onClose={() => {
            setChoosing(false);
            setRefocus((n) => n + 1);
          }}
        />
      )}
    </>
  );
}
