import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { CheckIcon, ChevronLeftIcon } from '@heroicons/react/24/outline';
import { hasNativeFrame } from '@/lib/platform';
import { playHaptic } from '@/services/nativeHaptics';
import {
  NATIVE_TITLE_CLASS,
  NativeBar,
  NativeBarButton,
  NativeList,
  NativeListRow,
} from '@/components/NativeList';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { plantService } from '@/services/plantService';
import { suggestTaskTemplate, taskService } from '@/services/taskService';
import { track } from '@/services/analytics';
import { trackGoogleConversion } from '@/services/googleAnalytics';
import { getErrorMessage } from '@/services/api';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { Alert } from '@/components/Alert';
import { EmptyPlants } from '@/components/illustrations/EmptyPlants';
import { toast } from '@/store/toastStore';
import type { FirstRunVariant } from './firstRunModel';
import { CommonPlantPicker } from './CommonPlantPicker';
import { findCareGuideEntry } from '@/features/care/careGuideContent';
import {
  clearPendingGuidePlant,
  getPendingGuidePlant,
  getPendingGuideSlug,
  guideNameKey,
} from './guidePlantHandoff';

const makeFirstPlantSchema = (t: TFunction) =>
  z.object({
    name: z
      .string()
      .trim()
      .min(1, t('firstRun.plant.nameRequired'))
      .max(100, t('firstRun.plant.nameTooLong')),
    species: z.string().trim().max(100, t('firstRun.plant.speciesTooLong')).optional(),
  });

type FirstPlantFormData = z.infer<ReturnType<typeof makeFirstPlantSchema>>;

/**
 * The starting points offered when the species matches no curated bundle.
 *
 * These are NOT claims about a species — we don't know the species, that is
 * the whole situation. They are three watering rhythms the user picks between
 * and can change from the plant's page, which is why the copy says "a
 * starting point" and why the chosen value is visible in the form before it
 * is ever submitted. Without this, a first run whose species we don't
 * recognise (or that has no species at all) finished with a plant and zero
 * tasks: no reminder would ever fire and the dashboard had nothing to show.
 */
const WATER_STARTING_POINTS = [
  { days: 4, key: 'firstRun.plant.scheduleStartThirsty' },
  { days: 7, key: 'firstRun.plant.scheduleStartAverage' },
  { days: 21, key: 'firstRun.plant.scheduleStartDrought' },
] as const;

/** The middle option. A default the user is shown, not a fact we assert. */
const DEFAULT_WATER_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface FirstPlantStepProps {
  headingId: string;
  headingRef: Ref<HTMLHeadingElement>;
  householdId: string;
  /**
   * Whose first run this is. The form, the endpoint and the schedule
   * behaviour are identical; only the framing changes. Telling someone who
   * just joined a household of twelve plants to "add your first plant" is
   * false, and it was the reason joiners were skipped past this step
   * entirely rather than spoken to differently.
   */
  variant: FirstRunVariant;
  /** Called once the plant genuinely exists server-side. */
  onAdded: () => void;
  onSkip: () => void;
  /** Hand off to the full Add Plant page (photos, spaces, identification). */
  onWantsFullForm: () => void;
  /** "Step 1 of 2", shown in the apps' bar; the website shows it itself. */
  progress?: string;
}

/** `/welcome?add=other`: the apps' typed form, a screen of its own. */
const OTHER_SEARCH = '?add=other';

/**
 * Step one: get one real plant into the household.
 *
 * This is the activation moment, so it happens HERE rather than by punting
 * the user at `/plants/new` and hoping they come back — the form is the
 * smallest honest subset of AddPlantPage (name, optional species) and posts
 * to the same endpoint. Anyone who wants photos, spaces or photo-ID gets a
 * one-click handoff to the real page instead of a second-rate copy of it.
 *
 * For a `joiner` the same step is the moment they put something of their own
 * into a shared household, which is the point at which they stop being a
 * spectator of someone else's plants.
 *
 * The fastest path comes first (2026-10-23): a grid of common houseplants,
 * where one tap saves the plant with a watering reminder (CommonPlantPicker).
 * The name form below it is the "something else" path and is unchanged, and
 * the full Add Plant page is still one link away. Skip is still a real skip.
 */
export function FirstPlantStep({
  headingId,
  headingRef,
  householdId,
  variant,
  onAdded,
  onSkip,
  onWantsFullForm,
  progress,
}: FirstPlantStepProps) {
  const native = hasNativeFrame();
  const navigate = useNavigate();
  const location = useLocation();
  const typing = location.search === OTHER_SEARCH;
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  // A tap in the picker and a submit of the form must not both create a
  // plant, so each disables the other while it is saving.
  const [pickerPending, setPickerPending] = useState(false);
  const [applySchedule, setApplySchedule] = useState(true);
  // Only consulted when no curated bundle matched. `null` is the user
  // explicitly declining a reminder, which stays a real option.
  const [waterEveryDays, setWaterEveryDays] = useState<number | null>(DEFAULT_WATER_DAYS);
  const schema = useMemo(() => makeFirstPlantSchema(t), [t]);
  // The plant from the care guide this visitor signed up from, if any. Read
  // once; it is cleared as soon as the step is left by any route, so it is
  // offered in this first run and nowhere else.
  const [guidePlant] = useState(getPendingGuidePlant);
  // Any other care guide's plant (IA decision D3, 2026-11-21): its name goes
  // into the "Something else?" form below, and its watering rhythm is the
  // visitor's own pick in the existing "Start with a watering reminder" step,
  // because the guide gives a soil rule and no cited day count. No species is
  // filled in, so no curated bundle is matched for them either.
  // The name is the guide's English common name, or, outside English, the
  // translated name the catalog already holds for that plant, if any.
  const [namedGuide] = useState(() => {
    if (getPendingGuidePlant()) return undefined;
    const slug = getPendingGuideSlug();
    const entry = slug ? findCareGuideEntry(slug) : undefined;
    if (!entry) return undefined;
    const key = guideNameKey(entry.slug);
    const english = (i18n.resolvedLanguage ?? i18n.language ?? 'en').startsWith('en');
    return { name: !english && key ? t(key) : entry.commonName };
  });
  const leave = (next: () => void) => () => {
    clearPendingGuidePlant();
    next();
  };

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<FirstPlantFormData>({
    resolver: zodResolver(schema),
    defaultValues: namedGuide ? { name: namedGuide.name } : undefined,
  });

  const speciesValue = watch('species') ?? '';

  // Same query key AddPlantPage uses, so this read is shared rather than
  // duplicated once the user reaches the full form.
  const templatesQuery = useQuery({
    queryKey: ['task-templates'],
    queryFn: taskService.listTemplates,
    staleTime: 60 * 60 * 1000,
  });

  const matchedTemplate = useMemo(
    () =>
      templatesQuery.data ? suggestTaskTemplate(templatesQuery.data, speciesValue) : undefined,
    [templatesQuery.data, speciesValue]
  );

  const mutation = useMutation({
    mutationFn: async (data: FirstPlantFormData) => {
      const species = data.species?.trim();
      const plant = await plantService.createPlant({
        name: data.name.trim(),
        ...(species ? { species } : {}),
      });

      // Best-effort, and never invented. A recognised species gets the
      // curated bundle the user was shown by name; an unrecognised one gets
      // the watering rhythm the user picked, which is their statement rather
      // than ours. What it must never do again is finish silently with no
      // schedule at all — that left the household with a plant, no reminder
      // and nothing on the dashboard, with the product's whole loop
      // unstarted (#477).
      let scheduled = false;
      let scheduleFailed = false;
      let startedEveryDays: number | null = null;
      if (applySchedule && matchedTemplate) {
        try {
          await taskService.applyTemplate(plant.id, matchedTemplate.id);
          scheduled = true;
        } catch {
          scheduleFailed = true;
        }
      } else if (!matchedTemplate && waterEveryDays !== null) {
        try {
          await taskService.createTask({
            plantId: plant.id,
            type: 'water',
            frequency: waterEveryDays,
            // One interval out, not "now". `createTask` defaults nextDue to
            // the instant of creation, so a plant added this afternoon would
            // otherwise be reported as due today and overdue by morning —
            // the first email this household ever gets (#346).
            nextDue: new Date(Date.now() + waterEveryDays * MS_PER_DAY).toISOString(),
          });
          scheduled = true;
          startedEveryDays = waterEveryDays;
        } catch {
          scheduleFailed = true;
        }
      }
      return { plant, scheduled, scheduleFailed, startedEveryDays };
    },
    onSuccess: ({ plant, scheduled, scheduleFailed, startedEveryDays }, submitted) => {
      // Mirrors AddPlantPage's event so the activation funnel counts a
      // first-run plant and a plant added the long way as the same thing.
      if (native) playHaptic('added');
      track('plant_added', { ordinal: 'first' });
      // GA4 `household_activated`; see AddPlantPage. Carries no plant data.
      trackGoogleConversion({ name: 'household_activated' });
      // Once per account, as the server decided; see AddPlantPage.
      // A guide's plant added under the name it was carried with counts as a
      // guide handoff, as a tap on a preset guide plant does.
      if (plant.firstPlantForAccount === true) {
        const fromGuide = namedGuide !== undefined && submitted.name.trim() === namedGuide.name;
        trackGoogleConversion({
          name: 'first_plant_added',
          method: fromGuide ? 'guide_handoff' : 'typed',
        });
      }
      queryClient.invalidateQueries({ queryKey: ['plants', householdId] });
      queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
      toast.success(
        startedEveryDays !== null
          ? t('firstRun.plant.createdWithStartingPoint', {
              name: plant.name,
              days: startedEveryDays,
            })
          : scheduled
            ? t('firstRun.plant.createdWithSchedule', { name: plant.name })
            : t('firstRun.plant.created', { name: plant.name })
      );
      if (scheduleFailed) toast.info(t('firstRun.plant.scheduleFailed', { name: plant.name }));
      leave(onAdded)();
    },
    onError: (err) => setError(getErrorMessage(err)),
  });

  const submit = handleSubmit((data) => {
    setError(null);
    mutation.mutate(data);
  });

  // The apps' two screens: a new one starts at its top, with VoiceOver on
  // its title, as a pushed screen does.
  const nativeTitleRef = useRef<HTMLHeadingElement>(null);
  const shownTyping = useRef(typing);
  useEffect(() => {
    if (!native || shownTyping.current === typing) return;
    shownTyping.current = typing;
    window.scrollTo(0, 0);
    nativeTitleRef.current?.focus({ preventScroll: true });
  }, [native, typing]);

  if (native) {
    const busy = mutation.isPending || pickerPending;
    if (typing) {
      // Reached by a push, so the back swipe and Android's back button work.
      const back = () =>
        location.key === 'default' ? navigate('/welcome', { replace: true }) : navigate(-1);
      return (
        <form onSubmit={submit} noValidate className="mx-auto max-w-xl pb-8">
          <NativeBar
            leading={
              <NativeBarButton onPress={back} disabled={busy}>
                <ChevronLeftIcon
                  className="-ml-1.5 h-6 w-6"
                  strokeWidth={2.25}
                  aria-hidden="true"
                />
                {t('firstRun.native.back')}
              </NativeBarButton>
            }
          />
          <h1 id={headingId} ref={nativeTitleRef} tabIndex={-1} className={NATIVE_TITLE_CLASS}>
            {t('firstRun.native.formTitle')}
          </h1>
          <div className="mt-5 space-y-8 px-4">
            {error && <Alert variant="error">{error}</Alert>}
            <div className="space-y-5">
              <Input
                label={t('firstRun.plant.nameLabel')}
                placeholder={t('firstRun.plant.namePlaceholder')}
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="next"
                required
                error={errors.name?.message}
                {...register('name')}
              />
              <Input
                label={t('firstRun.plant.speciesLabel')}
                placeholder={t('firstRun.plant.speciesPlaceholder')}
                autoComplete="off"
                enterKeyHint="done"
                error={errors.species?.message}
                helperText={t('firstRun.plant.speciesHelp')}
                {...register('species')}
              />
            </div>
            <ScheduleNotice
              native
              hasSpecies={speciesValue.trim().length > 0}
              isPending={templatesQuery.isPending}
              isError={templatesQuery.isError}
              templateName={matchedTemplate?.name ?? null}
              templateDescription={matchedTemplate?.description ?? null}
              applySchedule={applySchedule}
              onToggleSchedule={setApplySchedule}
              waterEveryDays={waterEveryDays}
              onPickWaterEvery={setWaterEveryDays}
            />
            <Button
              type="submit"
              size="lg"
              isLoading={mutation.isPending}
              disabled={pickerPending}
              className="w-full"
            >
              {t('firstRun.plant.submit')}
            </Button>
          </div>
        </form>
      );
    }
    return (
      <div className="mx-auto max-w-xl pb-8">
        <NativeBar
          leading={progress && <span className="text-[0.9375rem] text-gray-600">{progress}</span>}
          trailing={
            <NativeBarButton onPress={leave(onSkip)} disabled={busy}>
              {t('firstRun.skip')}
            </NativeBarButton>
          }
        />
        <h1
          id={headingId}
          ref={(node) => {
            nativeTitleRef.current = node;
            if (typeof headingRef === 'function') headingRef(node);
            else if (headingRef) headingRef.current = node;
          }}
          tabIndex={-1}
          className={NATIVE_TITLE_CLASS}
        >
          {variant === 'joiner' ? t('firstRun.plant.joinedTitle') : t('firstRun.plant.title')}
        </h1>
        <p className="mt-2 px-4 text-[1.0625rem] leading-snug text-gray-700">
          {variant === 'joiner' ? t('firstRun.plant.joinedDescription') : t('firstRun.picker.hint')}
        </p>
        <div className="mt-6 space-y-8 px-4">
          <CommonPlantPicker
            native
            householdId={householdId}
            onAdded={leave(onAdded)}
            suggested={guidePlant}
            disabled={mutation.isPending}
            onPendingChange={setPickerPending}
          />
          <NativeList>
            <NativeListRow
              title={namedGuide?.name ?? t('firstRun.native.other')}
              detail={t('firstRun.native.otherHint')}
              onPress={() => navigate({ search: OTHER_SEARCH })}
              disabled={busy}
            />
            <NativeListRow
              title={t('firstRun.plant.fullForm')}
              onPress={leave(onWantsFullForm)}
              disabled={busy}
            />
          </NativeList>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="text-center">
        <EmptyPlants className="mx-auto h-28 w-auto" />
        <h1
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="mt-4 font-serif text-3xl tracking-tight text-ink focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
        >
          {variant === 'joiner' ? t('firstRun.plant.joinedTitle') : t('firstRun.plant.title')}
        </h1>
        <p className="mt-3 text-base leading-relaxed text-gray-700">
          {variant === 'joiner'
            ? t('firstRun.plant.joinedDescription')
            : t('firstRun.plant.description')}
        </p>
      </div>

      <CommonPlantPicker
        householdId={householdId}
        onAdded={leave(onAdded)}
        suggested={guidePlant}
        disabled={mutation.isPending}
        onPendingChange={setPickerPending}
      />

      <h2 className="mt-8 border-t border-dew/50 pt-6 text-base font-semibold text-ink">
        {t('firstRun.picker.somethingElse')}
      </h2>

      {error && (
        <Alert variant="error" className="mt-4">
          {error}
        </Alert>
      )}

      <form onSubmit={submit} className="mt-4 space-y-5" noValidate>
        <Input
          label={t('firstRun.plant.nameLabel')}
          placeholder={t('firstRun.plant.namePlaceholder')}
          autoComplete="off"
          required
          error={errors.name?.message}
          helperText={t('firstRun.plant.nameHelp')}
          {...register('name')}
        />

        <Input
          label={t('firstRun.plant.speciesLabel')}
          placeholder={t('firstRun.plant.speciesPlaceholder')}
          autoComplete="off"
          error={errors.species?.message}
          helperText={t('firstRun.plant.speciesHelp')}
          {...register('species')}
        />

        <ScheduleNotice
          hasSpecies={speciesValue.trim().length > 0}
          isPending={templatesQuery.isPending}
          isError={templatesQuery.isError}
          templateName={matchedTemplate?.name ?? null}
          templateDescription={matchedTemplate?.description ?? null}
          applySchedule={applySchedule}
          onToggleSchedule={setApplySchedule}
          waterEveryDays={waterEveryDays}
          onPickWaterEvery={setWaterEveryDays}
        />

        <div className="flex flex-col gap-3 sm:flex-row-reverse sm:items-center sm:justify-start">
          <Button
            type="submit"
            size="lg"
            isLoading={mutation.isPending}
            disabled={pickerPending}
            className="sm:min-w-44"
          >
            {t('firstRun.plant.submit')}
          </Button>
          <Button type="button" variant="secondary" onClick={leave(onSkip)}>
            {t('firstRun.skip')}
          </Button>
        </div>
      </form>

      <p className="mt-5 text-center text-sm text-gray-600">
        <button
          type="button"
          onClick={leave(onWantsFullForm)}
          className="min-h-touch font-medium text-primary-700 underline underline-offset-2 hover:text-primary-800 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          {t('firstRun.plant.fullForm')}
        </button>
      </p>
    </div>
  );
}

interface ScheduleNoticeProps {
  hasSpecies: boolean;
  isPending: boolean;
  isError: boolean;
  templateName: string | null;
  templateDescription: string | null;
  applySchedule: boolean;
  onToggleSchedule: (next: boolean) => void;
  /** Chosen fallback cadence in days, or `null` for "no reminder". */
  waterEveryDays: number | null;
  onPickWaterEvery: (days: number | null) => void;
  /** Drawn as the apps' list with a checkmark. */
  native?: boolean;
}

/**
 * What we will (and will not) schedule, stated honestly.
 *
 * The outcomes are deliberately distinct. "We have no schedule for that
 * species" is a real answer we can only give once the template catalog has
 * actually loaded; saying it while the read is in flight — or after it failed
 * — would publish an unread as a finding, which is the same defect class the
 * dashboard metrics were fixed for.
 *
 * What changed with #477: three of those outcomes used to be dead ends. Each
 * one is honest about what we don't know AND then offers a starting point the
 * user chooses, so the first run can no longer finish having scheduled
 * nothing. The one case that still offers nothing is the in-flight read,
 * because it is not an outcome yet.
 */
function ScheduleNotice({
  hasSpecies,
  isPending,
  isError,
  templateName,
  templateDescription,
  applySchedule,
  onToggleSchedule,
  waterEveryDays,
  onPickWaterEvery,
  native,
}: ScheduleNoticeProps) {
  const { t } = useTranslation();

  if (!hasSpecies) {
    // No species is not a failed read — there is simply nothing to look up —
    // so this is stated plainly and the fallback is offered immediately.
    return (
      <div className="space-y-3">
        {/* The apps' species field already says this just above. */}
        {!native && (
          <p className="text-sm text-gray-600">{t('firstRun.plant.scheduleNoSpecies')}</p>
        )}
        <WaterStartingPoint native={native} value={waterEveryDays} onPick={onPickWaterEvery} />
      </div>
    );
  }

  if (isPending) {
    return (
      <p className="text-sm text-gray-600" aria-live="polite">
        {t('firstRun.plant.scheduleChecking')}
      </p>
    );
  }

  if (isError) {
    return (
      <div className="space-y-3" aria-live="polite">
        <p className="text-sm text-gray-600">{t('firstRun.plant.scheduleCheckFailed')}</p>
        {/* A failed catalog read says nothing about how thirsty the plant is,
            so the user's own answer is still available and still true. */}
        <WaterStartingPoint native={native} value={waterEveryDays} onPick={onPickWaterEvery} />
      </div>
    );
  }

  if (!templateName) {
    return (
      <div className="space-y-3" aria-live="polite">
        <p className="text-sm text-gray-600">{t('firstRun.plant.scheduleUnknown')}</p>
        <WaterStartingPoint native={native} value={waterEveryDays} onPick={onPickWaterEvery} />
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-primary-200/70 bg-primary-50/70 p-4">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={applySchedule}
          onChange={(event) => onToggleSchedule(event.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 rounded border-primary-300 text-primary-700 focus:ring-primary-500"
        />
        <span className="text-sm text-primary-900">
          <span className="font-medium">
            {t('firstRun.plant.scheduleMatch', { name: templateName })}
          </span>{' '}
          <span className="text-gray-700">{templateDescription}</span>
        </span>
      </label>
    </div>
  );
}

interface WaterStartingPointProps {
  value: number | null;
  onPick: (days: number | null) => void;
  native?: boolean;
}

/**
 * The fallback: a watering rhythm the user states, offered whenever we have
 * no curated bundle to apply.
 *
 * A radio group rather than buttons so the chosen value is announced as a
 * selection and the whole set carries one label — the first run is covered by
 * an axe suite and this is the only new interactive control in it.
 *
 * The middle option is pre-selected. That is a default the user reads before
 * submitting and can change or decline here, not a claim about the species:
 * the legend says so in words. The alternative — selecting nothing by
 * default — is what shipped, and it means the median first run ends with no
 * schedule at all.
 */
function WaterStartingPoint({ value, onPick, native }: WaterStartingPointProps) {
  const { t } = useTranslation();

  if (native) {
    const choices = [
      ...WATER_STARTING_POINTS.map(({ days, key }) => ({
        days: days as number | null,
        label: t(key, { days }),
      })),
      { days: null, label: t('firstRun.plant.scheduleStartNone') },
    ];
    return (
      <fieldset>
        <legend className="px-4 pb-2 text-[0.9375rem] font-semibold text-gray-700">
          {t('firstRun.native.reminder')}
        </legend>
        <div className="divide-y divide-primary-100/80 overflow-hidden rounded-2xl bg-white">
          {choices.map(({ days, label }) => (
            <label
              key={String(days)}
              className="relative flex min-h-[52px] items-center justify-between gap-3 px-4 py-2 text-[1.0625rem] text-gray-900 active:bg-primary-100"
            >
              <input
                type="radio"
                name="water-starting-point"
                checked={value === days}
                onChange={() => {
                  playHaptic('selection');
                  onPick(days);
                }}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 ring-inset peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500"
              />
              <span>{label}</span>
              {value === days && (
                <CheckIcon
                  className="h-5 w-5 shrink-0 text-primary-700"
                  strokeWidth={2.5}
                  aria-hidden="true"
                />
              )}
            </label>
          ))}
        </div>
        <p className="px-4 pt-2 text-sm text-gray-600">{t('firstRun.plant.scheduleStartHint')}</p>
      </fieldset>
    );
  }

  return (
    <fieldset className="rounded-lg border border-dew/70 bg-paper/60 p-4">
      <legend className="px-1 text-sm font-medium text-ink">
        {t('firstRun.plant.scheduleStartLegend')}
      </legend>
      <p className="text-xs text-gray-600">{t('firstRun.plant.scheduleStartHint')}</p>
      <div className="mt-3 space-y-2">
        {WATER_STARTING_POINTS.map(({ days, key }) => (
          <label key={days} className="flex min-h-touch items-center gap-3 text-sm text-gray-800">
            <input
              type="radio"
              name="water-starting-point"
              checked={value === days}
              onChange={() => onPick(days)}
              className="h-4 w-4 shrink-0 border-primary-300 text-primary-700 focus:ring-primary-500"
            />
            <span>{t(key, { days })}</span>
          </label>
        ))}
        <label className="flex min-h-touch items-center gap-3 text-sm text-gray-800">
          <input
            type="radio"
            name="water-starting-point"
            checked={value === null}
            onChange={() => onPick(null)}
            className="h-4 w-4 shrink-0 border-primary-300 text-primary-700 focus:ring-primary-500"
          />
          <span>{t('firstRun.plant.scheduleStartNone')}</span>
        </label>
      </div>
    </fieldset>
  );
}
