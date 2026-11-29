import { type ComponentType, type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppFooter, SettingsGear, TopBar } from "./chrome";
import { Icon } from "./guide/icons";
import { type AppState, type HarnessClient, type ProfileView, type SetupStepProps, type SetupStepResult, type SetupStepView, type SetupStepsState, type TaskView, isConfigured } from "./client";
import { ConnectStep } from "./connections/ConnectStep";
import { EngineTab } from "./EngineTab";
import { FolderStep } from "./FolderStep";
import { systemLanguage } from "./language";
import { corePlace } from "./layout/CorePlace";
import { useBlocks } from "./layout/registry";
import type { BlockProps } from "./Message";
import { ProfileStep } from "./ProfileStep";
import { useProfiles } from "./ProfileSwitcher";
import { SetupStepForm } from "./SetupStepForm";
import { Rx } from "./guide";

/** The action bar's buttons (DESIGN.md "Buttons"): Cancel and Skip are quiet, Back is secondary, Next is primary. */
const quiet = { variant: "ghost", color: "gray" } as const;
const secondary = { variant: "outline", color: "gray" } as const;

/** A step's head: its title (the focus target on each step change) and its sentence. */
function StepHead({ id, headingRef, title, intro }: { id: string; headingRef: Ref<HTMLHeadingElement>; title: string; intro?: ReactNode }) {
  return (
    <Rx.Flex direction="column" gap="2">
      <Rx.Heading as="h2" size="5" id={id} ref={headingRef} tabIndex={-1}>
        {title}
      </Rx.Heading>
      {intro}
    </Rx.Flex>
  );
}

/** A step's sentence under its title. */
function Intro({ children }: { children: ReactNode }) {
  return (
    <Rx.Text as="p" size="2" color="gray">
      {children}
    </Rx.Text>
  );
}

/** A red notice that a save or a step didn't go through. */
function Problem({ children }: { children: ReactNode }) {
  return (
    <Rx.Callout.Root color="red" role="alert">
      <Rx.Callout.Text>{children}</Rx.Callout.Text>
    </Rx.Callout.Root>
  );
}

/** A core step, or a harness step by id (setup-steps spec §4). */
type Step = "folder" | "engine" | "profile" | "done" | `step:${string}`;
const stepOf = (id: string): Step => `step:${id}`;

export interface SetupFlowProps {
  client: HarnessClient;
  state: AppState;
  onChange: (state: AppState) => void;
  /** Back to Home; what was saved stays saved. */
  onCancel: () => void;
  /** The top bar's gear: Settings over the setup, which stays as it was underneath. */
  onSettings?: () => void;
  /** "Start <name>" on the last step: the work screen. */
  onStart: () => void;
  /** A harness step to open at (Home's missing step); the core steps are done. */
  startAt?: string;
  /** Only `startAt` (Settings' "Do it again"); its end goes back (`onCancel`). */
  only?: boolean;
  /** "Add <label>" (profiles spec §5): start at the profile step; the core steps are done. */
  newProfile?: boolean;
  /** The harness's own step components (`component` steps), by the name the manifest gives. */
  components?: Record<string, ComponentType<SetupStepProps>>;
  /** The harness's block components and state-only blocks, for a step kind's body (a chat). */
  blocks?: Record<string, ComponentType<BlockProps>>;
  stateBlocks?: string[];
}

/**
 * First-time setup, a screen of its own (spec 2026-10-14 §2): the folder, the engine, the harness's own steps
 * (setup-steps spec §4), then "All set". A harness with profiles has one more core step after the engine: the profile
 * (profiles spec §5 "Creating a profile"), when none is active and on every "Add <label>".
 */
export function SetupFlow({ client, state, onChange, onCancel, onSettings, onStart, startAt, only = false, newProfile = false, components = {}, blocks = {}, stateBlocks = [] }: SetupFlowProps) {
  const { t } = useTranslation();
  const name = state.harness.name;
  const harnessSteps = state.setup ?? [];
  /** Harnesses with profiles: the registry (the title, the privacy note) and whether this run made a profile. */
  const people = useProfiles(client, state.profiles !== undefined);
  const needsProfile = state.profiles !== undefined && !state.config.profile;
  const [madeProfile, setMadeProfile] = useState(false);
  /** A profile this run made but couldn't open (its id, and the name typed): the step says so, and Next can't make another. */
  const [stranded, setStranded] = useState<{ id: string; name: string } | null>(null);
  /** A profile's create is on its way. */
  const [creating, setCreating] = useState(false);
  const activeProfile = people?.list.find((p) => p.id === state.config.profile) ?? null;
  // A saved folder can't be changed here (it moves from Settings › General): the flow starts at the engine.
  const [withFolder] = useState(!state.config.folder);
  /** Opened at a harness step (Home, Settings): the core steps are done, and its first step's Back is Cancel. */
  const [entered] = useState(Boolean(startAt && isConfigured(state.config) && harnessSteps.some((s) => s.id === startAt)));
  const opened = entered ? startAt : undefined;
  const [step, setStep] = useState<Step>(
    newProfile && isConfigured(state.config) && state.profiles ? "profile" : opened ? stepOf(opened) : withFolder ? "folder" : "engine",
  );
  /** The harness steps this run goes through, in manifest order; null while their state loads. */
  const fixed = harnessSteps.length === 0 ? [] : only && opened ? [opened] : null;
  const [queue, setQueue] = useState<string[] | null>(fixed);
  const [selection, setSelection] = useState<{ engineId: string; ready: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  /** A harness step's skip or completion is on its way. */
  const [busy, setBusy] = useState(false);
  const [stepError, setStepError] = useState<"failed" | "incomplete" | null>(null);
  /** The step whose body says Next may be pressed (null: none): a connect step with every key set, or such a kind. */
  const [readyStep, setReadyStep] = useState<string | null>(null);
  /** A step seen not ready: when it turns ready, focus goes to its Next. */
  const unready = useRef<string | null>(null);
  const readyNext = useRef<HTMLButtonElement>(null);
  /** One `onReady` per step, so a body can name it in an effect's dependencies. */
  const reporters = useRef(new Map<string, (ready: boolean) => void>());
  const onReadyOf = (id: string) => {
    let report = reporters.current.get(id);
    if (!report) {
      report = (ready) => {
        setReadyStep((was) => (ready ? id : was === id ? null : was));
        if (!ready) unready.current = id;
      };
      reporters.current.set(id, report);
    }
    return report;
  };
  useEffect(() => {
    if (readyStep === null || unready.current !== readyStep) return;
    unready.current = null;
    readyNext.current?.focus();
  }, [readyStep]);
  /** Core mods' step kinds: what a step of such a kind draws and what its Next does; the first one counts. */
  const registry = useBlocks();
  const kindOf = (name: string) => registry.slot("setupStep").find((e) => e.kind === name);
  const hasKind = harnessSteps.some((s) => kindOf(s.kind) !== undefined);
  /** The open task, for such a step's Next (it may wait for the step's task, or close it first). */
  const [tasks, setTasks] = useState<TaskView | null>(null);
  useEffect(() => {
    if (!hasKind) return;
    let live = true;
    let seen = false;
    const off = client.onTasks((v) => {
      seen = true;
      if (live) setTasks(v);
    });
    client.getTasks().then(
      (v) => {
        if (live && !seen) setTasks(v);
      },
      () => {},
    );
    return () => {
      live = false;
      off();
    };
  }, [client, hasKind]);
  const headingId = useId();
  const folderFormId = useId();
  const stepFormId = useId();
  const profileFormId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  // A new step takes focus to its heading, so a screen reader starts reading there; an old refusal goes.
  useEffect(() => {
    heading.current?.focus();
    setStepError(null);
  }, [step]);

  // The steps not done yet (from the one opened at); skipped ones are offered again from Settings, never here. Read
  // once the folder is known: a folder chosen on the first step has its own setup.json, so nothing is read before it.
  const folder = state.config.folder;
  const all = harnessSteps.map((s) => s.id);
  const from = (ids: string[]) => (opened ? ids.slice(Math.max(0, ids.indexOf(opened))) : ids);
  const queueOf = (s: SetupStepsState) => from(all.filter((id) => id === opened || (Object.hasOwn(s.steps, id) ? s.steps[id] : "missing") === "missing"));
  useEffect(() => {
    if (fixed !== null || !folder) return;
    let live = true;
    setQueue(null);
    client.setupSteps.get().then(
      (s) => {
        if (live) setQueue(queueOf(s));
      },
      () => {
        if (live) setQueue(from(all));
      },
    );
    return () => {
      live = false;
    };
    // The steps and where the flow opened are fixed for the flow's life (HarnessApp keys it by them).
  }, [client, folder]);

  // "All set": the steps seen so far count from now on (spec §8 Q3).
  useEffect(() => {
    if (step === "done" && harnessSteps.length > 0) client.setupSteps.finish().catch(() => {});
  }, [step]);

  const current: SetupStepView | undefined = step.startsWith("step:") ? harnessSteps.find((s) => stepOf(s.id) === step) : undefined;
  const kind = current ? kindOf(current.kind) : undefined;
  // Leaving a step forgets its readiness: back on it, its body says it again. Here, before the new body's effects run.
  if (readyStep !== null && readyStep !== current?.id) setReadyStep(null);
  /** The run's steps; while they load, the one opened at. */
  const run = queue ?? (opened ? [opened] : []);
  /** After harness step `id`: the next one, else All set (or back, for a single step). */
  const after = (id: string) => {
    const following = run[run.indexOf(id) + 1];
    if (following !== undefined) setStep(stepOf(following));
    else if (only) onCancel();
    else setStep("done");
  };
  /** Back from harness step `id`: the previous one, or the engine when the flow came through it; null: Cancel. */
  const backFrom = (id: string): Step | null => {
    const i = run.indexOf(id);
    if (i > 0) return stepOf(run[i - 1]);
    return entered || madeProfile || newProfile ? null : "engine";
  };
  const settle = async (id: string, call: () => Promise<SetupStepResult>) => {
    setBusy(true);
    setStepError(null);
    try {
      const r = await call();
      if (r.ok) after(id);
      // Any other refusal (a setup.json that can't be saved included) is "didn't go through".
      else setStepError(r.reason === "incomplete" ? "incomplete" : "failed");
    } catch {
      setStepError("failed");
    } finally {
      setBusy(false);
    }
  };
  const skip = (id: string) => void settle(id, () => client.setupSteps.skip(id));
  const complete = (id: string) => void settle(id, () => client.setupSteps.complete(id));

  /** The profile exists and is active: this run goes on with its harness steps not done (its own setup.json). */
  const created = async (next: AppState) => {
    onChange(next);
    setMadeProfile(true);
    let ids = all;
    try {
      const s = await client.setupSteps.get();
      ids = ids.filter((id) => (Object.hasOwn(s.steps, id) ? s.steps[id] : "missing") === "missing");
    } catch {
      // Unknown: every step, as on a first run.
    }
    setQueue(ids);
    setStep(ids.length > 0 ? stepOf(ids[0]) : "done");
  };

  const next = async () => {
    if (!selection?.ready) return;
    setSaveError(false);
    // A saved folder and engine with no usable language would never count as set up: write the system's here.
    const patch = {
      ...(selection.engineId !== state.config.engineId ? { engineId: selection.engineId } : {}),
      ...(state.config.language ? {} : { language: systemLanguage() }),
    };
    let ids = run;
    if (Object.keys(patch).length > 0) {
      setSaving(true);
      try {
        onChange(await client.saveConfig(patch));
        // Now set up: the folder's setup.json is recorded (main does it on save), so read the steps again from it.
        if (fixed === null) ids = await client.setupSteps.get().then(queueOf, () => run);
      } catch {
        setSaveError(true);
        return;
      } finally {
        setSaving(false);
      }
      setQueue(ids);
    }
    setStep(needsProfile ? "profile" : ids.length > 0 ? stepOf(ids[0]) : "done");
  };

  // Once a profile is active (and not while a new one is being made), the title names the person (spec §5).
  const title = state.profiles && activeProfile && step !== "profile" ? t("profiles.setupTitle", { name, profile: activeProfile.title }) : t("setupFlow.title", { name });

  const savedEngine = state.engines.find((e) => e.id === state.config.engineId);

  if (step === "done") {
    const engine = savedEngine;
    return (
      <div className="hh-setup">
        <TopBar title={title} trailing={onSettings && <SettingsGear onClick={onSettings} />} />
        {/* The end (DESIGN.md "Assistant"): a dialog-wide column, centred like Inicio's, with the summary and Start. */}
        <main className="hh-setup-body done">
          <Rx.Flex asChild direction="column" align="center" gap="5">
            <section className="hh-setup-end" aria-labelledby={headingId}>
              <Rx.Heading as="h2" size="6" id={headingId} ref={heading} tabIndex={-1}>
                {t("setupFlow.readyTitle")}
              </Rx.Heading>
              <Rx.Box width="100%">
                <Rx.Card size="3">
                  <SummaryRow label={t("setupFlow.readyFolder")}>
                    <bdi dir="ltr">{state.config.folder}</bdi>
                  </SummaryRow>
                  <Rx.Separator size="4" />
                  <SummaryRow label={t("setupFlow.readyEngine")}>
                    {engine ? (engine.mock ? `${engine.name} · ${t("mock.modelName")}` : engine.name) : state.config.engineId}
                  </SummaryRow>
                </Rx.Card>
              </Rx.Box>
              <Rx.Flex direction="column" align="center" gap="2">
                <Rx.Button size="3" onClick={onStart}>
                  {t("home.start", { name })}
                  <Icon name="next" size={18} />
                </Rx.Button>
                <Rx.Text as="p" size="1" color="gray">
                  {t("setupFlow.readyHint")}
                </Rx.Text>
              </Rx.Flex>
            </section>
          </Rx.Flex>
        </main>
        <AppFooter mock={state.mock} />
      </div>
    );
  }

  // The core steps as today, then the harness steps of this run (only the opened one for a single step).
  const own = run.flatMap((id) => harnessSteps.filter((s) => s.id === id).map((s) => ({ id: stepOf(s.id), label: s.label })));
  const profileStep: { id: Step; label: string }[] =
    state.profiles && (needsProfile || newProfile || madeProfile) ? [{ id: "profile", label: t("profiles.stepLabel") }] : [];
  const steps: { id: Step; label: string; value?: string }[] =
    only && current
      ? own.filter((s) => s.id === step)
      : newProfile
        ? [...profileStep, ...own]
        : [
            { id: "folder", label: t("setupFlow.stepFolder"), value: state.config.folder },
            { id: "engine", label: t("setupFlow.stepEngine"), value: savedEngine?.name ?? state.config.engineId },
            ...profileStep.map((s) => ({ ...s, value: activeProfile?.title })),
            ...own,
          ];
  const at = steps.findIndex((s) => s.id === step);
  const back = current ? backFrom(current.id) : null;
  const waiting = busy || queue === null;
  // A step whose own left button is Back still gets a Cancel at the far left, so setup can be left at any step.
  const hasBack = current ? back !== null : step === "profile" ? !newProfile : step === "engine" && withFolder;

  return (
    <div className="hh-setup">
      {/* The header holds the title and the gear only: other buttons would grow it past a header's height. */}
      <TopBar title={title} trailing={onSettings && <SettingsGear onClick={onSettings} />} />
      <div className="hh-setup-frame">
        {/* The steps on the left (UI refresh spec §5.6): done ones with their value, "Step n of m" under the current one. */}
        {/* One "Steps" name, on the list (the tests and the stepper before it name the list). */}
        {/* Marco, 2026-11-04: no marks; a done step shows its value in 12 grey, an upcoming one is grey, the current
            one is a white card with "Step n of m". */}
        <nav className="hh-setup-nav">
          <ol className="hh-setup-steps" aria-label={t("setupFlow.stepsLabel")}>
            {steps.map((s, i) => {
              const text = (
                <Rx.Flex direction="column" gap="1">
                  <Rx.Text size="2" weight={i === at ? "medium" : "regular"} color={i > at ? "gray" : undefined}>
                    {s.label}
                  </Rx.Text>
                  {i < at && s.value && (
                    <Rx.Text size="1" color="gray" className="hh-gd-path">
                      <bdi dir={s.id === "folder" ? "ltr" : "auto"}>{s.value}</bdi>
                    </Rx.Text>
                  )}
                  {i === at && (
                    <Rx.Text size="1" color="gray">
                      {t("setupFlow.stepOf", { n: at + 1, count: steps.length })}
                    </Rx.Text>
                  )}
                </Rx.Flex>
              );
              return i === at ? (
                <Rx.Card key={s.id} asChild size="1" variant="classic">
                  <li aria-current="step">{text}</li>
                </Rx.Card>
              ) : (
                <li key={s.id}>{text}</li>
              );
            })}
          </ol>
        </nav>
        <main className="hh-setup-body">
          <div className="hh-setup-step">
            {current ? (
              <Rx.Flex key={current.id} asChild direction="column" gap="4">
              <section aria-labelledby={headingId}>
                <StepHead id={headingId} headingRef={heading} title={current.label} intro={current.description && <Intro>{current.description}</Intro>} />
                {current.kind === "form" && <SetupStepForm client={client} step={current} formId={stepFormId} onDone={() => after(current.id)} />}
                {current.kind === "component" && (
                  <ComponentStep
                    client={client}
                    step={current}
                    components={components}
                    profile={state.profiles ? activeProfile : null}
                    done={() => complete(current.id)}
                    skip={() => skip(current.id)}
                  />
                )}
                {current.kind === "connect" && <ConnectStep client={client} step={current} onReady={onReadyOf(current.id)} />}
                {kind && <kind.Body client={client} state={state} step={current} blocks={blocks} stateBlocks={stateBlocks} onReady={onReadyOf(current.id)} />}
                {stepError && (
                  <Problem>{t(stepError === "failed" ? "setupSteps.failed" : current.kind === "connect" ? "connections.stepIncomplete" : (kind?.incomplete ?? "setupSteps.incomplete"))}</Problem>
                )}
              </section>
              </Rx.Flex>
            ) : step === "profile" && state.profiles ? (
              <Rx.Flex asChild direction="column" gap="4">
              <section aria-labelledby={headingId}>
                <StepHead id={headingId} headingRef={heading} title={t("profiles.heading", { name })} intro={<Intro>{t("profiles.intro", { label: state.profiles.label })}</Intro>} />
                <ProfileStep
                  client={client}
                  state={state}
                  formId={profileFormId}
                  others={(people?.list ?? []).filter((p) => !p.archived && p.id !== stranded?.id).length}
                  stranded={stranded ? (people?.list.find((p) => p.id === stranded.id)?.title ?? stranded.name) : null}
                  onCreated={(next) => void created(next)}
                  onStranded={(id, typed) => setStranded({ id, name: typed })}
                  onSending={setCreating}
                />
              </section>
              </Rx.Flex>
            ) : step === "folder" ? (
              <Rx.Flex asChild direction="column" gap="4">
              <section aria-labelledby={headingId}>
                <StepHead
                  id={headingId}
                  headingRef={heading}
                  title={t("setupFlow.folderHeading")}
                  intro={
                    <>
                      <Intro>{t("setupFlow.folderIntro", { name })}</Intro>
                      {corePlace(registry, "setup.folderIntro", { client, state, onChange })}
                    </>
                  }
                />
                <FolderStep
                  client={client}
                  state={state}
                  formId={folderFormId}
                  onSaved={(s) => {
                    onChange(s);
                    if (s.config.folder) setStep("engine");
                  }}
                />
              </section>
              </Rx.Flex>
            ) : (
              <Rx.Flex asChild direction="column" gap="4">
              <section aria-labelledby={headingId}>
                {/* A mock app has no plan or account to bring: only the test-mode caption. */}
                <StepHead
                  id={headingId}
                  headingRef={heading}
                  title={t("setupFlow.engineHeading", { name })}
                  intro={<Intro>{state.mock ? t("mock.only") : t("setupFlow.engineIntro", { name })}</Intro>}
                />
                <EngineTab client={client} state={state} onChange={onChange} setup onSelection={(engineId, ready) => setSelection({ engineId, ready })} />
                {saveError && <Problem>{t("setupFlow.saveError")}</Problem>}
              </section>
              </Rx.Flex>
            )}
            {/* The step's buttons follow it, in the same column (Marco, 2026-11-04): Cancel at the left, Back, Skip and
                Next at the right. */}
            <Rx.Flex className="hh-setup-actions" align="center" justify="end" gap="3" wrap="wrap">
              {hasBack && (
                // Not while a save or create is on its way: its answer would move the flow on from wherever it went.
                <Rx.Button {...quiet} aria-label={t("setupFlow.cancelSetup")} disabled={busy || saving || creating} onClick={onCancel}>
                  {t("setupFlow.cancel")}
                </Rx.Button>
              )}
              {current ? (
                <>
                  {back ? (
                    <Rx.Button {...secondary} disabled={busy} onClick={() => setStep(back)}>
                      {t("setupFlow.back")}
                    </Rx.Button>
                  ) : (
                    <Rx.Button {...quiet} disabled={busy} onClick={onCancel}>
                      {t("setupFlow.cancel")}
                    </Rx.Button>
                  )}
                  {/* The form draws no buttons of its own (it has a formId): Skip lives here, next to Next. */}
                  {!current.required && (
                    <Rx.Button {...quiet} disabled={waiting} onClick={() => skip(current.id)}>
                      {t("setupSteps.skip")}
                    </Rx.Button>
                  )}
                  {/* A form's Next submits it from here, like the folder step's; a component step ends itself (done()). */}
                  {current.kind === "form" && (
                    <Rx.Button type="submit" form={stepFormId} disabled={waiting}>
                      {t("setupFlow.next")}
                    </Rx.Button>
                  )}
                  {/* A step kind says when its Next waits and what it does. */}
                  {kind && (
                    <Rx.Button
                      ref={readyNext}
                      disabled={waiting || kind.busy({ step: current, tasks }) || (kind.reportsReady === true && readyStep !== current.id)}
                      onClick={() => void settle(current.id, () => kind.next({ client, step: current, tasks }))}
                    >
                      {t("setupFlow.next")}
                    </Rx.Button>
                  )}
                  {/* A connect step's Next waits for every key it lists (tools spec §9). */}
                  {current.kind === "connect" && (
                    <Rx.Button ref={readyNext} disabled={waiting || readyStep !== current.id} onClick={() => complete(current.id)}>
                      {t("setupFlow.next")}
                    </Rx.Button>
                  )}
                </>
              ) : (
                <>
                  {/* The profile step: Cancel when it was opened by "Add", else Back to the engine. */}
                  {step === "profile" && (
                    <>
                      {/* Not while a create is on its way: its answer would move the flow on from wherever it went. */}
                      {newProfile ? (
                        <Rx.Button {...quiet} disabled={creating} onClick={onCancel}>
                          {t("setupFlow.cancel")}
                        </Rx.Button>
                      ) : (
                        <Rx.Button {...secondary} disabled={creating} onClick={() => setStep("engine")}>
                          {t("setupFlow.back")}
                        </Rx.Button>
                      )}
                      <Rx.Button type="submit" form={profileFormId} disabled={creating || stranded !== null}>
                        {t("setupFlow.next")}
                      </Rx.Button>
                    </>
                  )}
                  {/* Not while the engine is being saved: its answer would move the flow on from wherever it went. */}
                  {step !== "profile" && !hasBack && (
                    <Rx.Button {...quiet} disabled={saving} onClick={onCancel}>
                      {t("setupFlow.cancel")}
                    </Rx.Button>
                  )}
                  {hasBack && step === "engine" && (
                    <Rx.Button {...secondary} disabled={saving} onClick={() => setStep("folder")}>
                      {t("setupFlow.back")}
                    </Rx.Button>
                  )}
                  {/* The folder step's Next submits its form from here, so it sits where the engine step's does. */}
                  {step === "folder" && (
                    <Rx.Button type="submit" form={folderFormId}>
                      {t("setupFlow.next")}
                    </Rx.Button>
                  )}
                  {/* With harness steps, it also waits for which of them this run goes through. */}
                  {step === "engine" && (
                    <Rx.Button disabled={!selection?.ready || saving || queue === null} onClick={() => void next()}>
                      {t("setupFlow.next")}
                    </Rx.Button>
                  )}
                </>
              )}
            </Rx.Flex>
            {/* The engine step says nothing is final (UI refresh spec §5.6), under the buttons that move on. */}
            {step === "engine" && (
              <Rx.Text as="p" size="1" color="gray" align="right">
                {t("setupFlow.readyHint")}
              </Rx.Text>
            )}
          </div>
        </main>
      </div>
      <AppFooter mock={state.mock} />
    </div>
  );
}

/** One line of the end's summary: its name on the left, the value on the right (a path breaks anywhere). */
function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    // The label over its value, both from the start: a long folder path wraps as a block, not as a ragged right edge.
    <Rx.Flex direction="column" gap="1" py="3" align="start">
      <Rx.Text size="1" color="gray" align="left">
        {label}
      </Rx.Text>
      <Rx.Text size="2" align="left" className="hh-gd-path">
        {children}
      </Rx.Text>
    </Rx.Flex>
  );
}

/** A `component` step: the harness's own React step, or a line saying it can't be shown (setup-steps spec §3). */
function ComponentStep({
  client,
  step,
  components,
  profile,
  done,
  skip,
}: {
  client: HarnessClient;
  step: SetupStepView;
  components: Record<string, ComponentType<SetupStepProps>>;
  /** The active profile in a harness with profiles; null without them. */
  profile: ProfileView | null;
  done: () => void;
  skip: () => void;
}) {
  const { t } = useTranslation();
  const name = step.component ?? "";
  const Component = Object.hasOwn(components, name) ? components[name] : undefined;
  if (!Component) return <Problem>{t("setupSteps.missingComponent")}</Problem>;
  return <Component client={client} profile={profile} done={done} skip={skip} />;
}
