import { useTranslation } from "react-i18next";
import { type CorePlaceProps, type CoreUiCtx, Rx } from "@humanharness/ui";
import { defineMod } from "@humanharness/mod-sdk";
import { LanguageHost, useLanguageControl } from "./ui/control-store";
import { LanguageOffer } from "./ui/LanguageOffer";
import { LanguageRow } from "./ui/LanguageRow";

/** Settings › General's first row. */
function GeneralRow({ client, state }: CorePlaceProps) {
  const language = useLanguageControl(client);
  return <LanguageRow state={state} {...(language ? { language } : {})} />;
}

/** Home's offer, before Start. */
function HomeOffer(props: CorePlaceProps) {
  const language = useLanguageControl(props.client);
  return <LanguageOffer {...props} {...(language ? { language } : {})} />;
}

/** Under the setup flow's folder step: the language is chosen once the app is set up. */
function SetupLine() {
  const { t } = useTranslation();
  return (
    <Rx.Text as="p" size="1" color="gray">
      {t("setupFlow.languageLater")}
    </Rx.Text>
  );
}

export default defineMod({
  id: "language",
  ui: (mod) => {
    // A core mod: its places and boot strings are not in mod-sdk's `UiCtx`.
    const ctx = mod as unknown as CoreUiCtx;
    ctx.place("app.always", LanguageHost);
    ctx.place("general.first", GeneralRow);
    ctx.place("home.offer", HomeOffer);
    ctx.place("setup.folderIntro", SetupLine);
    // The saved language's cached translation, awaited before the app's first words.
    ctx.bootStrings(async (language, english, client) => (await client.language?.strings(language, english)) ?? {});
  },
});
