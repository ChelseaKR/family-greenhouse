import { useEffect, useRef, useState, type MouseEvent } from 'react';
import axios from 'axios';
import { useParams, useNavigate, useLocation, Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import {
  ArrowLeftIcon,
  ArrowUturnLeftIcon,
  PencilIcon,
  TrashIcon,
  PlusIcon,
  CheckIcon,
  ClockIcon,
  ScissorsIcon,
  ShareIcon,
  SparklesIcon,
  ArrowsRightLeftIcon,
  IdentificationIcon,
} from '@heroicons/react/24/outline';
import { plantService, Task, type PlantStatus } from '@/services/plantService';
import { taskService, type ScheduleDrift } from '@/services/taskService';
import { ScheduleDriftHint } from './ScheduleDriftHint';
import { useClaimTaskMutation } from '@/features/tasks/taskMutations';
import { useDeferredCompletion } from './useDeferredCompletion';
import { careRuleFor, useCareRuleGate } from '@/features/tasks/useCareRuleGate';
import { Button } from '@/components/Button';
import { buttonStyles } from '@/components/buttonStyles';
import { Card, CardHeader } from '@/components/Card';
import { PlantPageSkeleton } from '@/components/Skeleton';
import { EmptyState } from '@/components/EmptyState';
import { Alert } from '@/components/Alert';
import { getErrorMessage } from '@/services/api';
import { failFastSave, saveErrorMessage } from '@/services/failFastSave';
import { playHaptic } from '@/services/nativeHaptics';
import { computeStreak, streakLabel } from '@/utils/streaks';
import { isOverdue } from '@/utils/date';
import { findCareGuide } from '@/utils/careGuidance';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useActiveHouseholdId } from '@/hooks/useActiveHouseholdId';
import { AddTaskModal } from './AddTaskModal';
import { EditPlantModal } from './EditPlantModal';
import { EditTaskModal } from './EditTaskModal';
import { PlantImageUpload, type PhotoPicker } from './PlantImageUpload';
import { PlantPageHeader } from './PlantPageHeader';
import type { MenuGroupModel } from './ToolbarMenu';
import { useNativeBarTools } from './useNativeBarTools';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { useAuthStore } from '@/store/authStore';
import { PhotoTimeline } from './PhotoTimeline';
import { CareGuidanceCard } from './CareGuidanceCard';
import { CareGuideCard } from './CareGuideCard';
import { careGuideForPlant } from '@/features/care/careGuideAliases';
import { PetToxicityNote } from './PetToxicityNote';
import { NoCareDataNotice } from './NoCareDataNotice';
import { CareReportCard } from './CareReportCard';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { RemovePlantDialog } from './RemovePlantDialog';
import { PlantLineageCard, PlantStatusBadge } from './PlantLineageCard';
import { ShareCuttingDialog } from './ShareCuttingDialog';
import { LeafHealthCard } from './LeafHealthCard';
import clsx from 'clsx';
import { TitleUnderline } from '@/components/brand/TitleUnderline';
import { completedTaskName, taskTypeLabels, taskTypeStyle } from '@/utils/taskTypeConfig';
import i18n from '@/i18n';
import { formatDate as formatLocaleDate, formatRelativeDay } from '@/i18n/format';
import { toast } from '@/store/toastStore';
import { trashService, TRASH_RETENTION_DAYS } from '@/services/trashService';
import { PlantImage } from '@/components/PlantImage';
import { useSpaces } from '@/hooks/useSpaces';
import { plantLocationLabel } from '@/utils/spaces';
import { MovePlantsDialog } from './MovePlantsDialog';
import { householdService } from '@/services/householdService';
import { seasonalHomeSuggestion } from './seasonalHomes';
import { SeasonalCadenceBadge } from '@/features/tasks/taskRowExtras';
import { hemisphereForLatitude, resolveCadence } from '@/features/tasks/seasonalCadence';
import { PlacementFitCard } from './PlacementFitCard';
import { hasNativeBarTools, hasNativeFrame, hasNativePresent } from '@/lib/platform';

function formatDate(dateString: string | null): string {
  // Through the catalog: a string returned from a function is not JSX text,
  // so the hardcoded-string scanner never saw this one and it stayed English
  // on a Spanish screen.
  if (!dateString) return i18n.t('common.never');
  // The app's language, not the device's.
  return formatLocaleDate(dateString);
}

export function PlantDetailPage() {
  const { t } = useTranslation();
  const { plantId } = useParams<{ plantId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const householdId = useActiveHouseholdId();
  const [showAddTask, setShowAddTask] = useState(false);
  const [showEditPlant, setShowEditPlant] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showRemove, setShowRemove] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showLeafHealth, setShowLeafHealth] = useState(false);
  const [showMove, setShowMove] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const photoUploadNeedsRetry =
    (location.state as { photoUploadFailed?: boolean } | null)?.photoUploadFailed === true;

  const {
    data: plant,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['plants', householdId, plantId],
    queryFn: () => plantService.getPlant(plantId!),
    enabled: !!plantId,
  });
  const { spaces, byId: spacesById, unavailable: spacesUnavailable } = useSpaces();
  const { data: household, isFetched: householdLoaded } = useQuery({
    queryKey: ['household', householdId],
    queryFn: () => householdService.getHousehold(householdId!),
    enabled: !!householdId,
  });

  // Title reflects the plant once it's loaded; falls back to a generic
  // "Plant" label during the loading flash.
  useDocumentTitle(plant?.name ?? t('plants.detailPage.titleFallback'));

  // A reminder about one task links to this page's care section
  // (`/plants/:id?task=…#care`, services/reminders.ts). A pushState
  // navigation inside the shells and a plain load of a hash URL both leave a
  // single-page app at the top, so scroll to the care tasks once the plant
  // has rendered them.
  useEffect(() => {
    if (location.hash !== '#care' || !plant) return;
    document.getElementById('care')?.scrollIntoView?.({ block: 'start' });
  }, [location.hash, plant]);

  // Newest watering inside the recent-completions window the API returns.
  const lastWatered = plant?.recentCompletions.find(
    (completion) => completion.taskType === 'water'
  );
  // The window holds only the newest completions across ALL tasks, so a run
  // of misting can push the last watering out of it. The water task's own
  // `lastCompleted` still knows the date (not who), so "no watering logged"
  // is said only when no water task has ever been done.
  const lastWateredAt = lastWatered
    ? null
    : ((plant?.upcomingTasks ?? [])
        .filter((task) => task.type === 'water' && task.lastCompleted)
        .map((task) => task.lastCompleted as string)
        .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null);

  // Deleting moves the plant into the household trash (#670). The toast
  // offers Undo; Settings → Trash is the durable route back for 30 days, so
  // missing the toast never costs the plant. The undo runs after this page
  // has unmounted, so it closes over nothing but stable values.
  const deleteMutation = useMutation({
    // Offline, these refuse at once instead of waiting with a spinner
    // (services/failFastSave.ts).
    ...failFastSave(() => plantService.deletePlant(plantId!)),
    onSuccess: () => {
      const deletedId = plantId!;
      const deletedName = plant?.name ?? '';
      const trashHousehold = householdId;
      queryClient.invalidateQueries({ queryKey: ['plants', householdId] });
      queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
      queryClient.invalidateQueries({ queryKey: ['trash', householdId] });
      toast.success(t('trash.movedToast', { name: deletedName }), {
        action: trashHousehold
          ? {
              label: t('trash.undo'),
              onAction: () => {
                trashService
                  .restore(trashHousehold, 'plant', deletedId)
                  .then(() => {
                    queryClient.invalidateQueries({ queryKey: ['plants', trashHousehold] });
                    queryClient.invalidateQueries({ queryKey: ['tasks', trashHousehold] });
                    queryClient.invalidateQueries({ queryKey: ['trash', trashHousehold] });
                    toast.success(t('trash.restoredToast', { name: deletedName }));
                    navigate(`/plants/${deletedId}`);
                  })
                  .catch((err: unknown) => toast.error(getErrorMessage(err)));
              },
            }
          : undefined,
      });
      navigate('/plants');
    },
    onError: (err) => toast.error(saveErrorMessage(err)),
  });

  const statusMutation = useMutation({
    ...failFastSave((status: PlantStatus) => plantService.setPlantStatus(plantId!, status)),
    onSuccess: (_data, status) => {
      // ['plants', householdId] is a prefix of the detail key, so this
      // invalidates both the list and this plant's detail/photos queries.
      queryClient.invalidateQueries({ queryKey: ['plants', householdId] });
      setShowRemove(false);
      if (status === 'active') {
        toast.success(t('plants.detailPage.restoredToast'));
      } else {
        // It's left the active list — back to the (active) plants view.
        const message = {
          archived: t('plants.archive.archivedToast'),
          died: t('plants.archive.diedToast'),
          gave_away: t('plants.archive.gaveAwayToast'),
        }[status];
        toast.success(message);
        navigate('/plants');
      }
    },
    onError: (err) => toast.error(saveErrorMessage(err)),
  });

  // Done waits out the same 5-second Undo window as the Plants list
  // (useDeferredCompletion): nothing is written until it passes, and Undo
  // inside it writes nothing. House rule gate first: the plant is this
  // page's own read, so the rule shown is authoritative here.
  const deferred = useDeferredCompletion(householdId);
  const careRuleGate = useCareRuleGate<Task>(
    () => careRuleFor(plant),
    (task) => {
      deferred.schedule(task, plant?.name ?? task.plantName);
    }
  );
  const doneOrUndo = (task: Task) =>
    deferred.pending.has(task.id) ? deferred.undo(task.id) : careRuleGate.request(task);

  // Schedule drift (household toolkit): one read per plant, a reading per
  // task. On tiers without the toolkit the server answers `available: false`
  // and no hint renders; a reading with `drift: null` renders nothing too.
  const { data: scheduleDrift } = useQuery({
    queryKey: ['plants', householdId, plantId, 'schedule-drift'],
    queryFn: () => taskService.getScheduleDrift(plantId!),
    enabled: !!plantId,
  });

  const matchScheduleMutation = useMutation({
    ...failFastSave((taskId: string) => taskService.matchSchedule(taskId)),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['plants', householdId] });
      queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
      queryClient.invalidateQueries({ queryKey: ['household', householdId, 'activity'] });
      toast.success(t('scheduleDrift.matchedToast', { count: updated.frequency }));
    },
    onError: (err) => toast.error(saveErrorMessage(err)),
  });

  const snoozeTaskMutation = useMutation({
    ...failFastSave(
      ({
        taskId,
        days,
        expectedNextDue,
      }: {
        taskId: string;
        days: number;
        expectedNextDue: string;
      }) => taskService.snoozeTask(taskId, days, { expectedNextDue })
    ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['plants', householdId, plantId] });
      queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
      playHaptic('snoozed');
      toast.info(t('plants.detailPage.snoozedToast'));
    },
    onError: (err) => toast.error(saveErrorMessage(err)),
  });

  const seasonalMoveMutation = useMutation({
    ...failFastSave((spaceId: string) =>
      plantService.movePlants({ plantIds: [plantId!], spaceId, placementNote: null })
    ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['plants', householdId] });
      queryClient.invalidateQueries({ queryKey: ['spaces', householdId] });
      toast.success(t('seasonalHomes.moveSuccess'));
    },
    onError: (err) => toast.error(saveErrorMessage(err)),
  });

  // On a phone (the website under 640px, and the iOS app at every width)
  // the top of the page is one header with the thing to do now, and every
  // other action moves into a "…" menu: in the navigation bar in the app,
  // beside the name on the website. Desktop keeps its button grid.
  const isMobile = useIsMobile();
  const compact = isMobile || hasNativeFrame();
  const nativeBar = compact && hasNativeBarTools();
  const myUserId = useAuthStore((s) => s.user?.id);
  const photoPicker = useRef<PhotoPicker>(null);
  const claimMutation = useClaimTaskMutation(householdId);
  const plantActive = (plant?.status ?? 'active') === 'active';
  const pageMenu: MenuGroupModel[] = [
    {
      items: [
        { id: 'photo:camera', label: t('plants.photoPicker.take') },
        { id: 'photo:library', label: t('plants.photoPicker.choose') },
        { id: 'act:leaf', label: t('plants.leafHealth.action') },
      ],
    },
    {
      items: [
        ...(plantActive
          ? [
              { id: 'act:move', label: t('spaces.quickMoveAction') },
              { id: 'act:propagate', label: t('plants.propagate.action') },
              { id: 'act:share', label: t('plants.share.action') },
            ]
          : []),
        { id: 'act:passport', label: t('plants.passport.action') },
        { id: 'act:edit', label: t('common.edit') },
      ],
    },
    {
      items: [
        plantActive
          ? { id: 'act:remove', label: t('plants.detail.remove') }
          : { id: 'act:restore', label: t('plants.detail.restore') },
      ],
    },
  ];
  const onPageMenu = (id: string) => {
    if (!plant) return;
    if (id === 'photo:camera') photoPicker.current?.pick('camera');
    else if (id === 'photo:library') photoPicker.current?.pick('library');
    else if (id === 'act:leaf') setShowLeafHealth(true);
    else if (id === 'act:move') setShowMove(true);
    else if (id === 'act:propagate')
      navigate('/plants/new', {
        state: { parentPlantId: plant.id, parentName: plant.name, species: plant.species },
      });
    else if (id === 'act:share') setShowShare(true);
    else if (id === 'act:passport') navigate(`/plants/${plant.id}/passport`);
    else if (id === 'act:edit') setShowEditPlant(true);
    // Remove opens the same choice as the button did: in the app, Apple's
    // action sheet (Archive, Gave it away, Died, then Delete in red), which
    // asks again before anything is deleted.
    else if (id === 'act:remove') setShowRemove(true);
    else if (id === 'act:restore') statusMutation.mutate('active');
  };
  useNativeBarTools(
    nativeBar && plant
      ? {
          path: `/plants/${plant.id}`,
          menus: [
            {
              id: 'more',
              label: t('plants.detail.more'),
              symbol: 'ellipsis.circle',
              groups: pageMenu,
            },
          ],
          search: null,
        }
      : null,
    onPageMenu,
    () => undefined
  );

  if (isLoading) return <PlantPageSkeleton />;

  // A refresh that fails keeps the loaded page, and any form open over it,
  // under a notice. A plant the server says is gone does not stay.
  const gone = axios.isAxiosError(error) && [403, 404, 410].includes(error.response?.status ?? 0);
  if (!plant || gone) {
    return (
      <div className="space-y-6">
        <Link
          to="/plants"
          className="inline-flex items-center text-sm text-gray-600 hover:text-gray-800 native-frame:hidden!"
        >
          <ArrowLeftIcon className="h-4 w-4 mr-1" aria-hidden="true" />
          {t('plants.backToPlants')}
        </Link>
        <Alert variant="error">
          {error ? getErrorMessage(error) : t('plants.detailPage.notFound')}
        </Alert>
      </div>
    );
  }

  const seasonalSuggestion = seasonalHomeSuggestion(plant, spaces, household?.location?.lat);
  const hasSeasonalHomes = Boolean(plant.summerSpaceId || plant.winterSpaceId);

  return (
    <div className="space-y-6">
      <Link
        to="/plants"
        className="inline-flex items-center text-sm text-gray-600 hover:text-gray-800 native-frame:hidden!"
      >
        <ArrowLeftIcon className="h-4 w-4 mr-1" aria-hidden="true" />
        {t('plants.backToPlants')}
      </Link>

      {error && <Alert variant="error">{getErrorMessage(error)}</Alert>}

      {photoUploadNeedsRetry && (
        <Alert variant="info" title={t('plants.photoRecovery.title')}>
          {t('plants.photoRecovery.description')}
        </Alert>
      )}

      {compact && (
        <>
          <PlantPageHeader
            plant={plant}
            location={plantLocationLabel(
              plant,
              spacesById,
              spacesUnavailable ? t('spaces.locationUnknown') : t('spaces.unplaced')
            )}
            myUserId={myUserId}
            menu={nativeBar ? null : pageMenu}
            onMenu={onPageMenu}
            onDone={doneOrUndo}
            pendingTaskIds={deferred.pending}
            onClaim={(task) =>
              claimMutation.mutate(task.id, {
                onSettled: () =>
                  queryClient.invalidateQueries({ queryKey: ['plants', householdId, plantId] }),
              })
            }
            onAddTask={() => setShowAddTask(true)}
            snooze={(task) => (
              <SnoozeMenu
                isSnoozing={snoozeTaskMutation.isPending}
                onPick={(days) =>
                  snoozeTaskMutation.mutate({
                    taskId: task.id,
                    days: days === 0 ? task.frequency : days,
                    expectedNextDue: task.nextDue,
                  })
                }
              />
            )}
          />
          {/* The photo controls live in the "…" menu; this keeps the upload's
              progress, errors and Try again on the page. */}
          <PlantImageUpload
            plantId={plant.id}
            buttonsHidden
            picker={photoPicker}
            onUploadSuccess={() => {
              if (photoUploadNeedsRetry) {
                navigate(location.pathname, { replace: true, state: null });
              }
            }}
          />
          <PhotoTimeline plantId={plant.id} />
        </>
      )}

      {/* Plant header */}
      <div className="flex flex-col sm:flex-row gap-6">
        {!compact && (
          <div className="w-full sm:w-48 shrink-0 space-y-3">
            <div className="h-48 rounded-lg bg-parchment overflow-hidden">
              <PlantImage plant={plant} width={192} height={192} />
            </div>
            <PlantImageUpload
              plantId={plant.id}
              onUploadSuccess={() => {
                if (photoUploadNeedsRetry) {
                  navigate(location.pathname, { replace: true, state: null });
                }
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() => setShowLeafHealth(true)}
              leftIcon={<SparklesIcon className="h-4 w-4" aria-hidden="true" />}
            >
              {t('plants.leafHealth.action')}
            </Button>
            <PhotoTimeline plantId={plant.id} />
          </div>
        )}

        <div className="flex-1">
          {/* Stacked at the iOS accessibility text sizes, like PageHeader: side by
              side, the no-wrap action buttons widened the page past an iPad's
              screen at AX5. */}
          {!compact && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between large-text:flex-col">
              <div>
                <div className="flex items-center gap-2 large-text:flex-wrap">
                  <h1 className="min-w-0 font-serif text-3xl text-ink leading-tight tracking-tight">
                    {plant.name}
                  </h1>
                  {(plant.status ?? 'active') !== 'active' && (
                    <PlantStatusBadge status={plant.status!} />
                  )}
                </div>
                <TitleUnderline className="mt-1 h-3 w-28 text-primary-600" />
                {plant.species && <p className="text-lg text-gray-500 italic">{plant.species}</p>}
                {/* Provenance, only when the server actually recorded one. A
                  plant with no `speciesSource` (every row predating the field)
                  says nothing rather than claiming a person typed it. */}
                {plant.species && plant.speciesSource === 'identified' && (
                  <p className="text-xs text-gray-500">{t('plants.identify.fromPhoto')}</p>
                )}
              </div>
              <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-end large-text:grid large-text:w-full large-text:grid-cols-1">
                {(plant.status ?? 'active') === 'active' && (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full sm:w-auto"
                      onClick={() => setShowMove(true)}
                      leftIcon={<ArrowsRightLeftIcon className="h-4 w-4" aria-hidden="true" />}
                    >
                      {t('spaces.quickMoveAction')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full sm:w-auto"
                      onClick={() =>
                        // Prefill the add form and link the new plant back here.
                        navigate('/plants/new', {
                          state: {
                            parentPlantId: plant.id,
                            parentName: plant.name,
                            species: plant.species,
                          },
                        })
                      }
                      leftIcon={<ScissorsIcon className="h-4 w-4" aria-hidden="true" />}
                    >
                      {t('plants.propagate.action')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full sm:w-auto"
                      onClick={() => setShowShare(true)}
                      leftIcon={<ShareIcon className="h-4 w-4" aria-hidden="true" />}
                    >
                      {t('plants.share.action')}
                    </Button>
                  </>
                )}
                {/* Every status, not only active: a plant given away is the
                  moment a passport is for (#676). */}
                <Link
                  to={`/plants/${plant.id}/passport`}
                  className={buttonStyles({
                    variant: 'secondary',
                    size: 'sm',
                    className: 'w-full sm:w-auto',
                  })}
                >
                  <IdentificationIcon className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t('plants.passport.action')}
                </Link>
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full sm:w-auto"
                  onClick={() => setShowEditPlant(true)}
                  leftIcon={<PencilIcon className="h-4 w-4" aria-hidden="true" />}
                >
                  {t('common.edit')}
                </Button>
                {(plant.status ?? 'active') === 'active' ? (
                  <Button
                    variant="danger"
                    size="sm"
                    className="w-full sm:w-auto"
                    onClick={() => setShowRemove(true)}
                    leftIcon={<TrashIcon className="h-4 w-4" aria-hidden="true" />}
                  >
                    {t('plants.detailPage.remove')}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full sm:w-auto"
                    onClick={() => statusMutation.mutate('active')}
                    isLoading={statusMutation.isPending}
                  >
                    {t('trash.restore')}
                  </Button>
                )}
              </div>
            </div>
          )}

          <dl className={clsx('grid grid-cols-2 gap-4 large-text:grid-cols-1', !compact && 'mt-4')}>
            {/* On a phone the header already says where the plant lives. */}
            {!compact && (plant.spaceId || plant.location) && (
              <div>
                <dt className="text-sm font-medium text-gray-500">{t('plants.list.groupRoom')}</dt>
                <dd className="text-sm text-gray-900">
                  {plantLocationLabel(
                    plant,
                    spacesById,
                    spacesUnavailable ? t('spaces.locationUnknown') : t('spaces.unplaced')
                  )}
                </dd>
              </div>
            )}
            {plant.summerSpaceId && (
              <div>
                <dt className="text-sm font-medium text-gray-500">
                  {t('seasonalHomes.summerDisplayLabel')}
                </dt>
                <dd className="text-sm text-gray-900">
                  {spacesById.get(plant.summerSpaceId)?.name ?? t('seasonalHomes.unavailable')}
                </dd>
              </div>
            )}
            {plant.winterSpaceId && (
              <div>
                <dt className="text-sm font-medium text-gray-500">
                  {t('seasonalHomes.winterDisplayLabel')}
                </dt>
                <dd className="text-sm text-gray-900">
                  {spacesById.get(plant.winterSpaceId)?.name ?? t('seasonalHomes.unavailable')}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-sm font-medium text-gray-500">{t('plants.detailPage.added')}</dt>
              <dd className="text-sm text-gray-900">{formatDate(plant.createdAt)}</dd>
            </div>
            {/* House rule first: it is the one line the next person must read.
                Rendered only when set — no "add a rule" placeholder. */}
            {careRuleFor(plant) && (
              <div className="col-span-full">
                <dt className="text-sm font-medium text-gray-500">{t('plants.careRule.label')}</dt>
                <dd className="mt-1 font-serif text-lg leading-snug text-ink">
                  {careRuleFor(plant)}
                </dd>
              </div>
            )}
            {/* Notes lives inside the <dl> — a <dt>/<dd> pair outside a <dl>
                fails axe's `dlitem` rule. */}
            {plant.notes && (
              <div className="col-span-full">
                <dt className="text-sm font-medium text-gray-500">{t('plants.notesLabel')}</dt>
                <dd className="mt-1 text-sm text-gray-900 whitespace-pre-wrap">{plant.notes}</dd>
              </div>
            )}
          </dl>
        </div>
      </div>

      {seasonalSuggestion && (plant.status ?? 'active') === 'active' && (
        <Alert variant="info" title={t('seasonalHomes.suggestionTitle')}>
          <p>
            {t('seasonalHomes.suggestionDescription', {
              season: t(`seasonalHomes.${seasonalSuggestion.season}`),
              space: seasonalSuggestion.targetSpace.name,
            })}
          </p>
          <Button
            size="sm"
            className="mt-3"
            isLoading={seasonalMoveMutation.isPending}
            onClick={() => seasonalMoveMutation.mutate(seasonalSuggestion.targetSpace.id)}
            leftIcon={<ArrowsRightLeftIcon className="h-4 w-4" aria-hidden="true" />}
          >
            {t('seasonalHomes.moveAction', { space: seasonalSuggestion.targetSpace.name })}
          </Button>
        </Alert>
      )}

      {hasSeasonalHomes && householdLoaded && !household?.location && (
        <Alert variant="info" title={t('seasonalHomes.locationTitle')}>
          <p>{t('seasonalHomes.locationDescription')}</p>
          <Link
            to="/household"
            className="mt-2 inline-flex min-h-touch items-center font-medium underline"
          >
            {t('seasonalHomes.locationAction')}
          </Link>
        </Alert>
      )}

      {/* Pet toxicity, on its own read. This page used to show toxicity only
          inside CareGuideCard, so a failed or slow `/species/:id/guide` fetch
          removed the warning with no trace — the same silence as "this species
          has no guide". A fact this page's own copy calls dangerous to miss
          does not ride on the fetch for long-form prose. PetToxicityNote
          states "couldn't check" and "unknown" as their own outcomes, so
          neither can resemble confirmed-safe. See ADR 0010. */}
      <PetToxicityNote perenualSpeciesId={plant.perenualSpeciesId ?? null} context="owned" />

      {(plant.status ?? 'active') === 'active' && (
        <PlacementFitCard
          space={plant.spaceId ? spacesById.get(plant.spaceId) : undefined}
          species={plant.species}
          perenualSpeciesId={plant.perenualSpeciesId}
        />
      )}

      {/* Curated care guidance — only renders if plant.species matches a known entry */}
      <CareGuidanceCard species={plant.species} plantName={plant.name} />

      <CareGuidePageLink species={plant.species} name={plant.name} />

      {/* When neither the curated guide nor a Perenual match exists, both the
          care guide and suggested schedule are hidden. Say so honestly rather
          than leaving an unexplained blank where care guidance would be. */}
      {!plant.perenualSpeciesId && !findCareGuide(plant.species) && <NoCareDataNotice />}

      {/* Propagation lineage — parent link + cuttings (renders nothing when
          the plant has no lineage at all) */}
      <PlantLineageCard lineage={plant.lineage} />

      {/* Tasks. `id="care"` is the fragment a single-task reminder links to. */}
      <Card id="care">
        <CardHeader
          title={t('plants.detailPage.careTasksTitle')}
          description={
            (plant.status ?? 'active') === 'active'
              ? t('plants.detailPage.careTasksDescription')
              : t('plants.archive.tasksPausedDescription')
          }
          action={
            (plant.status ?? 'active') === 'active' ? (
              <Button
                size="sm"
                onClick={() => setShowAddTask(true)}
                leftIcon={<PlusIcon className="h-4 w-4" aria-hidden="true" />}
              >
                {t('tasks.addTask')}
              </Button>
            ) : undefined
          }
        />

        {plant.upcomingTasks.length === 0 ? (
          <EmptyState
            title={t('plants.detailPage.noTasksTitle')}
            description={t('plants.detailPage.noTasksDescription')}
            action={
              (plant.status ?? 'active') === 'active' ? (
                <Button onClick={() => setShowAddTask(true)}>
                  {t('plants.detailPage.addFirstTask')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-primary-100/60 -mx-6 -mb-6">
            {plant.upcomingTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                completions={plant.recentCompletions}
                onComplete={() => doneOrUndo(task)}
                isPending={deferred.pending.has(task.id)}
                onSnooze={(days) =>
                  snoozeTaskMutation.mutate({
                    taskId: task.id,
                    days,
                    expectedNextDue: task.nextDue,
                  })
                }
                onEdit={() => setEditingTask(task)}
                latitude={household?.location?.lat}
                isSnoozing={snoozeTaskMutation.isPending}
                isReadOnly={(plant.status ?? 'active') !== 'active'}
                drift={scheduleDrift?.tasks.find((reading) => reading.taskId === task.id)}
                onMatchSchedule={() => matchScheduleMutation.mutate(task.id)}
                isMatchingSchedule={
                  matchScheduleMutation.isPending && matchScheduleMutation.variables === task.id
                }
              />
            ))}
          </ul>
        )}
      </Card>

      <CareReportCard plant={plant} />

      {plant.perenualSpeciesId && <CareGuideCard perenualSpeciesId={plant.perenualSpeciesId} />}

      {/* Care history */}
      <Card>
        <CardHeader
          title={t('plants.detailPage.careHistoryTitle')}
          description={t('plants.detailPage.careHistoryDescription')}
        />

        {/* Who last watered this — the household question the app could
            already answer and never did (ADR 0016). Read off the plant
            payload's own `recentCompletions`, so it costs no extra request
            and inherits this page's existing error state: if the plant read
            failed we are on the error branch above, never here claiming
            nobody has watered it. */}
        <p className="mb-4 text-sm text-gray-700" data-testid="last-watered">
          {lastWatered
            ? t('plants.lastWateredBy', {
                when: formatRelativeDay(lastWatered.completedAt),
                name: lastWatered.completedByName,
              })
            : lastWateredAt
              ? t('plants.lastWateredOn', { when: formatRelativeDay(lastWateredAt) })
              : t('plants.noWateringYet')}
        </p>

        {plant.recentCompletions.length === 0 ? (
          <p className="text-sm text-gray-500">{t('plants.detailPage.noCareHistory')}</p>
        ) : (
          <ul className="space-y-3">
            {plant.recentCompletions.map((completion) => (
              <li key={completion.id} className="flex items-center gap-3 text-sm">
                <span className="inline-flex items-center justify-center h-8 w-8 rounded-full bg-primary-100">
                  <CheckIcon className="h-4 w-4 text-primary-700" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-gray-900">
                    <Trans
                      i18nKey="activity.taskCompleted"
                      values={{
                        actor: completion.completedByName,
                        task: completedTaskName(t, completion.taskType),
                      }}
                      components={{ b: <span className="font-medium" /> }}
                    />
                  </p>
                  <p className="text-gray-500">{formatDate(completion.completedAt)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Modals */}
      <AddTaskModal plantId={plantId!} isOpen={showAddTask} onClose={() => setShowAddTask(false)} />

      <ShareCuttingDialog
        plantId={plant.id}
        isOpen={showShare}
        onClose={() => setShowShare(false)}
      />

      <LeafHealthCard
        plantId={plant.id}
        isOpen={showLeafHealth}
        onClose={() => setShowLeafHealth(false)}
      />

      {careRuleGate.dialog}

      <EditPlantModal
        plant={plant}
        isOpen={showEditPlant}
        onClose={() => setShowEditPlant(false)}
      />

      <MovePlantsDialog plant={plant} isOpen={showMove} onClose={() => setShowMove(false)} />

      {editingTask && (
        <EditTaskModal task={editingTask} isOpen={true} onClose={() => setEditingTask(null)} />
      )}

      <RemovePlantDialog
        isOpen={showRemove}
        plantName={plant.name}
        passportTo={`/plants/${plant.id}/passport`}
        isLoading={statusMutation.isPending || deleteMutation.isPending}
        onClose={() => setShowRemove(false)}
        onArchive={() => statusMutation.mutate('archived')}
        onDied={() => statusMutation.mutate('died')}
        onGaveAway={() => statusMutation.mutate('gave_away')}
        onDelete={() => {
          // Deleting (into the trash) gets a second, explicit confirm.
          setShowRemove(false);
          setShowDeleteConfirm(true);
        }}
      />

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={() => deleteMutation.mutate()}
        title={t('trash.plantConfirmTitle')}
        message={t('trash.plantConfirmMessage', { name: plant.name, days: TRASH_RETENTION_DAYS })}
        confirmLabel={t('trash.moveToTrash')}
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
}

interface TaskRowProps {
  task: Task;
  completions: import('@/services/plantService').TaskCompletion[];
  onComplete: () => void;
  /** Inside its Undo window: the Done button is Undo. */
  isPending: boolean;
  onSnooze: (days: number) => void;
  onEdit: () => void;
  isSnoozing: boolean;
  isReadOnly: boolean;
  /** Household latitude, for the seasonal-cadence chip. Null/undefined when the
   *  household has no location — the chip says so rather than assuming one. */
  latitude: number | null | undefined;
  /** Schedule-drift reading for this task; undefined until loaded / not in plan. */
  drift?: ScheduleDrift;
  onMatchSchedule: () => void;
  isMatchingSchedule: boolean;
}

/** `labelKey` is a catalog key. */
const SNOOZE_OPTIONS: ReadonlyArray<{ days: number; labelKey: string }> = [
  { labelKey: 'plants.detailPage.snooze.oneDay', days: 1 },
  { labelKey: 'plants.detailPage.snooze.threeDays', days: 3 },
  { labelKey: 'plants.detailPage.snooze.oneWeek', days: 7 },
  { labelKey: 'plants.detailPage.snooze.skipCycle', days: 0 }, // resolved at click time using task.frequency
];

function snoozeOptionLabel(
  opt: (typeof SNOOZE_OPTIONS)[number],
  t: ReturnType<typeof useTranslation>['t']
): string {
  return t(opt.labelKey);
}

function TaskRow({
  task,
  completions,
  onComplete,
  isPending,
  onSnooze,
  onEdit,
  isSnoozing,
  isReadOnly,
  latitude,
  drift,
  onMatchSchedule,
  isMatchingSchedule,
}: TaskRowProps) {
  const { t } = useTranslation();
  // `completions` is `plant.recentCompletions` — capped at
  // RECENT_COMPLETIONS_LIMIT rows across ALL of this plant's tasks, so the
  // reading may be a floor rather than a count. streakLabel renders the
  // difference; don't collapse it back to a number here.
  const streakReading = computeStreak(task, completions);
  const streakText = streakLabel(task, streakReading, t);
  const style = taskTypeStyle(task.type);
  const { Icon } = style;
  // What the schedule will actually advance by on the next completion.
  const intervalInForce = resolveCadence(
    task.frequency,
    task.seasonalCadences,
    hemisphereForLatitude(latitude)
  ).frequency;

  return (
    <li className="px-4 py-4 hover:bg-parchment/60 sm:px-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3 sm:items-center sm:gap-4">
          <span
            className={clsx(
              'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1',
              style.chip
            )}
          >
            <Icon className={clsx('h-5 w-5', style.iconColor)} aria-hidden="true" />
            {task.customType ||
              t(`tasks.types.${task.type}`, taskTypeLabels[task.type] ?? task.type)}
          </span>
          <div className="min-w-0">
            {/* The interval IN FORCE, not the base `frequency`: on a task with
                a seasonal profile those differ, and the row is where a
                household would read the wrong one. Same JSX shape as before —
                one expression between two text nodes — so the interval reads as
                a single normalised string. The chip underneath names the season
                and when it changes. */}
            <p className="text-sm text-gray-900">
              {t('plants.detailPage.everyDays', { count: intervalInForce })}
            </p>
            <SeasonalCadenceBadge task={task} latitude={latitude} />
            {isReadOnly ? (
              <p className="text-xs font-medium text-amber-800">
                {t('plants.archive.tasksPaused')}
              </p>
            ) : (
              <p
                className={clsx(
                  'text-xs',
                  isOverdue(task.nextDue) ? 'text-accent-700 font-medium' : 'text-gray-600'
                )}
              >
                {t('plants.detail.taskDue', { date: formatDate(task.nextDue) })}
                {task.lastCompleted &&
                  ` • ${t('plants.detailPage.lastDone', { date: formatDate(task.lastCompleted) })}`}
              </p>
            )}
            {streakText && (
              <p className="text-xs text-primary-700 font-medium mt-0.5">🌱 {streakText}</p>
            )}
            {!isReadOnly && (
              <ScheduleDriftHint
                drift={drift}
                onMatch={onMatchSchedule}
                isMatching={isMatchingSchedule}
              />
            )}
          </div>
        </div>
        {!isReadOnly && (
          <div className="grid grid-cols-3 gap-2 sm:flex sm:items-center large-text:grid-cols-1">
            <SnoozeMenu
              isSnoozing={isSnoozing}
              onPick={(days) => {
                // "Skip cycle" sentinel — bump by one full frequency.
                onSnooze(days === 0 ? task.frequency : days);
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              className="w-full sm:w-auto"
              onClick={onEdit}
              leftIcon={<PencilIcon className="h-4 w-4" aria-hidden="true" />}
              aria-label={t('tasks.modal.editTitle')}
            >
              {t('common.edit')}
            </Button>
            <Button
              size="sm"
              variant={isPending ? 'secondary' : 'primary'}
              className="w-full sm:w-auto"
              onClick={onComplete}
              aria-label={isPending ? t('plants.list.undo') : undefined}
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
        )}
      </div>
    </li>
  );
}

interface SnoozeMenuProps {
  isSnoozing: boolean;
  onPick: (days: number) => void;
}

/**
 * Pop-down menu of snooze durations. Native `<details>`/`<summary>` keeps
 * keyboard semantics correct without pulling a heavier popover library, and
 * collapses on outside click via the browser's own `toggle` event handling.
 */
function SnoozeMenu({ isSnoozing, onPick }: SnoozeMenuProps) {
  const { t } = useTranslation();
  // In the iOS app the durations open as an action sheet (a popover at the
  // button on iPad); closing it any way but a duration snoozes nothing.
  const openNatively = (event: MouseEvent<HTMLElement>) => {
    if (!hasNativePresent()) return;
    event.preventDefault();
    if (isSnoozing) return;
    const from = event.currentTarget;
    const options = SNOOZE_OPTIONS.map((opt) => ({
      id: `snooze-${opt.days}`,
      title: snoozeOptionLabel(opt, t),
    }));
    void import('@/services/nativePresent')
      .then(({ chooseFromMenu }) =>
        chooseFromMenu({ title: t('tasks.snooze'), options, cancel: t('common.cancel'), from })
      )
      .then((id) => {
        const chosen = SNOOZE_OPTIONS.find((opt) => `snooze-${opt.days}` === id);
        if (chosen) onPick(chosen.days);
      })
      .catch(() => undefined);
  };
  return (
    <details className="relative min-w-0">
      <summary
        onClick={openNatively}
        className={clsx(
          'list-none inline-flex w-full items-center justify-center gap-1 px-3 py-2 text-sm font-medium rounded-md min-h-touch min-w-touch cursor-pointer sm:w-auto',
          'bg-paper text-gray-700 border border-primary-200/70 hover:bg-primary-50',
          'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2',
          isSnoozing && 'opacity-50 cursor-wait'
        )}
        aria-label={t('plants.detailPage.snoozeTask')}
      >
        <ClockIcon className="h-4 w-4" aria-hidden="true" />
        {t('tasks.snooze')}
      </summary>
      <ul className="absolute right-0 z-10 mt-1 w-44 max-w-[calc(100vw-2rem)] rounded-md bg-paper shadow-lg ring-1 ring-primary-100/80 py-1 large-text:static large-text:w-full large-text:max-w-none">
        {SNOOZE_OPTIONS.map((opt) => (
          <li key={opt.days}>
            <button
              type="button"
              className="flex min-h-touch w-full items-center px-3 py-2 text-sm text-gray-700 hover:bg-parchment/60 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
              onClick={(e) => {
                onPick(opt.days);
                // Close the details popover after clicking.
                (e.currentTarget.closest('details') as HTMLDetailsElement).open = false;
              }}
            >
              {snoozeOptionLabel(opt, t)}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * A link to our own cited `/care/<slug>` guide when the plant's species (or,
 * with no species, its name) is one of the guides. careGuideAliases.ts
 * decides the match and answers null when unsure, so a plant with no guide
 * shows nothing here.
 *
 * English only: the guides are written in English (docs/i18n.md), so on a
 * Spanish screen the guide's name in the link and the page behind it would
 * both be English.
 */
function CareGuidePageLink({ species, name }: { species: string | null; name: string }) {
  const { t, i18n } = useTranslation();
  const english = (i18n.resolvedLanguage ?? i18n.language ?? 'en').startsWith('en');
  if (!english) return null;
  const guide = careGuideForPlant({ species, name });
  if (!guide) return null;
  return (
    <p>
      <Link
        to={`/care/${guide.slug}`}
        className="inline-flex min-h-touch items-center font-medium text-primary-700 underline hover:text-primary-800"
      >
        {t('plantSafetyPage.careGuideLink', { name: guide.commonName })}
      </Link>
    </p>
  );
}
