import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Trans, useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import {
  ArrowUturnLeftIcon,
  CheckIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  QuestionMarkCircleIcon,
  HandRaisedIcon,
  MegaphoneIcon,
} from '@heroicons/react/24/outline';
import { useAuthStore } from '@/store/authStore';
import { taskService, SnoozeReason, TaskWithCoverage } from '@/services/taskService';
import { plantService } from '@/services/plantService';
import { climateService } from '@/services/climateService';
import { householdService, type ActivityEvent } from '@/services/householdService';
import { deriveClimateSignals, climateSkipSuggestion } from '@/features/tasks/climateSignals';
import {
  AskedForHelpBadge,
  ClaimControls,
  ClimateSkipChip,
  CoveringBadge,
  UpForGrabsBadge,
} from '@/features/tasks/taskRowExtras';
import { isHelpRequestOpen } from '@/features/tasks/helpRequest';
import {
  useClaimTaskMutation,
  useSkipCycleMutation,
  useUnclaimTaskMutation,
} from '@/features/tasks/taskMutations';
import { careRuleFor, useCareRuleGate } from '@/features/tasks/useCareRuleGate';
import { useDeferredCompletion } from '@/features/plants/useDeferredCompletion';
import { useOverdueAlerts } from '@/hooks/useOverdueAlerts';
import { useLocalDay } from '@/hooks/useLocalDay';
import { useActiveHousehold } from '@/hooks/useActiveHousehold';
import { useActiveHouseholdRole } from '@/hooks/useActiveHouseholdRole';
import { CommonPlantPicker } from '@/features/onboarding/CommonPlantPicker';
import { YearInReviewCard } from './YearInReviewCard';
import { ClimateCard } from './ClimateCard';
import { MoveDayCard } from './MoveDayCard';
import { SharedCarePulse } from './SharedCarePulse';
import { GoingAwaySoonCard } from './GoingAwaySoonCard';
import { Card, CardHeader } from '@/components/Card';
import { Button } from '@/components/Button';
import { buttonStyles } from '@/components/buttonStyles';
import { PageHeader } from '@/components/PageHeader';
import { PlantGridSkeleton, ListSkeleton } from '@/components/Skeleton';
import { EmptyState } from '@/components/EmptyState';
import { EmptyActivity } from '@/components/illustrations/EmptyActivity';
import { Alert } from '@/components/Alert';
import { NoCardTrialNotice } from '@/features/billing/NoCardTrialNotice';
import { SprigDivider } from '@/components/brand/SprigDivider';
import { DashboardHeaderArt } from '@/components/headers/DashboardHeaderArt';
import { PlantImage } from '@/components/PlantImage';
import { useSpaces } from '@/hooks/useSpaces';
import { plantLocationLabel } from '@/utils/spaces';
import { TaskLocation } from '@/components/TaskLocation';
import { getErrorMessage } from '@/services/api';
import clsx from 'clsx';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { hasNativeFrame } from '@/lib/platform';
import { completedTaskName, taskTypeLabels, taskTypeStyles } from '@/utils/taskTypeConfig';
import { formatDate, formatDueDate, isOverdue, isToday } from '@/utils/date';
import { filterActivity, type ActivityFilter } from './activityFeed';

export function DashboardPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('nav.dashboard'));
  // Overdue and due today are read off the clock below: render again when the
  // date changes.
  useLocalDay();
  const user = useAuthStore((state) => state.user);
  const { householdId, householdQuery } = useActiveHousehold();
  // Who may add a plant: any member of the active household, admin or not
  // (POST /plants has no admin check). A role we could not resolve is not
  // permission, so the one-tap picker waits for it; the plain "Add your first
  // plant" link stays either way and the server still decides.
  const role = useActiveHouseholdRole();
  const canAddPlants = role === 'admin' || role === 'member';

  const {
    data: upcomingTasks,
    isLoading: tasksLoading,
    error: tasksError,
  } = useQuery({
    queryKey: ['tasks', householdId, 'upcoming'],
    queryFn: taskService.getUpcomingTasks,
    enabled: Boolean(householdId),
  });
  // The whole schedule, not just this week. `/tasks/upcoming` stops at seven
  // days, so an empty week said "No tasks yet" to households whose every task
  // is further out (succulents, monthly feeding, the day after a round of
  // care). Same key as SharedCarePulse, so this is one shared request.
  const { data: allTasks } = useQuery(
    householdQuery(
      (hh) => ['tasks', hh],
      () => taskService.getTasks()
    )
  );
  const { byId: spacesById, unavailable: spacesUnavailable } = useSpaces();
  // A failed rooms read must not render as "Unplaced" — that is a placement
  // claim nobody computed. `locationUnknown` says which of the two it is.
  const unplacedLabel = spacesUnavailable ? t('spaces.locationUnknown') : t('spaces.unplaced');

  const {
    data: plants,
    isLoading: plantsLoading,
    error: plantsError,
  } = useQuery({
    queryKey: ['plants', householdId],
    queryFn: () => plantService.getPlants(),
    enabled: Boolean(householdId),
  });

  useOverdueAlerts(upcomingTasks, householdId);

  const {
    data: activity,
    isLoading: activityLoading,
    error: activityError,
  } = useQuery(
    householdQuery(
      (hh) => ['household', hh, 'activity'],
      // Pull a wider window so client-side filters have something to chew on;
      // 50 keeps round-trip light while making the "Plants" or "People" pills
      // feel non-empty even when watering dominates the feed.
      (hh) => householdService.getActivity(hh, 50)
    )
  );

  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const filteredActivity = useMemo(
    () => filterActivity(activity ?? [], activityFilter).slice(0, 10),
    [activity, activityFilter]
  );

  // Done waits out the same 5-second Undo window as everywhere else
  // (useDeferredCompletion, one shared queue): nothing is written until it
  // passes, and Undo inside it writes nothing.
  const deferred = useDeferredCompletion(householdId);

  // Same climate query the ClimateCard below issues (shared key → one
  // fetch); powers the "Rain expected — skip this cycle?" chips on rows.
  const { data: climate } = useQuery(
    householdQuery(
      (hh) => ['household', hh, 'climate'],
      (hh) => climateService.getClimate(hh),
      { staleTime: 30 * 60 * 1000 }
    )
  );
  const climateSignals = deriveClimateSignals(climate);
  const plantsById = useMemo(() => new Map((plants ?? []).map((p) => [p.id, p])), [plants]);
  // House rule gate (see useCareRuleGate): shows the plant's care rule before
  // a completion goes through; with no rule the click completes as before.
  const careRuleGate = useCareRuleGate<TaskWithCoverage>(
    (task) => careRuleFor(plantsById.get(task.plantId)),
    (task) => {
      deferred.schedule(task, plantsById.get(task.plantId)?.name ?? task.plantName);
    }
  );
  const doneOrUndo = (task: TaskWithCoverage) =>
    deferred.pending.has(task.id) ? deferred.undo(task.id) : careRuleGate.request(task);
  const placementForTask = (task: TaskWithCoverage) => {
    const spaceId = plantsById.get(task.plantId)?.spaceId;
    return spaceId ? spacesById.get(spaceId) : undefined;
  };
  /**
   * Where a task's plant lives, in three states (ADR 0010). `plantsById` is
   * empty both while `GET /plants` is in flight and after it fails, and every
   * row used to read the emptiness as "Unplaced" — a placement claim about
   * every plant in the household that nobody computed.
   */
  const taskLocationLabel = (plantId: string): string | null => {
    const plant = plantsById.get(plantId);
    if (plant) return plantLocationLabel(plant, spacesById, unplacedLabel);
    return plantsLoading && !plantsError ? null : t('spaces.locationUnknown');
  };

  const claimMutation = useClaimTaskMutation(householdId);
  const unclaimMutation = useUnclaimTaskMutation(householdId);
  const skipMutation = useSkipCycleMutation(householdId);

  // Partitioned by the calendar predicate, never by a display label. These
  // used to test `formatDueDate(...) === 'Today'`, so translating or rewording
  // that label would have silently moved every task out of "due today" (#342).
  const overdueTasks = upcomingTasks?.filter((task) => isOverdue(task.nextDue)) || [];
  const todayTasks =
    upcomingTasks?.filter((task) => !isOverdue(task.nextDue) && isToday(task.nextDue)) || [];
  const laterTasks =
    upcomingTasks?.filter((task) => !isOverdue(task.nextDue) && !isToday(task.nextDue)) || [];

  /**
   * What this card lists: work that can be done now. Not a forecast.
   *
   * `GET /tasks/upcoming` returns everything due within SEVEN DAYS, and
   * completing a task advances `nextDue` by its frequency. So a weekly task —
   * the most common watering interval there is — lands exactly back inside the
   * window the moment it is completed and **can never be cleared from this
   * list**. Observed in production: mark done, refresh, still there, with the
   * completion correctly recorded and `nextDue` correctly a week out. Nothing
   * was broken; the card was answering a different question than the one a
   * person asks when they look at it.
   *
   * A card that cannot respond to the action it offers teaches people the
   * button does not work. Overdue and today are the things a household can
   * act on; everything else is a schedule, and `/tasks` is where a schedule
   * belongs.
   *
   * `laterTasks` is still computed — the count below tells people the rest of
   * the week exists, so narrowing this list does not hide anything from them.
   */
  const actionableTasks = [...overdueTasks, ...todayTasks];

  // The soonest task on the whole schedule, for the empty week. Only a loaded
  // list that is really empty may say "No tasks yet".
  const nextScheduledTask = useMemo(() => {
    let next: TaskWithCoverage | null = null;
    for (const task of allTasks ?? []) {
      const due = new Date(task.nextDue).getTime();
      if (!Number.isFinite(due)) continue;
      if (!next || due < new Date(next.nextDue).getTime()) next = task;
    }
    return next;
  }, [allTasks]);
  const reallyNoTasks = allTasks !== undefined && allTasks.length === 0;

  // `undefined` data covers loading AND a failed fetch. Keying on the loading
  // flag alone published a failed plants/tasks read as the number 0 — "you
  // have no plants", "nothing is overdue" — which is the same
  // absence-as-zero the plan meters had (#308). No data means no number: the
  // metric renders an em dash instead of a reassuring zero.
  const plantCount = plants === undefined ? null : plants.length;
  const todayCount = upcomingTasks === undefined ? null : todayTasks.length;
  const overdueCount = upcomingTasks === undefined ? null : overdueTasks.length;
  // An account with no name gets a greeting written without one, so each
  // language can say it naturally instead of filling in a stand-in name.
  const firstName = user?.name?.split(' ')[0] || undefined;

  const welcome = firstName
    ? t('dashboard.welcomeBack', { name: firstName })
    : t('dashboard.welcomeBackNoName');
  // In the apps the bar already titles this screen "Home". The page's own h1
  // says the same, so it is not drawn a second time, and the welcome is a line.
  const native = hasNativeFrame();

  return (
    <div className={native ? 'space-y-8' : 'space-y-10'}>
      <PageHeader
        eyebrow={t('dashboard.eyebrow')}
        title={native ? t('nav.home') : welcome}
        description={
          native ? `${welcome}. ${t('dashboard.description')}` : t('dashboard.description')
        }
        art={<DashboardHeaderArt className="w-full h-auto" />}
      />

      {/* Inline metadata row — demoted from the old 3-tile hero grid. The
          page no longer shouts numbers at you; the dashboard art is the
          focal element and these read as a quiet status line beneath the
          title. */}
      {/* `mt-10` replaces a `-mt-4` that never actually applied. Tailwind v3
          implemented `space-y-10` as a margin-TOP on each later sibling, which
          outranked this element's own `-mt-4`, so the row has always sat 40px
          below the header. v4 implements the same utility as a margin-BOTTOM on
          each earlier sibling, leaving margin-top free — which let the stale
          `-mt-4` take effect and pulled the row up 24px. Stating the 40px
          directly keeps the shipped spacing and no longer depends on which
          side of the gap the space-y utility happens to own. */}
      <dl
        className={clsx(
          'flex flex-wrap items-baseline gap-x-4 sm:gap-x-8 gap-y-3 text-sm',
          !native && 'mt-10'
        )}
      >
        <Metric label={t('nav.plants')} value={plantCount} />
        <Metric label={t('today.dueToday')} value={todayCount} />
        <Metric
          label={t('tasks.list.overdue')}
          value={overdueCount}
          emphasis={overdueCount && overdueCount > 0 ? 'alert' : undefined}
        />
      </dl>

      <NoCardTrialNotice placement="dashboard" />

      <SharedCarePulse />

      {/* Upcoming Tasks */}
      <Card variant="paper" padding="none">
        <div className="px-6 py-5 border-b border-primary-100/70">
          <CardHeader
            title={t('dashboard.toDoNow')}
            description={
              // The rest-of-week count belongs here only when there is a list
              // above it to contrast with. With nothing to do, the empty state
              // below already says it, and saying it twice on one card reads
              // as a bug rather than emphasis.
              laterTasks.length > 0 && actionableTasks.length > 0
                ? t('dashboard.toDoNowDescriptionLater', { count: laterTasks.length })
                : t('dashboard.toDoNowDescription')
            }
            action={
              <Link to="/tasks" className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
                {t('dashboard.viewAll')}
              </Link>
            }
          />
        </div>

        {tasksLoading ? (
          <div className="px-6 py-2">
            <ListSkeleton rows={4} />
          </div>
        ) : tasksError ? (
          <div className="p-6">
            <Alert variant="error">{getErrorMessage(tasksError)}</Alert>
          </div>
        ) : !upcomingTasks || actionableTasks.length === 0 ? (
          /* Two different empty states, because they mean different things and
             one of them used to lie. With work still scheduled this week,
             "All caught up! Add tasks to your plants" is wrong twice over —
             they have tasks, and more are coming — so it says what is actually
             true and points at where the rest lives. */
          laterTasks.length > 0 ? (
            <EmptyState
              title={t('dashboardTasksEmpty.laterTitle')}
              description={t('dashboardTasksEmpty.laterBody', { count: laterTasks.length })}
              action={
                <Link to="/tasks" className={buttonStyles()}>
                  {t('dashboardTasksEmpty.viewTasks')}
                </Link>
              }
            />
          ) : reallyNoTasks ? (
            <EmptyState
              title={t('dashboardTasksEmpty.noneTitle')}
              description={t('dashboardTasksEmpty.noneBody')}
              action={
                <Link to="/plants" className={buttonStyles()}>
                  {t('dashboardTasksEmpty.viewPlants')}
                </Link>
              }
            />
          ) : (
            /* Tasks exist, just none in the next seven days (or the full list
               has not loaded, in which case this is still true). */
            <EmptyState
              title={t('dashboardTasksEmpty.notThisWeekTitle')}
              description={
                nextScheduledTask
                  ? t('dashboardTasksEmpty.notThisWeekNext', {
                      // The translated task type, so a Spanish screen never
                      // embeds the English "Water"; a custom name is the
                      // household's own words and stays as typed.
                      task:
                        nextScheduledTask.customType ||
                        t(
                          `tasks.types.${nextScheduledTask.type}`,
                          taskTypeLabels[nextScheduledTask.type] ?? nextScheduledTask.type
                        ),
                      plant: nextScheduledTask.plantName,
                      date: formatDate(nextScheduledTask.nextDue),
                    })
                  : t('dashboardTasksEmpty.notThisWeekBody')
              }
              action={
                <Link to="/tasks" className={buttonStyles()}>
                  {t('dashboardTasksEmpty.viewTasks')}
                </Link>
              }
            />
          )
        ) : (
          <ul className="divide-y divide-primary-100/60">
            {/* Overdue and today only — `laterTasks` is deliberately not here.
                See the queue note above `actionableTasks`. */}
            {actionableTasks.slice(0, 10).map((task) => (
              <TaskItem
                key={task.id}
                task={task}
                locationLabel={taskLocationLabel(task.plantId)}
                onComplete={doneOrUndo}
                isPending={deferred.pending.has(task.id)}
                skipReason={climateSkipSuggestion(task, placementForTask(task), climateSignals)}
                onSkip={(t, reason) => skipMutation.mutate({ task: t, reason })}
                skipPending={skipMutation.isPending}
                onClaim={(id) => claimMutation.mutate(id)}
                onUnclaim={(id) => unclaimMutation.mutate(id)}
                claimPending={claimMutation.isPending || unclaimMutation.isPending}
              />
            ))}
          </ul>
        )}
      </Card>
      {careRuleGate.dialog}

      <SprigDivider className="mx-auto h-6 w-40 text-primary-700/40" aria-hidden="true" />

      {/* Recent Plants */}
      <Card variant="paper">
        <CardHeader
          title={t('dashboard.yourPlants')}
          action={
            <Link to="/plants/new" className={buttonStyles({ size: 'sm' })}>
              {t('plants.addPlant')}
            </Link>
          }
        />

        {plantsLoading ? (
          <PlantGridSkeleton count={8} />
        ) : plantsError ? (
          <Alert variant="error">{getErrorMessage(plantsError)}</Alert>
        ) : plants && plants.length === 0 && householdId && canAddPlants ? (
          // A household that skipped (or predates) the first run lands here
          // with nothing in it: 37 of 43 on 2026-10-23. The same one-tap
          // houseplant shortcut the first run opens with, so the first plant
          // is a tap away here too. Shown only for a settled empty read: a
          // failed one is the error above, and a loading one the skeleton.
          <div data-testid="dashboard-empty-picker">
            <CommonPlantPicker
              householdId={householdId}
              onAdded={() => undefined}
              method="dashboard_empty"
              native={native}
              headingAs="h3"
            />
            <p className="mt-5 text-sm text-gray-600">
              <Link
                to="/plants/new"
                className="font-medium text-primary-700 underline underline-offset-2 hover:text-primary-800"
              >
                {t('dashboardEmpty.somethingElse')}
              </Link>
            </p>
          </div>
        ) : !plants || plants.length === 0 ? (
          <EmptyState
            title={t('plants.list.emptyTitle')}
            description={t('dashboard.firstPlantDescription')}
            action={
              <Link to="/plants/new" className={buttonStyles({ size: 'lg' })}>
                {t('plants.addFirst')}
              </Link>
            }
            hint={t('dashboard.firstPlantHint')}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3 lg:grid-cols-4 large-text:grid-cols-1">
            {plants.slice(0, 8).map((plant) => (
              <Link
                key={plant.id}
                to={`/plants/${plant.id}`}
                className="group block rounded-lg border border-primary-100/70 bg-paper/60 p-4 transition-all hover:border-primary-400 hover:bg-paper hover:shadow-journal"
              >
                <div className="aspect-square rounded-md bg-parchment mb-3 overflow-hidden ring-1 ring-primary-100/50">
                  <PlantImage
                    plant={plant}
                    width={200}
                    height={200}
                    className="transition-transform group-hover:scale-105"
                  />
                </div>
                <p className="text-sm font-medium text-ink truncate">{plant.name}</p>
                <p className="text-xs text-gray-600 truncate">
                  {plantLocationLabel(plant, spacesById, unplacedLabel)}
                </p>
              </Link>
            ))}
          </div>
        )}
      </Card>

      {/* Going away soon? — a way into sitter links; hides itself when one is
          live, when there are no plants, or for 30 days after "Not now". */}
      <GoingAwaySoonCard />

      {/* Seasonal Move Day — renders only when a list exists */}
      <MoveDayCard />

      {/* Year-in-review summary */}
      <ClimateCard />

      <YearInReviewCard />

      {/* Recent activity */}
      <Card variant="paper" padding="none">
        <div className="px-6 py-5 border-b border-primary-100/70 space-y-3">
          <CardHeader
            title={t('dashboard.recentActivity')}
            description={t('dashboard.recentActivityDescription')}
          />
          {activity && activity.length > 0 && (
            <div
              role="group"
              aria-label={t('dashboard.filterActivity')}
              className="flex flex-wrap gap-2"
            >
              {(['all', 'tasks', 'plants', 'people'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setActivityFilter(f)}
                  aria-pressed={activityFilter === f}
                  className={clsx(
                    'min-h-touch rounded-full border px-3 py-1 text-xs font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500',
                    activityFilter === f
                      ? 'bg-primary-700 text-white border-primary-700'
                      : 'bg-paper text-gray-700 border-primary-200/70 hover:bg-primary-50'
                  )}
                >
                  {t(`dashboard.activityFilters.${f}`)}
                </button>
              ))}
            </div>
          )}
        </div>
        {activityLoading ? (
          <div className="px-6 py-2">
            <ListSkeleton rows={4} />
          </div>
        ) : activityError ? (
          // A failed feed read is not an empty feed. Rendering "No activity
          // yet" here told a household whose fetch 500'd that nothing had
          // happened — the sibling tasks and plants cards already separate
          // these states; the activity card was the one that didn't.
          <div className="p-6">
            <Alert variant="error">{getErrorMessage(activityError)}</Alert>
          </div>
        ) : !activity || activity.length === 0 ? (
          <div className="p-8 text-center">
            <EmptyActivity className="mx-auto h-32 w-auto" />
            <p className="mt-3 text-sm text-gray-500">{t('dashboard.activityEmpty')}</p>
          </div>
        ) : filteredActivity.length === 0 ? (
          <div className="p-6">
            <p className="text-sm text-gray-500">
              {t(`dashboard.activityEmptyFiltered.${activityFilter}`)}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-primary-100/60">
            {filteredActivity.map((event) => (
              <ActivityRow key={event.id} event={event} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

interface MetricProps {
  label: string;
  value: number | null;
  emphasis?: 'alert';
}

function Metric({ label, value, emphasis }: MetricProps) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-xs uppercase tracking-[0.14em] text-gray-600">{label}</dt>
      <dd
        className={clsx(
          'font-serif text-xl text-ink leading-none',
          emphasis === 'alert' && 'text-accent-700'
        )}
      >
        {value === null ? '—' : value}
      </dd>
    </div>
  );
}

interface ActivityRowProps {
  event: ActivityEvent;
}

function ActivityRow({ event }: ActivityRowProps) {
  const { t } = useTranslation();
  const { actorName, occurredAt } = event;
  let icon = <CheckIcon className="h-4 w-4 text-primary-700" aria-hidden="true" />;
  let iconTone = 'bg-primary-100 ring-primary-200/60';
  let body: React.ReactNode;
  // The actor and what they acted on are set in medium weight inside a
  // sentence whose word order belongs to the catalog.
  const bold = { b: <span className="font-medium" /> };

  switch (event.type) {
    case 'task.completed':
      body = (
        <Trans
          i18nKey="activity.taskCompleted"
          values={{
            actor: actorName,
            task: event.payload.taskType
              ? completedTaskName(t, event.payload.taskType)
              : t('activity.aTask'),
          }}
          components={bold}
        />
      );
      break;
    case 'task.snoozed': {
      // "snoozed water for Monstera (rain expected)" — the climate skip
      // reasons read as why the cycle was skipped.
      const p = event.payload;
      const reasonLabel =
        p.reason === 'rain'
          ? t('activity.reasonRain')
          : p.reason === 'frost'
            ? t('activity.reasonFrost')
            : p.reason === 'heat'
              ? t('activity.reasonHeat')
              : null;
      body = (
        <>
          <Trans
            i18nKey="activity.taskSnoozed"
            values={{
              actor: actorName,
              task: p.taskType ? completedTaskName(t, p.taskType) : t('activity.aTask'),
            }}
            components={bold}
          />
          {p.plantName && <> {t('activity.forPlant', { plant: p.plantName })}</>}
          {reasonLabel && <> ({reasonLabel})</>}
        </>
      );
      break;
    }
    case 'task.claimed':
    case 'task.unclaimed': {
      const p = event.payload;
      body = (
        <>
          <Trans
            i18nKey={
              event.type === 'task.claimed' ? 'activity.taskClaimed' : 'activity.taskReleased'
            }
            values={{
              actor: actorName,
              task: p.taskType ? completedTaskName(t, p.taskType) : t('activity.aTask'),
            }}
            components={bold}
          />
          {p.plantName && <> {t('activity.forPlant', { plant: p.plantName })}</>}
        </>
      );
      break;
    }
    case 'plant.created':
      body = (
        <Trans
          i18nKey="activity.plantAdded"
          values={{ actor: actorName, plant: event.payload.plantName ?? t('activity.aPlant') }}
          components={bold}
        />
      );
      break;
    case 'plants.imported': {
      const p = event.payload;
      const count =
        typeof p.count === 'number' && Number.isInteger(p.count) && p.count > 0 ? p.count : null;
      body =
        count === null
          ? t('activity.importedUnknown', { actor: actorName })
          : t('activity.imported', { actor: actorName, count });
      break;
    }
    case 'plant.propagated': {
      const p = event.payload;
      body = t('activity.propagated', {
        actor: actorName,
        plant: p.plantName ?? t('activity.aPlant'),
        parent: p.parentPlantName ?? t('activity.anotherPlant'),
      });
      break;
    }
    case 'plant.shared_accepted': {
      const p = event.payload;
      body = t('activity.sharedAccepted', {
        actor: actorName,
        plant: p.plantName ?? t('activity.aPlant'),
        household: p.fromHouseholdName ?? t('activity.anotherHousehold'),
      });
      break;
    }
    case 'plant.health_checked': {
      const p = event.payload;
      const overall =
        p.overall === 'healthy' || p.overall === 'monitor' || p.overall === 'concern'
          ? p.overall
          : null;
      const plant = p.plantName ?? t('activity.aPlant');
      if (p.demo) {
        icon = <InformationCircleIcon className="h-4 w-4 text-amber-700" aria-hidden="true" />;
        iconTone = 'bg-amber-50 ring-amber-200';
        body = t('activity.healthDemo', { actor: actorName, plant });
      } else if (p.demo === false && overall) {
        if (overall === 'monitor') {
          icon = <InformationCircleIcon className="h-4 w-4 text-amber-700" aria-hidden="true" />;
          iconTone = 'bg-amber-50 ring-amber-200';
        } else if (overall === 'concern') {
          icon = <ExclamationTriangleIcon className="h-4 w-4 text-red-700" aria-hidden="true" />;
          iconTone = 'bg-red-50 ring-red-200';
        }
        body = t('activity.healthChecked', {
          actor: actorName,
          plant,
          overall: t(`plants.leafHealth.overall.${overall}`),
        });
      } else if (p.demo === false) {
        // A real check whose verdict this build can't render. The check
        // itself is still an established fact, so the row may state it.
        icon = <InformationCircleIcon className="h-4 w-4 text-gray-600" aria-hidden="true" />;
        iconTone = 'bg-gray-100 ring-gray-200';
        body = t('activity.healthCheckedUnknown', { actor: actorName, plant });
      } else {
        // No `demo` flag at all: rows written before the flag was recorded
        // (#306) cannot be told apart from demo results. "Ran a leaf-health
        // check" would assert an analysis that may never have happened, so
        // the row states the request and admits the provenance is unknown.
        icon = <QuestionMarkCircleIcon className="h-4 w-4 text-gray-600" aria-hidden="true" />;
        iconTone = 'bg-gray-100 ring-gray-200';
        body = t('activity.healthCheckedUnlabelled', { actor: actorName, plant });
      }
      break;
    }
    case 'task.schedule_matched': {
      const p = event.payload;
      body = t('activity.scheduleMatched', {
        actor: actorName,
        task: p.taskType ?? t('activity.aTask'),
        plant: p.plantName ?? t('activity.aPlant'),
        from: p.previousFrequency,
        to: p.newFrequency,
      });
      break;
    }
    case 'plant.trashed':
      // Household trash (#670): the plant is restorable for 30 days, so the
      // feed says "moved to the trash", never "deleted".
      body = t('activity.plantTrashed', {
        actor: actorName,
        plant: event.payload.plantName ?? t('activity.aPlant'),
      });
      break;
    case 'plant.archived':
    case 'plant.restored':
    case 'plant.died':
    case 'plant.gave_away': {
      const p = event.payload;
      if (event.type === 'plant.restored' && event.payload.fromTrash) {
        body = t('activity.plantRestoredFromTrash', {
          actor: actorName,
          plant: p.plantName ?? t('activity.aPlant'),
        });
        break;
      }
      const sentence = {
        'plant.archived': 'activity.plantArchived',
        'plant.restored': 'activity.plantRestored',
        'plant.died': 'activity.plantDied',
        'plant.gave_away': 'activity.plantGaveAway',
      }[event.type];
      body = (
        <Trans
          i18nKey={sentence}
          values={{ actor: actorName, plant: p.plantName ?? t('activity.aPlant') }}
          components={bold}
        />
      );
      break;
    }
    case 'photo.uploaded':
      body = (
        <Trans i18nKey="activity.photoUploaded" values={{ actor: actorName }} components={bold} />
      );
      break;
    case 'member.joined':
      body = (
        <Trans i18nKey="activity.memberJoined" values={{ actor: actorName }} components={bold} />
      );
      break;
    case 'member.left': {
      // Written already anonymised (#686): the actor is "Former member" by
      // design, so the row leads with what changed for the household — how
      // many tasks went back up for grabs — rather than with a name. Rows
      // from before the count existed say only that someone left.
      const released = event.payload.releasedTasks;
      body =
        typeof released === 'number' && released > 0
          ? t('activity.memberLeftReleased', { count: released })
          : t('activity.memberLeft');
      break;
    }
    case 'sitter_link.created':
    case 'sitter_link.revoked': {
      // Any member can open a sitter link now, so the feed names who did and
      // until when — the household's view of who holds a door open.
      const p = event.payload;
      const label = p.label ?? t('household.sitterLinks.untitled');
      body =
        event.type === 'sitter_link.created'
          ? t('activity.sitterLinkCreated', {
              actor: actorName,
              label,
              end: new Date(p.expiresAt).toLocaleDateString(),
            })
          : t('activity.sitterLinkRevoked', { actor: actorName, label });
      break;
    }
    case 'upgrade.requested': {
      const p = event.payload;
      // Feature ids resolve through the LockedFeature catalog; an id this
      // build does not know (older/newer row) falls back to the plain form
      // rather than printing a raw key.
      const featureKey = `locked.features.${p.feature}`;
      body = i18n.exists(featureKey)
        ? t('activity.upgradeRequested', { actor: actorName, feature: t(featureKey) })
        : t('activity.upgradeRequestedUnknown', { actor: actorName });
      break;
    }
    case 'plant.deleted':
      body = (
        <Trans i18nKey="activity.plantDeleted" values={{ actor: actorName }} components={bold} />
      );
      break;
    case 'task.help_requested': {
      // A PERSON asked (ADR 0024) — unlike task.escalated this row has an
      // actor, and their note is the reason the ask beats a silent unclaim.
      const p = event.payload;
      icon = <MegaphoneIcon className="h-4 w-4 text-amber-700" aria-hidden="true" />;
      iconTone = 'bg-amber-50 ring-amber-200';
      const task = p.taskType ?? t('activity.aTask');
      const plant = p.plantName ?? t('activity.aPlant');
      const note = typeof p.note === 'string' && p.note.trim() ? p.note.trim() : null;
      body = (
        <>
          {t('activity.helpRequested', { actor: actorName, task, plant })}
          {note && <span className="italic"> {t('activity.helpRequestedNote', { note })}</span>}
        </>
      );
      break;
    }
    case 'task.escalated': {
      // System-authored: the row must not lead with an actor name (it is
      // empty). The copy names the lapse, not a person — nobody is blamed.
      const p = event.payload;
      icon = <HandRaisedIcon className="h-4 w-4 text-amber-700" aria-hidden="true" />;
      iconTone = 'bg-amber-50 ring-amber-200';
      const days =
        typeof p.daysOverdue === 'number' && Number.isInteger(p.daysOverdue) && p.daysOverdue > 0
          ? p.daysOverdue
          : null;
      const task = p.taskType ?? t('activity.aTask');
      const plant = p.plantName ?? t('activity.aPlant');
      body =
        days === null
          ? t('activity.escalatedUnknownDays', { task, plant })
          : t('activity.escalated', { task, plant, count: days });
      break;
    }
    case 'caretaker.note':
      // `actorName` is the caretaker's own name — attribution is the whole
      // reason caretaker seats are named rather than anonymous like a sitter
      // link, so the feed says who wrote it.
      body = t('activity.caretakerNote', { actor: actorName, note: event.payload.text });
      break;
    default: {
      const _exhaustive: never = event;
      void _exhaustive;
      body = t('activity.generic', { actor: actorName });
      break;
    }
  }

  return (
    <li className="flex items-center gap-4 px-6 py-3 text-sm">
      <span
        className={`inline-flex h-8 w-8 items-center justify-center rounded-full ring-1 ${iconTone}`}
      >
        {icon}
      </span>
      <div className="flex-1">
        <p className="text-ink">{body}</p>
        <p className="text-xs text-gray-600">{new Date(occurredAt).toLocaleString()}</p>
      </div>
    </li>
  );
}

interface TaskItemProps {
  task: TaskWithCoverage;
  /** `null` while the plants read is still in flight: say nothing. */
  locationLabel: string | null;
  /** Done, or Undo while the task is inside its Undo window. */
  onComplete: (task: TaskWithCoverage) => void;
  isPending: boolean;
  skipReason: Extract<SnoozeReason, 'rain' | 'frost'> | null;
  onSkip: (task: TaskWithCoverage, reason: SnoozeReason) => void;
  skipPending: boolean;
  onClaim: (taskId: string) => void;
  onUnclaim: (taskId: string) => void;
  claimPending: boolean;
}

function TaskItem({
  task,
  locationLabel,
  onComplete,
  isPending,
  skipReason,
  onSkip,
  skipPending,
  onClaim,
  onUnclaim,
  claimPending,
}: TaskItemProps) {
  const { t } = useTranslation();
  const overdue = isOverdue(task.nextDue);
  const style = taskTypeStyles[task.type] ?? taskTypeStyles.custom;
  const { Icon } = style;

  return (
    <li className="flex flex-col gap-4 px-4 py-4 transition-colors hover:bg-parchment/60 sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <div className="flex items-center gap-4 min-w-0">
        <span
          className={clsx(
            'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ring-1',
            style.chip
          )}
          aria-hidden="true"
        >
          <Icon className={clsx('h-6 w-6', style.iconColor)} />
        </span>
        <div className="min-w-0">
          <Link
            to={`/plants/${task.plantId}`}
            className="text-sm font-medium text-ink hover:text-primary-700 truncate block"
          >
            {task.plantName}
          </Link>
          <p className="text-xs text-gray-600">
            <span className="font-medium">
              {task.customType ||
                t(`tasks.types.${task.type}`, taskTypeLabels[task.type] ?? task.type)}
            </span>
            {' • '}
            <span className={clsx(overdue && 'text-accent-700 font-medium')}>
              {formatDueDate(task.nextDue)}
            </span>
            {task.assignedToName && ` • ${task.assignedToName}`}
          </p>
          {locationLabel !== null && <TaskLocation label={locationLabel} />}
          {(!task.assignedTo || task.coveringFor || skipReason) && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {!task.assignedTo &&
                (isHelpRequestOpen(task) ? (
                  // A housemate asked (ADR 0024): say who, and show the note.
                  <AskedForHelpBadge
                    name={task.helpAskedByName ?? null}
                    note={task.helpAskedNote}
                  />
                ) : (
                  <UpForGrabsBadge escalated={task.escalatedForDue === task.nextDue} />
                ))}
              {task.coveringFor && <CoveringBadge name={task.coveringFor} />}
              {skipReason && (
                <ClimateSkipChip
                  reason={skipReason}
                  onSkip={() => onSkip(task, skipReason)}
                  isPending={skipPending}
                />
              )}
            </div>
          )}
        </div>
      </div>
      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:justify-end [&>button]:w-full sm:[&>button]:w-auto large-text:grid-cols-1">
        <ClaimControls
          task={task}
          onClaim={onClaim}
          onUnclaim={onUnclaim}
          isPending={claimPending}
        />
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onComplete(task)}
          aria-label={
            isPending
              ? t('plants.list.undoAria', {
                  task:
                    task.customType ||
                    t(`tasks.types.${task.type}`, taskTypeLabels[task.type] ?? task.type),
                  plant: task.plantName,
                })
              : undefined
          }
          leftIcon={
            isPending ? (
              <ArrowUturnLeftIcon className="h-4 w-4" aria-hidden="true" />
            ) : (
              <CheckIcon className="h-4 w-4" aria-hidden="true" />
            )
          }
        >
          {isPending ? t('plants.list.undo') : t('tasks.complete')}
        </Button>
      </div>
    </li>
  );
}
