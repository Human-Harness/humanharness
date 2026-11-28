import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Language, languageName } from "@humanharness/harness-sdk/language";
import { type AppState, Quiet, Row, Rx, StatusLine, ownName, systemLanguage } from "@humanharness/ui";
import { LanguageChooser } from "./LanguageChooser";
import type { LanguageControl } from "./language-control";

/** English and its variants (en-GB) show the bundled English: nothing to translate. */
const isEnglish = (tag: string): boolean => tag === "en" || tag.startsWith("en-");

/**
 * Settings › General › Language (spec §3, §5, §6): the language by its own name and its English name, Change…, a run's
 * progress and Cancel, Try again after a stopped run (it resumes, Q6), and Translate when texts are missing (new texts,
 * or a saved language with no translation yet). Without a language control (D0): the read-only row of plan 5a.
 */
export function LanguageRow({ state, language }: { state: AppState; language?: LanguageControl }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<null | { pick?: Language } | { notice: Language }>(null);
  const reasonId = useId();
  const view = language?.view ?? null;
  const lang = view?.language ?? state.config.language ?? systemLanguage();
  const run = view?.run ?? null;
  const running = run?.status === "running";
  const can = view?.canTranslate === true;
  const stopped = run && (run.status === "failed" || run.status === "cancelled") ? run : null;
  const untranslated = view !== null && !isEnglish(lang) && !running && view.missing > 0;
  const none = untranslated && !view.cached.some((c) => c.tag === lang);
  // Asking for the state runs an engine check, so only a shown row asks. `language` is new on every render; `load` is stable.
  const load = language?.load;
  useEffect(() => load?.(), [load]);
  // The notice opens only when an engine can translate; a stopped run resumes from it (Q6).
  const notice = (tag: Language) => {
    if (can) setOpen({ notice: tag });
  };
  const lines = (
    <>
      {language && (running || stopped) && (
        // One line and one live region for a run's progress and its stop, so the change from one to the other is
        // announced. While the chooser is open its own progress dialog speaks: the line has no role then.
        <StatusLine
          text={running ? t("language.progress", { done: run.done, total: run.total }) : stopped?.reason === "quota" ? t("language.stoppedQuota") : t("language.stopped")}
          {...(open ? {} : { role: "status" as const })}
          action={
            running ? (
              <Rx.Button size="1" variant="outline" color="gray" onClick={() => language.cancel()}>
                {t("language.cancel")}
              </Rx.Button>
            ) : (
              stopped && (
                <Rx.Button size="1" variant="outline" color="gray" disabled={!can} aria-describedby={!can ? reasonId : undefined} onClick={() => notice(stopped.tag)}>
                  {t("language.tryAgain")}
                </Rx.Button>
              )
            )
          }
        />
      )}
      {language && !stopped && untranslated && (
        <StatusLine
          text={none ? t("language.notYet", { language: ownName(lang) }) : t("language.newTexts")}
          action={
            <Rx.Button size="1" variant="outline" color="gray" disabled={!can} aria-describedby={!can ? reasonId : undefined} onClick={() => notice(lang)}>
              {t("language.translate")}
            </Rx.Button>
          }
        />
      )}
      {language && view && !can && (stopped || untranslated) && (
        <Rx.Text as="p" size="1" color="gray" id={reasonId} mt="2">
          {t("language.needsEngine")}
        </Rx.Text>
      )}
    </>
  );
  const hasLines = language !== undefined && (running || stopped !== null || untranslated);
  return (
    <>
      <Row label={t("settings.language")} hint={t("settings.languageHint")} data-setting="general.language" {...(hasLines ? { below: lines } : {})}>
        <Rx.Text size="2">
          <span lang={lang}>{ownName(lang)}</span>
          {!isEnglish(lang) && (
            <Rx.Text size="1" color="gray" lang="en" ml="2">
              {languageName(lang)}
            </Rx.Text>
          )}
        </Rx.Text>
        {language && view && (
          <Quiet onClick={() => setOpen({})} disabled={running}>
            {t("language.change")}
          </Quiet>
        )}
      </Row>
      {language && open && <LanguageChooser control={language} start={open} harnessName={state.harness.name} onClose={() => setOpen(null)} />}
    </>
  );
}
