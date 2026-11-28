import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { AppState, CorePlaceProps, HarnessClient } from "@humanharness/ui";
import { type LanguageControl, useLanguage } from "./language-control";

/**
 * One language control per window: `LanguageHost` runs it for as long as the app is on screen, so a run's end switches
 * the language whatever is shown, and the Settings row and Home's offer read it here.
 */
interface Store {
  control: LanguageControl | undefined;
  readonly listeners: Set<() => void>;
}

const stores = new WeakMap<HarnessClient, Store>();

function storeFor(client: HarnessClient): Store {
  let store = stores.get(client);
  if (!store) {
    store = { control: undefined, listeners: new Set() };
    stores.set(client, store);
  }
  return store;
}

function publish(store: Store, control: LanguageControl | undefined) {
  if (store.control === control) return;
  store.control = control;
  for (const heard of store.listeners) heard();
}

/** The window's language control; undefined without `client.language` (D0) or with no host on screen. */
export function useLanguageControl(client: HarnessClient): LanguageControl | undefined {
  const store = storeFor(client);
  return useSyncExternalStore(
    (heard) => {
      store.listeners.add(heard);
      return () => void store.listeners.delete(heard);
    },
    () => store.control,
  );
}

const isEnglish = (tag: string): boolean => tag === "en" || tag.startsWith("en-");

/** Language on demand (plan 5b), in the `app.always` place: draws nothing. */
export function LanguageHost({ client, state, onChange, harnessStrings }: CorePlaceProps) {
  const { i18n } = useTranslation();
  // The latest state: a switch or a started run answers after later changes.
  const latest = useRef<AppState>(state);
  latest.current = state;
  const patch = (config: AppState["config"]) => {
    const next = { ...latest.current, config: { ...latest.current.config, ...config } };
    latest.current = next;
    onChange(next);
  };
  // Asks main for nothing until the Language row, the picker or the offer card loads it. Main also saves
  // `languageOffered` when a non-English language is chosen or its run starts; the window's copy follows, so Home's
  // offer card stays answered (and stops asking for the state) without a reload.
  const control = useLanguage(client, i18n, harnessStrings ?? {}, (tag) => patch({ language: tag, ...(isEnglish(tag) ? {} : { languageOffered: true }) }));
  const store = storeFor(client);
  // A new object on every render, as the hook's is: the readers draw what the host sees.
  useLayoutEffect(() => {
    publish(
      store,
      client.language
        ? {
            ...control,
            translate: async (tag) => {
              const ok = await control.translate(tag);
              if (ok) patch({ languageOffered: true });
              return ok;
            },
          }
        : undefined,
    );
  });
  useLayoutEffect(() => () => publish(store, undefined), [store]);
  return null;
}
