import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useActiveHousehold } from '@/hooks/useActiveHousehold';
import { householdService } from '@/services/householdService';
import { taskService } from '@/services/taskService';
import { plantService } from '@/services/plantService';
import { Alert } from '@/components/Alert';
import { Card, CardHeader } from '@/components/Card';
import { PageHeader } from '@/components/PageHeader';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { calendarDaysBetween, isOverdue } from '@/utils/date';
import { taskTypeLabels } from '@/utils/taskTypeConfig';
import { DoubleCareCard } from './DoubleCareCard';
import clsx from 'clsx';
import { CoverageCard } from './CoverageCard';
import { isNativeApp } from '@/lib/platform';
import { PAID_PLANS_PAUSED_ON_WEB } from '@/config/commercialStatus';
import { CHANGE_PLAN_ROUTE } from '@/features/billing/changePlanLink';

/**
 * Care analytics — KPI tiles + four views over the same data feed:
 *   - 30-day completion trend (bars + 7-day moving average)
 *   - By task type (water vs fertilize vs prune vs …)
 *   - Plants at risk (overdue tasks, ranked)
 *   - Coverage (which plants rest on one person — a fragility view, not a
 *     leaderboard; see CoverageCard.tsx)
 *   - Per-member contribution this year
 *
 * No new endpoints beyond /analytics/daily, /analytics/coverage,
 * /year-in-review, /tasks, and /plants — everything else is computed
 * client-side from data the dashboard already needs anyway.
 */

// Bar hues mirror taskTypeConfig chips so charts match task chips app-wide.
const TASK_TYPE_COLORS: Record<string, string> = {
  water: 'bg-sky-500',
  fertilize: 'bg-primary-500',
  prune: 'bg-accent-500',
  repot: 'bg-amber-500',
  custom: 'bg-stone-400',
};

function daysOverdue(nextDue: string, now = new Date()): number {
  // Calendar days between the due date and today, DST-safe (raw local-midnight
  // subtraction loses a day across a spring-forward boundary). Callers only
  // pass overdue tasks, so this is >= 1; clamp defensively anyway.
  return Math.max(0, calendarDaysBetween(new Date(nextDue), now));
}
export function AnalyticsPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('nav.analytics'));
  const { householdId, householdQuery } = useActiveHousehold();

  const { data: daily, isLoading: dailyLoading } = useQuery(
    householdQuery(
      (hh) => ['household', hh, 'analytics', 'daily', 30],
      (hh) => householdService.getDailyAnalytics(hh, 30)
    )
  );

  const yearNow = new Date().getFullYear();
  const { data: review } = useQuery(
    householdQuery(
      (hh) => ['household', hh, 'year-in-review', yearNow],
      (hh) => householdService.getYearInReview(hh, yearNow)
    )
  );

  const { data: plants, isLoading: plantsLoading } = useQuery(
    householdQuery(
      (hh) => ['plants', hh],
      () => plantService.getPlants()
    )
  );

  const { data: tasks, isLoading: tasksLoading } = useQuery(
    householdQuery(
      (hh) => ['tasks', hh, 'all'],
      () => taskService.getTasks()
    )
  );

  if (!householdId) return null;

  // The plan's analytics window (ADR 0014). A number means the free tier's
  // trailing window applied and the cards below describe THAT, not the year;
  // `null` is a paid tier with no ceiling; `undefined` is an older backend
  // that did not say — treated as no window rather than invented.
  const windowDays =
    typeof review?.historyLimitDays === 'number'
      ? review.historyLimitDays
      : typeof daily?.historyLimitDays === 'number'
        ? daily.historyLimitDays
        : null;

  // KPI tiles use already-fetched data — no extra round-trip.
  const overdueTasks = (tasks ?? []).filter((t) => isOverdue(t.nextDue));

  // `undefined` data covers loading AND a failed fetch. Coalescing it with
  // `?? []` and publishing `.length` rendered a failed read as the number 0 —
  // "Plants 0", "Overdue now 0" — and, worse, `overdueTasks.length > 0` being
  // false also dropped the amber warning tone, so the failure arrived looking
  // like a calm, confident all-clear. Same three-state rule the dashboard
  // status line already follows (DashboardPage.tsx): no data means no number.
  const plantCount = plants === undefined ? null : plants.length;
  const taskCount = tasks === undefined ? null : tasks.length;
  const overdueCount = tasks === undefined ? null : overdueTasks.length;
  const last7DaysCount =
    daily === undefined ? null : daily.series.slice(-7).reduce((sum, d) => sum + d.count, 0);

  // At-risk = plants whose tasks are overdue. Rank by max-days-overdue across
  // their tasks so the most-neglected plant surfaces first.
  //
  // The card has THREE states, and `(plants ?? [])` / `(tasks ?? [])` used to
  // collapse all of them into one absent card: an empty `atRisk` was rendered
  // as nothing at all, whether every plant was genuinely on schedule, a read
  // had 500'd, or the reads were still in flight. A missing warning reads as
  // reassurance — the same calm all-clear the KPI comment above warns about,
  // reached here from a failed fetch. Both reads are required: without tasks
  // we cannot say what is overdue, and without plants we cannot name it.
  const riskInputsLoading = plantsLoading || tasksLoading;
  const riskInputsUnavailable = !riskInputsLoading && (plants === undefined || tasks === undefined);
  const atRisk = (plants ?? [])
    .map((plant) => {
      const plantTasks = (tasks ?? []).filter((t) => t.plantId === plant.id);
      const overdue = plantTasks.filter((t) => isOverdue(t.nextDue));
      const worst = overdue.reduce((m, t) => Math.max(m, daysOverdue(t.nextDue)), 0);
      return { plant, overdueCount: overdue.length, worst };
    })
    .filter((row) => row.overdueCount > 0)
    .sort((a, b) => b.worst - a.worst)
    .slice(0, 5);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t('analytics.page.eyebrow')}
        title={t('nav.analytics')}
        description={t('analytics.page.description')}
      />

      {/* KPI tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiTile label={t('nav.plants')} value={plantCount} />
        <KpiTile label={t('analytics.page.activeTasks')} value={taskCount} />
        <KpiTile label={t('analytics.page.doneLast7Days')} value={last7DaysCount} />
        <KpiTile
          label={t('analytics.page.overdueNow')}
          value={overdueCount}
          // An unknown overdue count is not a calm one: only a real, positive
          // reading earns the reassuring-or-alarming tone either way.
          tone={overdueCount !== null && overdueCount > 0 ? 'warning' : undefined}
        />
      </div>

      {/* Double-care this month (household toolkit) */}
      <DoubleCareCard loading={dailyLoading} daily={daily} />
      {/* Why the window is what it is. The data behind it is never deleted —
          only the rendered range is the plan's — and the note says so, and
          where to go. */}
      {windowDays !== null && (
        <Alert variant="info">
          <p>
            {t('analytics.historyWindow.note', { days: windowDays })}
            {/* No "See plans" link in the apps (Guideline 3.1.1) or while the
                website sells no plans: the note still says what the window is
                and that nothing is deleted. */}
            {!isNativeApp() && !PAID_PLANS_PAUSED_ON_WEB && (
              <>
                {' '}
                <Link to={CHANGE_PLAN_ROUTE} className="font-medium underline">
                  {t('analytics.historyWindow.upgrade')}
                </Link>
              </>
            )}
          </p>
        </Alert>
      )}

      {/* 30-day trend */}
      <Card padding="none">
        <div className="px-6 py-4 border-b border-primary-100/70">
          <CardHeader
            title={t('analytics.page.last30Days')}
            description={t('analytics.page.last30DaysDescription')}
          />
        </div>
        <div className="p-6">
          {dailyLoading ? (
            <div className="flex justify-center py-6">
              <LoadingSpinner />
            </div>
          ) : daily === undefined ? (
            // Settled with no data = the read failed. `series ?? []` used to
            // draw a flat, empty chart labelled "total 0 tasks" — a fabricated
            // month of doing nothing. Say we don't know instead.
            <p className="py-6 text-center text-sm text-gray-600">
              {t('analytics.page.dailyFailed')}
            </p>
          ) : (
            <DailyTrend series={daily.series} />
          )}
        </div>
      </Card>

      {/* By task type */}
      {review && review.byTaskType.length > 0 && (
        <Card padding="none">
          <div className="px-6 py-4 border-b border-primary-100/70">
            <CardHeader
              title={
                windowDays !== null
                  ? t('analytics.historyWindow.byTaskTypeWindow', { days: windowDays })
                  : t('analytics.historyWindow.byTaskTypeYear', { year: yearNow })
              }
              description={t('analytics.page.careMixDescription')}
            />
          </div>
          <ul className="divide-y divide-primary-100/60">
            {(() => {
              const total = review.byTaskType.reduce((s, b) => s + b.count, 0) || 1;
              return [...review.byTaskType]
                .sort((a, b) => b.count - a.count)
                .map((b) => {
                  const pct = (b.count / total) * 100;
                  return (
                    <li key={b.type} className="flex items-center gap-3 px-6 py-3 text-sm">
                      <span className="w-32 capitalize text-gray-900">
                        {t(`tasks.types.${b.type}`, taskTypeLabels[b.type] ?? b.type)}
                      </span>
                      <span
                        className={clsx(
                          'h-3 rounded-full',
                          TASK_TYPE_COLORS[b.type] ?? 'bg-stone-400'
                        )}
                        style={{ width: `${pct}%`, minWidth: '4px' }}
                        aria-hidden="true"
                      />
                      <span className="ml-auto text-gray-600 tabular-nums">
                        {b.count} ({Math.round(pct)}%)
                      </span>
                    </li>
                  );
                });
            })()}
          </ul>
        </Card>
      )}

      {/* Plants at risk. Rendered as soon as the reads settle — including when
          they settle badly — so "we don't know" can never be mistaken for
          "nothing is wrong". Still in flight stays silent: an in-flight read
          is not an answer either way. */}
      {!riskInputsLoading && (
        <Card padding="none">
          <div className="px-6 py-4 border-b border-primary-100/70">
            <CardHeader
              title={t('analytics.page.atRiskTitle')}
              description={t('analytics.page.atRiskDescription')}
            />
          </div>
          {riskInputsUnavailable ? (
            <p role="status" className="px-6 py-4 text-sm text-gray-600">
              {t('analytics.atRisk.unknown')}
            </p>
          ) : atRisk.length === 0 ? (
            <p className="px-6 py-4 text-sm text-gray-600">{t('analytics.atRisk.allClear')}</p>
          ) : (
            <ul className="divide-y divide-primary-100/60">
              {atRisk.map(({ plant, overdueCount, worst }) => (
                <li key={plant.id} className="px-6 py-3 text-sm">
                  <Link
                    to={`/plants/${plant.id}`}
                    className="flex items-center gap-3 hover:bg-parchment/60 -mx-6 px-6 py-1 -my-1"
                  >
                    <span className="flex-1 truncate font-medium text-gray-900">{plant.name}</span>
                    <span className="text-amber-700 tabular-nums">
                      {t('analytics.page.overdueCount', { count: overdueCount })}
                    </span>
                    <span className="text-gray-500 tabular-nums">
                      {t('analytics.page.worstDays', { days: worst })}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {/* Coverage — the bus-factor view. Owns its own three settled states
          (unavailable / locked / needs a second member) so a failed read can
          never look like "every plant is covered". */}
      <CoverageCard />

      {/* Per-member */}
      {review && review.byMember.length > 0 && (
        <Card padding="none">
          <div className="px-6 py-4 border-b border-primary-100/70">
            <CardHeader
              title={
                windowDays !== null
                  ? t('analytics.historyWindow.topContributorsWindow', { days: windowDays })
                  : t('analytics.historyWindow.topContributorsYear', { year: yearNow })
              }
              description={t('analytics.page.byMemberDescription')}
            />
          </div>
          <ul className="divide-y divide-primary-100/60">
            {review.byMember.map((m) => {
              const max = review.byMember[0].count || 1;
              const pct = (m.count / max) * 100;
              return (
                <li key={m.userId} className="flex items-center gap-3 px-6 py-3 text-sm">
                  <span className="w-32 truncate text-gray-900">
                    {m.name ?? t('analytics.unknownMember')}
                  </span>
                  <span
                    className="h-3 rounded-full bg-primary-600"
                    style={{ width: `${pct}%`, minWidth: '4px' }}
                    aria-hidden="true"
                  />
                  <span className="ml-auto text-gray-600 tabular-nums">{m.count}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Per-plant */}
      {plants && tasks && (
        <Card padding="none">
          <div className="px-6 py-4 border-b border-primary-100/70">
            <CardHeader
              title={t('analytics.page.perPlantTitle')}
              description={t('analytics.page.perPlantDescription')}
            />
          </div>
          <ul className="divide-y divide-primary-100/60">
            {plants
              .map((plant) => ({
                plant,
                // A missing year-in-review read is unknown, not zero: `?? 0`
                // here labelled every plant in the household "0 completed"
                // whenever that one request failed. Absence from a LOADED
                // list is a real zero only because `topPlants` is complete
                // (it used to be a top-10, which made this `?? 0` wrong for
                // any active plant outside the cap).
                count:
                  review === undefined
                    ? null
                    : (review.topPlants.find((p) => p.plantId === plant.id)?.count ?? 0),
                taskCount: tasks.filter((t) => t.plantId === plant.id).length,
              }))
              .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
              .slice(0, 10)
              .map(({ plant, count, taskCount }) => (
                <li key={plant.id} className="flex items-center gap-3 px-6 py-3 text-sm">
                  <span className="w-40 truncate text-gray-900">{plant.name}</span>
                  <span className="text-gray-600">
                    {t('analytics.page.taskCount', { count: taskCount })}
                  </span>
                  <span className="ml-auto text-gray-600 tabular-nums">
                    {count === null
                      ? t('analytics.page.completedUnknown')
                      : t('analytics.page.completedCount', { count })}
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

interface DailyTrendProps {
  series: Array<{ date: string; count: number }>;
}

/**
 * Compute a centered-window moving average so the line tracks under each
 * bar without lagging at the edges. We expand the window asymmetrically
 * near boundaries — a hard 7-day backward window would leave the first
 * 6 days flat at zero, which misrepresents a freshly-onboarded household.
 */
function movingAverage(values: number[], window = 7): number[] {
  const half = Math.floor(window / 2);
  return values.map((_, i) => {
    const start = Math.max(0, i - half);
    const end = Math.min(values.length, i + half + 1);
    const slice = values.slice(start, end);
    const sum = slice.reduce((s, v) => s + v, 0);
    return slice.length ? sum / slice.length : 0;
  });
}

function DailyTrend({ series }: DailyTrendProps) {
  const { t } = useTranslation();
  const max = Math.max(1, ...series.map((d) => d.count));
  const counts = series.map((d) => d.count);
  const avg = movingAverage(counts);
  const total = counts.reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-2">
      <div
        className="relative flex items-end gap-1 h-24"
        role="img"
        aria-label={t('analytics.page.trendAria', { total })}
      >
        {series.map((d) => {
          const heightPct = (d.count / max) * 100;
          return (
            <div
              key={d.date}
              className="flex-1 group relative"
              title={t('analytics.page.dayTitle', { date: d.date, count: d.count })}
            >
              <div
                className={clsx(
                  'rounded-t transition-colors',
                  d.count > 0 ? 'bg-primary-600' : 'bg-gray-200'
                )}
                style={{ height: `${heightPct}%`, minHeight: '4px' }}
              />
            </div>
          );
        })}
        {/* SVG overlay for the moving-average polyline. Pointer-events-none
            so tooltips on the bars still work. */}
        <svg
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          viewBox={`0 0 ${series.length || 1} 100`}
          preserveAspectRatio="none"
        >
          <polyline
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
            className="text-primary-900/60"
            points={avg.map((v, i) => `${i + 0.5},${100 - (v / max) * 100}`).join(' ')}
          />
        </svg>
      </div>
      <p className="text-xs text-gray-600">{t('analytics.page.trendLegend')}</p>
      {/* The count for each day was in a hover tooltip only, so a screen
          reader heard the month's total and nothing per day (WCAG 1.1.1).
          The same per-day line, for assistive technology; the bars above
          are unchanged. */}
      <ul className="sr-only">
        {series.map((d) => (
          <li key={d.date}>{t('analytics.page.dayTitle', { date: d.date, count: d.count })}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * `value === null` means "we don't know" — the read hasn't settled or it
 * failed. It renders an em dash, never a zero, and carries an accessible
 * label so a screen reader hears "unknown" rather than a bare dash.
 */
function KpiTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | null;
  tone?: 'warning';
}) {
  return (
    <div
      className={clsx(
        'rounded-lg border p-4 shadow-journal',
        tone === 'warning' ? 'border-amber-300 bg-amber-50' : 'border-primary-100/70 bg-paper'
      )}
    >
      <p className="text-xs uppercase tracking-[0.14em] text-gray-600">{label}</p>
      <p
        className={clsx(
          'mt-1 font-serif text-2xl tabular-nums',
          tone === 'warning' ? 'text-amber-900' : 'text-ink'
        )}
        {...(value === null ? { 'aria-label': `${label}: unknown` } : {})}
      >
        {value === null ? '—' : value}
      </p>
    </div>
  );
}
