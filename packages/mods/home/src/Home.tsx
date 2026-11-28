import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type AppState,
  AppFooter,
  BackupNotice,
  type EngineStatus,
  type FolderMove,
  HHLogo,
  type HarnessClient,
  Hidden,
  type HistoryTaskView,
  Icon,
  type LimitWindow,
  ProfileSwitcher,
  Rx,
  type SearchIntent,
  SettingsGear,
  type SetupStepsState,
  TopBar,
  WARN_AT,
  engineProblem,
  fiveHour,
  isConfigured,
  percent,
  shownLanguage,
  timeAgo,
  corePlace,
  useBlocks,
  useCurrentWindows,
  useTasks,
} from "@humanharness/ui";
import { PickUp, pickUpItems } from "./PickUp";

/** The first screen of every launch (spec 2026-10-11 "Home"). */
export function Home({
  state,
  client,
  onChange,
  status,
  checkFailed = false,
  limits,
  steps,
  onStart,
  onSetup,
  onSettings,
  onEngine,
  move,
  onAddProfile,
  onOpen,
}: {
  state: AppState;
  client: HarnessClient;
  /** The app state changed (the folder moved, the backup notice was dismissed). */
  onChange: (state: AppState) => void;
  /** Background check of the configured engine; null while it runs. */
  status: EngineStatus | null;
  /** The background check itself failed: shown as not connected. */
  checkFailed?: boolean;
  limits: LimitWindow[] | null;
  /** The harness's setup steps' state (setup-steps spec §4); null while it loads. Unused without setup steps. */
  steps?: SetupStepsState | null;
  /** The app is ready: the work screen. */
  onStart: () => void;
  /** Something is missing: the setup flow, at this harness step when it is one. */
  onSetup: (step?: string) => void;
  onSettings: () => void;
  onEngine: () => void;
  /** The app's folder move (HarnessApp): a move started in Settings still shows here. */
  move?: FolderMove;
  /** Harnesses with profiles: "Add <label>" (the setup screen at its profile step). */
  onAddProfile?: () => void;
  /** "Pick up where you left": a task's card was clicked (an open task, or History at that task). Absent: the work screen. */
  onOpen?: (intent: SearchIntent) => void;
}) {
  const { t, i18n } = useTranslation();
  const missingId = useId();
  const engineHintId = useId();
  const name = state.harness.name;
  const engine = state.engines.find((e) => e.id === state.config.engineId);
  const connected = checkFailed ? false : status ? engineProblem(status) === null : null;
  const current = useCurrentWindows(limits);
  const window = engine?.reportsLimits ? fiveHour(current) : undefined;
  // Spec 3f §1: start only when set up and the engine check passed; otherwise say what is missing.
  const configured = isConfigured(state.config);
  // Setup steps (setup-steps spec §4): a required one not done keeps Home on "Set up"; while their state loads, Start waits.
  const stepsKnown = state.setup === undefined || steps != null;
  const blocking = configured && state.setup ? (steps?.blocking ?? []) : [];
  // Profiles (spec §5): with no active profile, nothing under the folder can be used yet. It doesn't wait for the
  // switcher: "Set up" opens the profile step on its own.
  const needsProfile = configured && state.profiles !== undefined && !state.config.profile;
  const ready = configured && !needsProfile && connected === true && stepsKnown && blocking.length === 0;
  const checking = configured && !needsProfile && (connected === null || (connected === true && !stepsKnown));
  const stepLabel = (id: string) => state.setup?.find((s) => s.id === id)?.label ?? id;
  const engineName = engine?.name ?? state.config.engineId ?? "";
  const missingStep = checkFailed ? "check-failed" : status ? engineProblem(status) : null;

  // Pick up where you left (UI refresh spec §5.2): the open tasks of a harness with `parallel`, else History's latest tasks.
  const parallel = Boolean(state.parallel);
  const openTasks = useTasks(client, parallel && ready);
  const [past, setPast] = useState<HistoryTaskView[] | null>(null);
  useEffect(() => {
    if (!ready || parallel) return;
    let live = true;
    client.historyTasks().then(
      (groups) => live && setPast(groups),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client, ready, parallel]);
  const lang = shownLanguage(i18n);
  const pickUp = ready ? pickUpHome() : [];
  function pickUpHome() {
    const taskState = { running: "working", closing: "working", waiting: "waiting", checkpoint: "waiting", queued: "queued" } as const;
    const open = (openTasks?.tasks ?? []).map((x) => ({ id: x.id, title: x.label, state: taskState[x.state], updatedAt: Date.parse(x.startedAt) || 0 }));
    const history = (past ?? []).flatMap((g) =>
      g.taskId === null || g.jobId !== undefined
        ? []
        : [
            {
              id: g.taskId,
              title: g.noteTitle ?? (g.actionId && Object.hasOwn(state.actions, g.actionId) ? state.actions[g.actionId].label : g.actionId === null ? t("history.question") : t("history.task")),
              outcome: g.noteTitle ? ("noteSaved" as const) : ("inProgress" as const),
              endedAt: Date.parse(g.date) || 0,
            },
          ],
    );
    const items = pickUpItems({ open, history });
    return items.map((i) => {
      const task = openTasks?.tasks.find((x) => x.id === i.id);
      if (task) {
        const ago = timeAgo(task.startedAt, lang);
        // The phase's label, as the inbox shows it; a phase with no label is left out.
        const action = task.action && Object.hasOwn(state.actions, task.action) ? state.actions[task.action] : null;
        const phase = task.phase ? action?.phases?.find((p) => p.id === task.phase)?.label : undefined;
        return { ...i, status: t(`home.status.${i.status}`), where: [phase, ago].filter(Boolean).join(" · ") };
      }
      const group = past?.find((g) => g.taskId === i.id);
      const ago = group ? timeAgo(group.date, lang) : "";
      return { ...i, status: t(`home.status.${i.status}`), where: i.status === "noteSaved" ? t("home.noteSavedAgo", { ago }) : ago };
    });
  }
  const openPickUp = (id: string) => {
    const isOpen = openTasks?.tasks.some((x) => x.id === id) === true;
    if (onOpen) onOpen(isOpen ? { kind: "open-task", task: id } : { kind: "history", task: id });
    else {
      if (isOpen) void client.tasks.focus(id).catch(() => undefined);
      onStart();
    }
  };

  const startRef = useRef<HTMLButtonElement>(null);
  // What core mods put on Home (mods step 5), and whether one says the folder is busy.
  const registry = useBlocks();
  const place = { client, state, onChange };

  // Set up but one thing missing: the engine's problem, a profile to add, or the first required setup step.
  const oneStep = !configured
    ? null
    : missingStep
      ? t(`home.missing.step.${missingStep}`, { engine: engineName })
      : needsProfile && state.profiles
        ? t("home.missing.addProfile", { label: state.profiles.label })
        : blocking.length > 0
          ? stepLabel(blocking[0])
          : null;
  const firstSteps = [
    { label: t("home.missing.folder"), done: Boolean(state.config.folder) },
    { label: t("home.missing.engine"), done: false },
  ];

  return (
    <div className="hh-home">
      {/* Home shows the test-mode badge in the footer, not the top bar. */}
      <TopBar>
        {configured && state.profiles && onAddProfile && <ProfileSwitcher client={client} state={state} onSwitched={onChange} onAdd={onAddProfile} disabled={move?.moving === true || registry.slot("folderBusy").length > 0} />}
        <SettingsGear onClick={onSettings} />
      </TopBar>
      <main className="hh-home-main">
        <Rx.Flex direction="column" align="center" gap="2">
          {state.harness.logo ? <img className="hh-home-logo" src={state.harness.logo} alt="" /> : <HHLogo className="hh-home-logo" />}
          <Rx.Heading as="h1" size="7" className="hh-home-name">
            {name}
          </Rx.Heading>
          {state.harness.tagline && (
            <Rx.Text as="p" size="3" color="gray">
              {state.harness.tagline}
            </Rx.Text>
          )}
        </Rx.Flex>
        {!configured && (
          <Rx.Card size="2" className="hh-home-box" asChild>
            <section aria-labelledby={missingId}>
              <Rx.Heading as="h2" size="3" id={missingId}>
                {t("home.missing.title")}
              </Rx.Heading>
              <ol className="hh-home-steps">
                {firstSteps.map((step) => (
                  <li key={step.label}>
                    <Rx.Text size="2">{step.label}</Rx.Text>
                    {step.done ? (
                      <Rx.Badge color="green">
                        <Icon name="check" size={14} />
                        {t("home.missing.done")}
                      </Rx.Badge>
                    ) : (
                      <Rx.Badge color="orange">{t("home.missing.toDo")}</Rx.Badge>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          </Rx.Card>
        )}
        {oneStep && (
          <Rx.Callout.Root color="orange" className="hh-home-box">
            <Rx.Callout.Text>{t("home.missing.one", { step: oneStep })}</Rx.Callout.Text>
          </Rx.Callout.Root>
        )}
        {corePlace(registry, "home.offer", { ...place, ready, focusStart: () => startRef.current?.focus() })}
        {ready || checking ? (
          <Rx.Button ref={startRef} size="3" disabled={checking} onClick={onStart}>
            {t("home.start", { name })}
            <Icon name="next" size={18} />
          </Rx.Button>
        ) : (
          <Rx.Button
            size="3"
            onClick={() => (!missingStep && needsProfile && onAddProfile ? onAddProfile() : onSetup(!missingStep && blocking.length > 0 ? blocking[0] : undefined))}
          >
            {t("setupFlow.configure", { name })}
            <Icon name="next" size={18} />
          </Rx.Button>
        )}
        {engine ? (
          <>
            {/* The engine chip: it opens what it names (DESIGN.md "Chip"). */}
            <Rx.Button size="1" variant="outline" color="gray" onClick={onEngine} aria-describedby={engineHintId}>
              {engine.logo ? <img src={engine.logo} alt="" width={14} height={14} /> : <Icon name="engine" size={14} />}
              <span>{engine.name}</span>
              <Hidden>, </Hidden>
              <span className={connected ? "hh-dot ok" : "hh-dot"} aria-hidden="true" />
              <span>{connected === null ? t("home.checking") : connected ? t("home.connected") : t("home.notConnected")}</span>
              {window && (
                <>
                  <Hidden>, </Hidden>
                  <Rx.Text color={window.utilization >= WARN_AT ? "orange" : "gray"}>
                    {t("home.usage", { label: t("usage.five_hour"), percent: percent(window.utilization) })}
                  </Rx.Text>
                </>
              )}
            </Rx.Button>
            <Hidden id={engineHintId}>{t("home.engineHint")}</Hidden>
          </>
        ) : (
          <Rx.Text as="p" size="1" color="gray">
            {t("home.noEngine")}
          </Rx.Text>
        )}
        {ready && <PickUp items={pickUp} onOpen={openPickUp} />}
        <BackupNotice client={client} state={state} onChange={onChange} move={move} />
        {corePlace(registry, "home.notice", place)}
      </main>
      <AppFooter folder={state.config.folder} mock={state.mock} />
    </div>
  );
}
