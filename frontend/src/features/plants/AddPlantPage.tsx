import { useState, useMemo } from 'react';
import { playHaptic } from '@/services/nativeHaptics';
import { useNavigate, useLocation, Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import clsx from 'clsx';
import { isAxiosError } from 'axios';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ArrowLeftIcon, SparklesIcon, CameraIcon } from '@heroicons/react/24/outline';
import {
  plantService,
  identifyBudgetExhaustedFromError,
  identifyNotIncludedIn,
  type IdentificationSuggestion,
  type IdentifyBudgetExhausted,
} from '@/services/plantService';
import { suggestTaskTemplate, taskService } from '@/services/taskService';
import { speciesService } from '@/services/speciesService';
import { track } from '@/services/analytics';
import { trackGoogleConversion } from '@/services/googleAnalytics';
import { getErrorMessage } from '@/services/api';
import { failFastSave, saveErrorMessage } from '@/services/failFastSave';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { Card } from '@/components/Card';
import { Alert } from '@/components/Alert';
import { TitleUnderline } from '@/components/brand/TitleUnderline';
import { SpeciesCombobox } from '@/components/SpeciesCombobox';
import { SuggestedCareCard } from './SuggestedCareCard';
import { PetToxicityNote } from './PetToxicityNote';
import { PlantNameNursery } from './PlantNameNursery';
import { SpacePicker } from './SpacePicker';
import { IdentifyTopUpCard } from '@/features/billing/IdentifyTopUpCard';
import { PlanCapPrompt } from '@/features/billing/PlanCapPrompt';
import { prepareImageForUpload } from '@/utils/image';
import { ImageMetadataError } from '@/utils/imageMetadata';
import { NativePhotoButtons } from '@/components/NativePhotoButtons';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useActiveHouseholdId } from '@/hooks/useActiveHouseholdId';
import { toast } from '@/store/toastStore';
import { taskTypeLabels } from '@/utils/taskTypeConfig';
import { isNativeApp } from '@/lib/platform';
import { useThirdPartyConsent } from '@/hooks/useThirdPartyConsent';
import { photoIdentificationOffered } from '@/services/plantIdentificationAvailability';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// The identify endpoint shares leaf-health's 256 KiB body cap. Downscaling to
// 1024px before encoding lands comfortably under that; MAX_BASE64_CHARS
// mirrors the backend schema's limit so an oversized photo fails fast with a
// clear message instead of a raw "payload too large" from the server.
const IDENTIFY_PHOTO_MAX_EDGE = 1024;
const MAX_BASE64_CHARS = 350_000;

// Rebuilt per-render from the active locale so validation messages translate.
const makeAddPlantSchema = (t: TFunction) =>
  z.object({
    name: z.string().min(1, t('validation.nameRequired')).max(100, t('validation.nameTooLong')),
    species: z.string().max(100, t('validation.speciesTooLong')).optional(),
    spaceId: z.string().optional(),
    placementNote: z.string().max(120, t('validation.locationTooLong')).optional(),
    summerSpaceId: z.string().optional(),
    winterSpaceId: z.string().optional(),
    notes: z.string().max(1000, t('validation.notesTooLong')).optional(),
    tags: z.string().max(200, t('validation.tooManyTags')).optional(),
  });

type AddPlantFormData = z.infer<ReturnType<typeof makeAddPlantSchema>>;

/**
 * Router state passed by PlantDetailPage's "Propagate cutting" action: the
 * new plant is prefilled with the parent's species and linked to it via
 * parentPlantId on submit.
 */
interface PropagationState {
  parentPlantId?: string;
  parentName?: string;
  species?: string | null;
}

async function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function AddPlantPage() {
  const { t } = useTranslation();
  useDocumentTitle(t('plants.addPlant'));
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const householdId = useActiveHouseholdId();
  // App Store review guideline 3.1.1: the iOS shell must never offer a way to
  // buy anything Apple doesn't get its cut of. Every other purchase surface in
  // the app (BillingSettings, PricingPage, GiftLandingPage) already withholds
  // its CTA behind this same check — this is the one place that didn't, because
  // the identify top-up offer is reached from a 402 mid-form rather than from a
  // billing page a native check was written with in mind.
  const native = isNativeApp();
  // Off in the iPhone app unless its build turns it on (Guideline 2.1; see
  // services/plantIdentificationAvailability.ts).
  const identifyOffered = photoIdentificationOffered();
  const addPlantSchema = useMemo(() => makeAddPlantSchema(t), [t]);
  // Propagation mode: arriving via "Propagate cutting" links the new plant
  // to its parent and prefills the species. (Router state survives normal
  // navigation; a hard refresh just degrades to a plain add — fine.)
  const propagation = (location.state ?? null) as PropagationState | null;
  const parentPlantId = propagation?.parentPlantId;
  const [error, setError] = useState<string | null>(null);
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [pickedPreview, setPickedPreview] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [suggestions, setSuggestions] = useState<IdentificationSuggestion[] | null>(null);
  /**
   * How much the server thinks the current suggestion list is worth. Null when
   * there is no list. `floor` is the server's threshold, quoted in the copy so
   * the page never states a number the backend did not apply; `low` is the
   * server's verdict on the TOP candidate.
   *
   * A server that sends neither leaves this null and the list renders as it
   * always did — the same behaviour as before this existed, rather than a
   * guess dressed up as a verdict.
   */
  const [confidence, setConfidence] = useState<{ floor: number; low: boolean } | null>(null);
  /**
   * The scientific name the user accepted from the identification list, kept
   * so `createPlant` can tell the server this species is a model's guess and
   * not something a person stated. Sent only when it still matches the species
   * being saved, so editing the field by hand drops the claim by itself.
   */
  const [identifiedSpecies, setIdentifiedSpecies] = useState<string | null>(null);
  const [identifyNotice, setIdentifyNotice] = useState<string | null>(null);
  // The 402 "allowance and credits spent" refusal, kept apart from `error`
  // so the page can offer the top-up pack (ADR 0019) at the moment of need
  // instead of a dead-end message.
  const [identifyExhausted, setIdentifyExhausted] = useState<IdentifyBudgetExhausted | null>(null);
  const [isIdentifying, setIsIdentifying] = useState(false);
  const [autoAddCareTasks, setAutoAddCareTasks] = useState(true);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    getValues,
    formState: { errors },
  } = useForm<AddPlantFormData>({
    resolver: zodResolver(addPlantSchema),
    defaultValues: {
      species: propagation?.species ?? undefined,
    },
  });

  const speciesValue = watch('species') ?? '';
  const nameValue = watch('name') ?? '';
  const spaceIdValue = watch('spaceId') ?? '';
  const summerSpaceIdValue = watch('summerSpaceId') ?? '';
  const winterSpaceIdValue = watch('winterSpaceId') ?? '';
  const [perenualSpeciesId, setPerenualSpeciesId] = useState<number | null>(null);
  const { data: taskTemplates = [] } = useQuery({
    queryKey: ['task-templates'],
    queryFn: taskService.listTemplates,
    staleTime: 60 * 60 * 1000,
  });
  const suggestedTaskTemplate = useMemo(
    () => suggestTaskTemplate(taskTemplates, speciesValue),
    [speciesValue, taskTemplates]
  );

  const acceptPhoto = async (file: File) => {
    setPickedFile(file);
    // The preview never leaves the device; only prepareImageForUpload()'s
    // output (downscaled, metadata removed) is ever sent anywhere.
    const dataUrl = await fileToBase64(file);
    setPickedPreview(dataUrl);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setSuggestions(null);
    setConfidence(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError(t('plants.photoUpload.wrongType'));
      return;
    }
    if (file.size > MAX_BYTES) {
      setError(t('plants.photoUpload.tooLarge', { max: MAX_BYTES / 1024 / 1024 }));
      return;
    }
    await acceptPhoto(file);
  };

  // The native camera and picker hand over what the phone stores (HEIC
  // included on iOS), so the extension and original-size checks above do not
  // apply: prepareImageForUpload() re-encodes what the WebView can decode,
  // downscales it, and refuses what it cannot strip.
  const handleNativePick = async (file: File) => {
    setError(null);
    setSuggestions(null);
    setConfidence(null);
    await acceptPhoto(file);
  };

  // In the apps, the photo goes to Plant.id only after a yes on this device
  // (Guideline 5.1.2(i)); "Not now" sends nothing.
  const plantIdConsent = useThirdPartyConsent('identify');

  const runIdentify = async () => {
    if (!pickedFile) return;
    setIsIdentifying(true);
    setError(null);
    setIdentifyNotice(null);
    setIdentifyExhausted(null);
    // A new identify REPLACES the previous result in every outcome. Leaving
    // the old list mounted meant an empty or failed re-identify rendered
    // "No suggestions came back" above a still-clickable "Monstera deliciosa
    // — 90% confidence" from the last run: a guess presented as current.
    setSuggestions(null);
    setConfidence(null);
    try {
      // Downscale BEFORE encoding — a raw iPhone photo (multi-MB HEIC/JPEG)
      // blows past the endpoint's body cap and the server rejects it outright.
      // This photo goes to a third party (Plant.id), so its metadata, GPS
      // included, is removed first.
      const blob = await prepareImageForUpload(pickedFile, IDENTIFY_PHOTO_MAX_EDGE);
      const dataUrl = await fileToBase64(blob);
      if (dataUrl.length > MAX_BASE64_CHARS) {
        setError(t('plants.identify.tooLarge'));
        return;
      }
      const result = await plantService.identifyPlant(dataUrl);
      if (!result.configured) {
        setIdentifyNotice(t('plants.identify.unavailable'));
        return;
      }
      if (!result.suggestions || result.suggestions.length === 0) {
        setIdentifyNotice(t('plants.identify.noSuggestions'));
      } else {
        setSuggestions(result.suggestions);
        setConfidence(
          typeof result.confidenceFloor === 'number'
            ? { floor: result.confidenceFloor, low: result.lowConfidence === true }
            : null
        );
      }
    } catch (err) {
      const exhausted = identifyBudgetExhaustedFromError(err);
      if (exhausted) {
        setIdentifyExhausted(exhausted);
        // No pack can be bought here (no household, payments paused, no price
        // configured, OR this is the iOS/Android app, which must never offer
        // an in-app purchase outside Apple's/Google's own billing — see
        // `native` above): say what happened and where the allowance comes
        // from, in the reader's language. A plan that bundles none (ADR 0042)
        // has nothing used up and no reset to promise; the apps name no pack
        // and no price (docs/mobile.md, "Store payment rules").
        if (!exhausted.topUpAvailable || native) {
          const notIncludedIn = identifyNotIncludedIn(exhausted);
          setIdentifyNotice(
            notIncludedIn
              ? t(native ? 'identifyTopUp.notIncludedInApp' : 'identifyTopUp.notIncludedNoPack', {
                  plan: notIncludedIn,
                })
              : t('identifyTopUp.exhaustedNoPack')
          );
        }
        return;
      }
      setError(
        err instanceof ImageMetadataError
          ? t('plants.photoPicker.prepareFailed')
          : getErrorMessage(err)
      );
    } finally {
      setIsIdentifying(false);
    }
  };

  const acceptSuggestion = async (s: IdentificationSuggestion) => {
    track('plant_identified');
    setValue('species', s.scientificName, { shouldValidate: true });
    if (s.commonName && !nameValue) {
      setValue('name', s.commonName, { shouldValidate: true });
    }
    setIdentifiedSpecies(s.scientificName);
    setSuggestions(null);
    setConfidence(null);
    // Best-effort: resolve the AI-identified scientific name to a Perenual
    // species id so the suggested-care card and auto-watering task kick in.
    // No Perenual match is fine — the plant just saves without enrichment.
    try {
      const result = await speciesService.search(s.scientificName);
      const exact = result.results.find(
        (r) => r.scientificName.toLowerCase() === s.scientificName.toLowerCase()
      );
      // Guard against out-of-order resolution: if the species field has
      // moved on since this search started (a later "Use" click, or a
      // manual edit), this result is stale — applying it would silently
      // overwrite a newer pick with a mismatched id.
      if (getValues('species') === s.scientificName) {
        setPerenualSpeciesId(exact?.id ?? null);
      }
    } catch {
      // Search failures shouldn't block the user from saving the plant.
    }
  };

  const mutation = useMutation({
    // Never paused offline: a save either goes out now or says it didn't
    // (services/failFastSave.ts). A paused create used to spin forever and,
    // after Cancel, still land on reconnect as a duplicate.
    ...failFastSave(async (data: AddPlantFormData) => {
      // Discriminate the first-plant activation event from subsequent adds
      // using the AUTHORITATIVE pre-create list, not just whatever happens to
      // be in cache. A deep-link or "Propagate cutting" entry to /plants/new
      // never loaded the Plants list, so reading getQueryData alone would
      // mislabel an existing user's Nth plant as their first and inflate the
      // funnel. Use the cache when warm; only the cold paths fetch. Best-effort
      // — analytics must never block plant creation.
      let wasFirstPlant = false;
      try {
        const priorPlants =
          queryClient.getQueryData<unknown[]>(['plants', householdId]) ??
          ((await queryClient.ensureQueryData({
            queryKey: ['plants', householdId],
            queryFn: () => plantService.getPlants('active'),
          })) as unknown[]);
        wasFirstPlant = priorPlants.length === 0;
      } catch {
        // Unknown (list fetch failed) → keep the safe default (false) rather
        // than risk over-counting 'first'. Analytics never blocks creation.
      }

      const tags = (data.tags ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 10);
      const plant = await plantService.createPlant({
        name: data.name,
        species: data.species || undefined,
        spaceId: data.spaceId || undefined,
        placementNote: data.placementNote || undefined,
        summerSpaceId: data.summerSpaceId || undefined,
        winterSpaceId: data.winterSpaceId || undefined,
        notes: data.notes || undefined,
        tags: tags.length > 0 ? tags : undefined,
        perenualSpeciesId: perenualSpeciesId ?? undefined,
        // Provenance: only claim "identified from a photo" while the field
        // still holds the accepted suggestion. A hand-edit since then makes
        // this stop matching, and the claim drops.
        identifiedSpecies:
          identifiedSpecies && identifiedSpecies === data.species ? identifiedSpecies : undefined,
        // Propagation mode: link the cutting to its parent.
        parentPlantId: parentPlantId || undefined,
      });
      let photoUploadFailed = false;
      if (pickedFile) {
        try {
          // Downscale client-side (max 1600px long edge, WebP ~0.8 / JPEG
          // fallback) and remove the metadata, GPS included; the original is
          // uploaded, still stripped, if the canvas pipeline fails. The
          // presign carries the blob's type and size; the PUT must match both.
          const blob = await prepareImageForUpload(pickedFile);
          if (blob.size > MAX_BYTES) {
            throw new Error(t('plants.photoUpload.tooLarge', { max: MAX_BYTES / 1024 / 1024 }));
          }
          const contentType = blob.type;
          const { uploadUrl, imageUrl } = await plantService.getImageUploadUrl(
            plant.id,
            contentType,
            blob.size
          );
          await plantService.uploadImage(uploadUrl, blob, contentType, setUploadProgress);
          await plantService.confirmImageUpload(plant.id, imageUrl);
        } catch {
          // Plant creation already committed. Treat the photo as a recoverable
          // partial failure so submitting this form again can never create a
          // duplicate. The detail page owns the retry flow.
          photoUploadFailed = true;
        }
      }
      // Best-effort: seed the visible, user-approved species care plan. A
      // curated bundle wins because it covers the whole routine; Perenual's
      // water-only cadence remains the fallback for recognized species that
      // do not match a curated bundle.
      let tasksAdded = 0;
      let taskSetupFailed = false;
      if (autoAddCareTasks && suggestedTaskTemplate) {
        try {
          const result = await taskService.applyTemplate(plant.id, suggestedTaskTemplate.id);
          tasksAdded = result.created.length;
        } catch {
          taskSetupFailed = true;
        }
      } else if (autoAddCareTasks && perenualSpeciesId) {
        try {
          const suggestion = await speciesService.careSuggestions(perenualSpeciesId);
          if (suggestion?.wateringDays && suggestion.wateringDays > 0) {
            await taskService.createTask({
              plantId: plant.id,
              type: 'water',
              frequency: suggestion.wateringDays,
            });
            tasksAdded = 1;
          }
        } catch {
          taskSetupFailed = true;
        }
      }
      return { plant, wasFirstPlant, tasksAdded, taskSetupFailed, photoUploadFailed };
    }),
    onSuccess: ({ plant, wasFirstPlant, tasksAdded, taskSetupFailed, photoUploadFailed }) => {
      track('plant_added', { ordinal: wasFirstPlant ? 'first' : 'subsequent' });
      // GA4 `household_activated`: the first plant is the product's activation
      // step. No plant name, id or note is sent.
      if (wasFirstPlant) trackGoogleConversion({ name: 'household_activated' });
      // GA4 `first_plant_added`: once per account, as the server decided
      // (`firstPlantForAccount`), not once per screen or reload.
      if (plant.firstPlantForAccount === true) {
        trackGoogleConversion({ name: 'first_plant_added', method: 'full_form' });
      }
      playHaptic('added');
      queryClient.invalidateQueries({ queryKey: ['plants', householdId] });
      queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
      toast.success(
        tasksAdded > 0
          ? t('plants.addedWithTasks', { name: plant.name, count: tasksAdded })
          : t('plants.addedToast', { name: plant.name })
      );
      if (taskSetupFailed) {
        toast.info(t('plants.tasksSetupFailedToast'));
      }
      if (photoUploadFailed) {
        toast.info(t('plants.photoRecovery.toast'));
      }
      navigate(`/plants/${plant.id}`, {
        // Do not leave a submitted Add Plant form immediately behind the
        // recovery screen: browser Back must not invite a duplicate create.
        replace: photoUploadFailed,
        state: photoUploadFailed ? { photoUploadFailed: true } : undefined,
      });
    },
    onError: (err) => {
      setError(saveErrorMessage(err));
      // A 402 here is the plant cap. Refresh the usage the cap prompt reads so
      // the refusal arrives with its way forward, not as a dead end.
      if (isAxiosError(err) && err.response?.status === 402) {
        void queryClient.invalidateQueries({ queryKey: ['subscription', householdId] });
      }
    },
  });

  const onSubmit = (data: AddPlantFormData) => {
    setError(null);
    setUploadProgress(0);
    mutation.mutate(data);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <Link
        to="/plants"
        className="inline-flex items-center text-sm text-gray-600 hover:text-gray-800 native-frame:hidden!"
      >
        <ArrowLeftIcon className="h-4 w-4 mr-1" aria-hidden="true" />
        {t('plants.backToPlants')}
      </Link>

      <div>
        <h1 className="font-serif text-3xl text-ink leading-tight tracking-tight">
          {t('plants.add.title')}
        </h1>
        <TitleUnderline className="mt-1 h-3 w-28 text-primary-600" />
        <p className="mt-1 text-sm text-gray-600">{t('plants.add.intro')}</p>
      </div>

      <PlanCapPrompt cap="plants" />

      <Card>
        {parentPlantId && (
          <Alert variant="info" className="mb-6">
            🌱{' '}
            {t('plants.propagate.banner', {
              name: propagation?.parentName ?? t('plants.title'),
            })}{' '}
            {t('plants.propagate.bannerHint')}
          </Alert>
        )}
        {error && (
          <Alert variant="error" className="mb-6">
            {error}
          </Alert>
        )}
        {identifyNotice && (
          <Alert variant="info" className="mb-6">
            {identifyNotice}
          </Alert>
        )}
        {!native && identifyExhausted?.topUpAvailable && identifyExhausted.topUp && (
          <div className="mb-6">
            <IdentifyTopUpCard
              variant="exhausted"
              available
              credits={identifyExhausted.topUp.credits}
              priceUsd={identifyExhausted.topUp.priceUsd}
              balance={identifyExhausted.credits}
              notIncludedIn={identifyNotIncludedIn(identifyExhausted)}
            />
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
          {/* Photo + identification */}
          <div className="space-y-3">
            <span className="label">{t('plants.photoLabel')}</span>
            <div className="flex items-start gap-4">
              <div className="h-32 w-32 shrink-0 overflow-hidden rounded-lg bg-parchment">
                {pickedPreview ? (
                  <img
                    src={pickedPreview}
                    alt={t('plants.add.photoPreviewAlt')}
                    width={128}
                    height={128}
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-primary-300">
                    <CameraIcon className="h-10 w-10" aria-hidden="true" />
                  </div>
                )}
              </div>
              {/* min-w-0 + w-full/max-w-full: <input type="file"> has a large
                  intrinsic min-width in Chrome, which otherwise overflows the
                  viewport on small screens and breaks tap targets. */}
              <div className="min-w-0 flex-1 space-y-2">
                {native ? (
                  <NativePhotoButtons
                    onPick={(file) => void handleNativePick(file)}
                    onError={setError}
                    disabled={mutation.isPending}
                  />
                ) : (
                  <label className="block">
                    <span className="sr-only">{t('plants.leafHealth.pickPhoto')}</span>
                    <input
                      type="file"
                      accept={ACCEPTED_TYPES.join(',')}
                      onChange={handleFilePick}
                      className="block w-full max-w-full text-sm file:mr-4 file:rounded-md file:border-0 file:bg-primary-50 file:px-4 file:py-2 file:text-sm file:font-medium file:text-primary-700 hover:file:bg-primary-100"
                    />
                  </label>
                )}
                {pickedFile && identifyOffered && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => plantIdConsent.run(() => void runIdentify())}
                    isLoading={isIdentifying}
                    leftIcon={<SparklesIcon className="h-4 w-4" aria-hidden="true" />}
                  >
                    {t('plants.identifyFromPhoto')}
                  </Button>
                )}
                {plantIdConsent.dialog}
                {mutation.isPending && pickedFile && (
                  <div
                    className="h-2 w-full overflow-hidden rounded-full bg-gray-200"
                    role="progressbar"
                    // A progressbar with no name is announced as a bare percentage.
                    aria-label={t('caretaker.page.photoUploading')}
                    aria-valuenow={Math.round(uploadProgress * 100)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-full bg-primary-500 transition-[width]"
                      style={{ width: `${Math.round(uploadProgress * 100)}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
            {suggestions && suggestions.length > 0 && (
              <div className="space-y-2">
                {/* A weak list is DEMOTED, never withheld. Every candidate is
                    still listed and every "Use" still works — filtering them
                    out would make an empty list mean both "the model wasn't
                    confident" and "identification failed". */}
                {confidence?.low && (
                  <Alert variant="warning" title={t('plants.identify.lowConfidenceTitle')}>
                    {t('plants.identify.lowConfidenceBody', {
                      percent: Math.round(suggestions[0].probability * 100),
                      floor: Math.round(confidence.floor * 100),
                    })}
                  </Alert>
                )}
                <ul
                  className={clsx(
                    'rounded-md divide-y divide-primary-100/60',
                    confidence?.low
                      ? 'border border-dashed border-gray-300 bg-gray-50/70'
                      : 'border border-primary-100/70'
                  )}
                >
                  {suggestions.map((s) => (
                    <li
                      key={s.scientificName}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div>
                        <p
                          className={clsx(
                            'text-sm',
                            confidence?.low ? 'text-gray-600' : 'font-medium text-gray-900'
                          )}
                        >
                          {s.commonName ?? s.scientificName}
                        </p>
                        <p className="text-xs italic text-gray-600">
                          {t('plants.identify.candidate', {
                            scientificName: s.scientificName,
                            percent: Math.round(s.probability * 100),
                          })}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => acceptSuggestion(s)}
                      >
                        {t('plants.identify.use')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <Input
              label={t('plants.nameLabel')}
              required
              placeholder={t('plants.add.namePlaceholder')}
              error={errors.name?.message}
              {...register('name')}
            />
            <PlantNameNursery
              species={speciesValue}
              onUseName={(name) => setValue('name', name, { shouldValidate: true })}
            />
          </div>

          <SpeciesCombobox
            value={speciesValue}
            onChange={(v) => setValue('species', v, { shouldValidate: true })}
            onPick={(entry) => {
              if (!nameValue) {
                setValue('name', entry.common, { shouldValidate: true });
              }
            }}
            onPerenualPick={setPerenualSpeciesId}
            error={errors.species?.message}
            helperText={t('plants.add.speciesHelper')}
          />

          <PetToxicityNote perenualSpeciesId={perenualSpeciesId} />

          <SuggestedCareCard
            perenualSpeciesId={perenualSpeciesId}
            showWateringTaskNotice={autoAddCareTasks && !suggestedTaskTemplate}
          />

          {suggestedTaskTemplate && (
            <div
              className="rounded-lg border border-primary-200 bg-primary-50 p-4"
              aria-label={t('plants.add.recommendedTasks')}
            >
              <label
                htmlFor="auto-add-care-tasks"
                className="flex cursor-pointer items-start gap-3"
              >
                <span className="sr-only">{t('plants.add.autoTasksLabel')}</span>
                <input
                  id="auto-add-care-tasks"
                  type="checkbox"
                  className="mt-1 h-4 w-4 rounded-sm border-primary-300 text-primary-700 focus:ring-primary-500"
                  checked={autoAddCareTasks}
                  onChange={(event) => setAutoAddCareTasks(event.target.checked)}
                />
                <span>
                  <span className="block text-sm font-semibold text-primary-900">
                    {t('plants.add.autoTasksNamed', {
                      name: suggestedTaskTemplate.name.toLowerCase(),
                    })}
                  </span>
                  <span className="mt-1 block text-xs text-primary-800">
                    {t('plants.add.autoTasksBasis', { species: speciesValue })}
                  </span>
                </span>
              </label>
              <ul className="mt-3 grid gap-2 pl-7 text-xs text-primary-900 sm:grid-cols-2">
                {suggestedTaskTemplate.tasks.map((task) => (
                  <li key={`${task.type}-${task.customType ?? ''}`}>
                    <span className="font-medium">
                      {task.customType ||
                        t(`tasks.types.${task.type}`, taskTypeLabels[task.type] ?? task.type)}
                    </span>{' '}
                    {t('tasks.seasonal.interval', { count: task.frequencyDays })}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <SpacePicker
            value={spaceIdValue}
            onChange={(spaceId) => setValue('spaceId', spaceId, { shouldValidate: true })}
            error={errors.spaceId?.message}
          />

          <Input
            label={t('spaces.placementNoteLabel')}
            placeholder={t('spaces.placementNotePlaceholder')}
            helperText={t('spaces.placementNoteSitterHint')}
            error={errors.placementNote?.message}
            {...register('placementNote')}
          />

          <fieldset className="space-y-3 rounded-lg border border-primary-100/70 bg-parchment/40 p-4">
            <legend className="px-1 text-sm font-semibold text-ink">
              {t('seasonalHomes.title')}
            </legend>
            <p className="text-sm text-gray-600">{t('seasonalHomes.description')}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <SpacePicker
                id="plant-summer-space"
                label={t('seasonalHomes.summerLabel')}
                value={summerSpaceIdValue}
                onChange={(spaceId) => setValue('summerSpaceId', spaceId, { shouldValidate: true })}
                error={errors.summerSpaceId?.message}
                allowCreate={false}
                emptyLabel={t('seasonalHomes.notSet')}
              />
              <SpacePicker
                id="plant-winter-space"
                label={t('seasonalHomes.winterLabel')}
                value={winterSpaceIdValue}
                onChange={(spaceId) => setValue('winterSpaceId', spaceId, { shouldValidate: true })}
                error={errors.winterSpaceId?.message}
                allowCreate={false}
                emptyLabel={t('seasonalHomes.notSet')}
              />
            </div>
          </fieldset>

          <Input
            label={t('plants.list.tags')}
            placeholder={t('plants.add.tagsPlaceholder')}
            helperText={t('plants.add.tagsHelper')}
            error={errors.tags?.message}
            {...register('tags')}
          />

          <div>
            <label htmlFor="notes" className="label">
              {t('plants.notesLabel')}
            </label>
            <textarea
              id="notes"
              rows={4}
              className="input"
              placeholder={t('plants.add.notesPlaceholder')}
              {...register('notes')}
            />
            {errors.notes?.message && <p className="error-message">{errors.notes.message}</p>}
          </div>

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={() => navigate('/plants')}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" isLoading={mutation.isPending}>
              {t('plants.addPlant')}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
