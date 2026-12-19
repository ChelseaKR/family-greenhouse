import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { AddPlantPage } from '@/features/plants/AddPlantPage';
import { plantService } from '@/services/plantService';
import { speciesService, type SpeciesSearchResponse } from '@/services/speciesService';
import { taskService } from '@/services/taskService';
import { trackGoogleConversion } from '@/services/googleAnalytics';
import { grantThirdPartyConsent } from '@/hooks/useThirdPartyConsent';

vi.mock('@/services/plantService', async () => {
  const actual =
    await vi.importActual<typeof import('@/services/plantService')>('@/services/plantService');
  return {
    ...actual, // keep identifyBudgetExhaustedFromError (the real 402 parser)
    plantService: {
      identifyPlant: vi.fn(),
      getPlants: vi.fn(),
      createPlant: vi.fn(),
      getImageUploadUrl: vi.fn(),
      uploadImage: vi.fn(),
      confirmImageUpload: vi.fn(),
    },
  };
});

vi.mock('@/services/billingService', async () => {
  const actual = await vi.importActual<typeof import('@/services/billingService')>(
    '@/services/billingService'
  );
  return {
    ...actual,
    billingService: { ...actual.billingService, createTopUpCheckout: vi.fn() },
  };
});

const isAdmin = vi.fn(() => true);
vi.mock('@/hooks/useActiveHouseholdRole', () => ({
  useIsHouseholdAdmin: () => isAdmin(),
  useActiveHouseholdRole: () => (isAdmin() ? 'admin' : 'member'),
}));

vi.mock('@/services/speciesService', () => ({
  speciesService: {
    search: vi.fn(),
    detail: vi.fn(),
    detailLookup: vi.fn(),
    careSuggestions: vi.fn(),
  },
}));

vi.mock('@/services/taskService', () => ({
  taskService: {
    listTemplates: vi.fn(),
    applyTemplate: vi.fn(),
    createTask: vi.fn(),
  },
  suggestTaskTemplate: vi.fn(),
}));

// jsdom has no real image decoder, so the canvas pipeline never resolves —
// mock the module to hand the picked file through. The real pipeline
// (downscale + metadata strip) is covered by tests/unit/utils/imageMetadata.test.ts.
vi.mock('@/services/googleAnalytics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/googleAnalytics')>();
  return { ...actual, trackGoogleConversion: vi.fn() };
});

vi.mock('@/utils/image', () => ({
  prepareImageForUpload: vi.fn(async (file: Blob) => file),
}));

// Inside the shells the photo comes from the native camera or picker, not the
// file input. The plugin itself is covered by tests/unit/services/nativeCamera.test.ts.
const pickNativePhoto = vi.hoisted(() => vi.fn());
vi.mock('@/services/nativeCamera', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/nativeCamera')>()),
  pickNativePhoto,
}));

/** A promise this test can resolve on demand, to control resolution order. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/plants/new']}>
        <Routes>
          <Route path="/plants/new" element={<AddPlantPage />} />
          <Route path="/plants/:plantId" element={<DetailDestination />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function DetailDestination() {
  const location = useLocation();
  const navigate = useNavigate();
  const photoUploadFailed =
    (location.state as { photoUploadFailed?: boolean } | null)?.photoUploadFailed === true;
  return (
    <div>
      <h1>Plant detail destination</h1>
      {photoUploadFailed && <p>Photo upload recovery requested</p>}
      <button type="button" onClick={() => navigate(-1)}>
        Back in history
      </button>
    </div>
  );
}

async function pickPhotoAndIdentify() {
  const file = new File(['plant-bytes'], 'plant.jpg', { type: 'image/jpeg' });
  const input = screen.getByLabelText(/choose a photo/i);
  const user = userEvent.setup();
  await user.upload(input, file);
  fireEvent.click(await screen.findByRole('button', { name: /identify from photo/i }));
  await screen.findAllByRole('button', { name: 'Use' });
}

describe('AddPlantPage acceptSuggestion race guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(plantService.identifyPlant).mockResolvedValue({
      configured: true,
      suggestions: [
        { scientificName: 'Monstera deliciosa', commonName: 'Monstera', probability: 0.9 },
        { scientificName: 'Nephrolepis exaltata', commonName: 'Boston fern', probability: 0.8 },
      ],
    });
    vi.mocked(speciesService.careSuggestions).mockResolvedValue(null);
    vi.mocked(taskService.listTemplates).mockResolvedValue([]);
    vi.mocked(plantService.getPlants).mockResolvedValue([]);
    vi.mocked(plantService.uploadImage).mockResolvedValue(undefined);
    vi.mocked(plantService.confirmImageUpload).mockResolvedValue(undefined);
  });

  it('does not let a slower earlier pick clobber a faster later one', async () => {
    const monsteraSearch = deferred<SpeciesSearchResponse>();
    const fernSearch = deferred<SpeciesSearchResponse>();
    vi.mocked(speciesService.search).mockImplementation((query: string) => {
      if (query === 'Monstera deliciosa') return monsteraSearch.promise;
      if (query === 'Nephrolepis exaltata') return fernSearch.promise;
      return Promise.resolve({ source: 'perenual', results: [] });
    });
    vi.mocked(speciesService.detailLookup).mockImplementation((id: number) =>
      Promise.resolve({
        status: 'found',
        result: {
          id,
          commonName: id === 1 ? 'Monstera' : 'Boston fern',
          scientificName: id === 1 ? 'Monstera deliciosa' : 'Nephrolepis exaltata',
          thumbnailUrl: null,
          family: null,
          cycle: null,
          watering: null,
          sunlight: [],
          hardinessZone: null,
          indoor: true,
          edible: false,
          // Monstera (id 1) is toxic; Boston fern (id 2) is not — lets the
          // test tell which one "won" from the rendered alert alone.
          poisonousToPets: id === 1,
          defaultImageUrl: null,
        },
      })
    );

    renderPage();
    await pickPhotoAndIdentify();

    // Click "Use" on Monstera (the slower search) first.
    const [useMonstera] = screen.getAllByRole('button', { name: 'Use' });
    fireEvent.click(useMonstera);
    await waitFor(() => expect(speciesService.search).toHaveBeenCalledWith('Monstera deliciosa'));

    // Re-identify the same photo (list reappears) and pick Boston fern.
    fireEvent.click(await screen.findByRole('button', { name: /identify from photo/i }));
    await screen.findAllByRole('button', { name: 'Use' });
    const [, useFern] = screen.getAllByRole('button', { name: 'Use' });
    fireEvent.click(useFern);
    await waitFor(() => expect(speciesService.search).toHaveBeenCalledWith('Nephrolepis exaltata'));

    // The faster (later) pick resolves first and should win.
    fernSearch.resolve({
      source: 'perenual',
      results: [
        {
          id: 2,
          commonName: 'Boston fern',
          scientificName: 'Nephrolepis exaltata',
          thumbnailUrl: null,
        },
      ],
    });
    await waitFor(() => expect(speciesService.detailLookup).toHaveBeenCalledWith(2));

    // The slower (earlier) pick resolves after — it's stale and must be
    // ignored, since the species field has already moved on to the fern.
    // Give the stale resolution a chance to (wrongly) apply if the guard
    // were missing, then assert it never did.
    await act(async () => {
      monsteraSearch.resolve({
        source: 'perenual',
        results: [
          {
            id: 1,
            commonName: 'Monstera',
            scientificName: 'Monstera deliciosa',
            thumbnailUrl: null,
          },
        ],
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(speciesService.detailLookup).not.toHaveBeenCalledWith(1);
    expect(screen.queryByText('Toxic to pets')).not.toBeInTheDocument();
  });

  it('drops the previous confident suggestions when a re-identify comes back empty', async () => {
    // First run: two confident matches. Second run on the same photo: none.
    // The stale list must not survive alongside "No suggestions came back" —
    // that rendered a previous guess as if it were the current result.
    renderPage();
    await pickPhotoAndIdentify();
    expect(screen.getAllByRole('button', { name: 'Use' })).toHaveLength(2);

    vi.mocked(plantService.identifyPlant).mockResolvedValueOnce({
      configured: true,
      suggestions: [],
    });
    fireEvent.click(screen.getByRole('button', { name: /identify from photo/i }));

    expect(await screen.findByText(/No suggestions came back/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Monstera deliciosa/)).not.toBeInTheDocument();
  });

  it('drops the previous confident suggestions when a re-identify fails', async () => {
    renderPage();
    await pickPhotoAndIdentify();
    expect(screen.getAllByRole('button', { name: 'Use' })).toHaveLength(2);

    vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(new Error('Identify timed out'));
    fireEvent.click(screen.getByRole('button', { name: /identify from photo/i }));

    expect(await screen.findByText('Identify timed out')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Monstera deliciosa/)).not.toBeInTheDocument();
  });

  it('explains that photo identification is unavailable when the provider is not configured', async () => {
    vi.mocked(plantService.identifyPlant).mockResolvedValue({
      configured: false,
      suggestions: [],
    });
    renderPage();

    const user = userEvent.setup();
    const file = new File(['plant-bytes'], 'plant.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByLabelText(/choose a photo/i), file);
    await user.click(await screen.findByRole('button', { name: /identify from photo/i }));

    expect(
      await screen.findByText(
        'Photo identification is unavailable right now. You can still enter the species manually.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use' })).not.toBeInTheDocument();
    expect(screen.queryByText(/No suggestions came back/i)).not.toBeInTheDocument();
  });

  it('keeps a committed plant and routes to photo recovery without creating it twice', async () => {
    vi.mocked(plantService.createPlant).mockResolvedValue({
      id: 'plant-created',
      householdId: 'household-1',
      name: 'Saved Fern',
      species: null,
      location: null,
      spaceId: null,
      placementNote: null,
      summerSpaceId: null,
      winterSpaceId: null,
      imageUrl: null,
      notes: null,
      status: 'active',
      statusChangedAt: null,
      tags: [],
      perenualSpeciesId: null,
      parentPlantId: null,
      createdAt: '2026-04-25T00:00:00.000Z',
      createdBy: 'user-1',
      updatedAt: '2026-04-25T00:00:00.000Z',
    });
    vi.mocked(plantService.getImageUploadUrl).mockResolvedValue({
      uploadUrl: 'https://uploads.example/photo',
      imageUrl: 'https://images.example/photo.jpg',
    });
    vi.mocked(plantService.uploadImage).mockRejectedValueOnce(new Error('Upload unavailable'));
    const user = userEvent.setup();
    renderPage();

    await user.upload(
      screen.getByLabelText(/choose a photo/i),
      new File(['plant-photo'], 'fern.jpg', { type: 'image/jpeg' })
    );
    await user.type(screen.getByLabelText(/plant name/i), 'Saved Fern');
    await user.click(screen.getByRole('button', { name: /add plant/i }));

    expect(await screen.findByRole('heading', { name: 'Plant detail destination' })).toBeVisible();
    expect(screen.getByText('Photo upload recovery requested')).toBeVisible();
    expect(plantService.createPlant).toHaveBeenCalledTimes(1);
    // The presign declared the size of the file that was about to be sent.
    expect(vi.mocked(plantService.getImageUploadUrl).mock.calls[0][2]).toBe('plant-photo'.length);
    expect(plantService.confirmImageUpload).not.toHaveBeenCalled();

    // The failed upload navigation replaces the submitted form. Going Back
    // cannot expose it for a duplicate resubmission.
    await user.click(screen.getByRole('button', { name: /back in history/i }));
    expect(screen.getByRole('heading', { name: 'Plant detail destination' })).toBeVisible();
    expect(plantService.createPlant).toHaveBeenCalledTimes(1);
  });
});

describe('AddPlantPage activation event', () => {
  const plant = {
    id: 'plant-created',
    householdId: 'household-1',
    name: 'Saved Fern',
    species: null,
    location: null,
    spaceId: null,
    placementNote: null,
    summerSpaceId: null,
    winterSpaceId: null,
    imageUrl: null,
    notes: null,
    status: 'active' as const,
    statusChangedAt: null,
    tags: [],
    perenualSpeciesId: null,
    parentPlantId: null,
    createdAt: '2026-04-25T00:00:00.000Z',
    createdBy: 'user-1',
    updatedAt: '2026-04-25T00:00:00.000Z',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(speciesService.careSuggestions).mockResolvedValue(null);
    vi.mocked(taskService.listTemplates).mockResolvedValue([]);
    vi.mocked(plantService.createPlant).mockResolvedValue(plant);
  });

  async function addPlant() {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/plant name/i), 'Saved Fern');
    await user.click(screen.getByRole('button', { name: /add plant/i }));
    await screen.findByRole('heading', { name: 'Plant detail destination' });
  }

  it('sends household_activated and first_plant_added, with no plant data, for the first plant', async () => {
    vi.mocked(plantService.getPlants).mockResolvedValue([]);
    vi.mocked(plantService.createPlant).mockResolvedValue({ ...plant, firstPlantForAccount: true });
    await addPlant();
    expect(plantService.createPlant).toHaveBeenCalledTimes(1);
    expect(vi.mocked(trackGoogleConversion).mock.calls).toEqual([
      [{ name: 'household_activated' }],
      [{ name: 'first_plant_added', method: 'full_form' }],
    ]);
  });

  it('sends nothing for a later plant (negative control: the household already had one)', async () => {
    vi.mocked(plantService.getPlants).mockResolvedValue([plant]);
    await addPlant();
    // The sabotage applied: the page did create a plant, it just was not the first.
    expect(plantService.createPlant).toHaveBeenCalledTimes(1);
    expect(plantService.getPlants).toHaveBeenCalled();
    expect(trackGoogleConversion).not.toHaveBeenCalled();
  });

  it('sends no first_plant_added when the server says the account already had its first plant', async () => {
    // An empty household (a second home, say) is still activated, but the
    // account's first plant was counted already.
    vi.mocked(plantService.getPlants).mockResolvedValue([]);
    await addPlant();
    expect(plantService.createPlant).toHaveBeenCalledTimes(1);
    expect(vi.mocked(trackGoogleConversion).mock.calls).toEqual([
      [{ name: 'household_activated' }],
    ]);
  });
});

/** The 402 POST /plants/identify answers once allowance and credits are spent. */
function budgetExhausted(details: Record<string, unknown>) {
  return Object.assign(new Error('Request failed with status code 402'), {
    isAxiosError: true,
    response: {
      status: 402,
      data: {
        message: 'Your Seedling plan is limited to 1 plant identification per month.',
        details: { code: 'IDENTIFY_BUDGET_EXHAUSTED', ...details },
      },
    },
  });
}

describe('AddPlantPage identification top-up (ADR 0019)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
    vi.mocked(speciesService.careSuggestions).mockResolvedValue(null);
    vi.mocked(taskService.listTemplates).mockResolvedValue([]);
    vi.mocked(plantService.getPlants).mockResolvedValue([]);
  });

  async function pickPhotoAndTryIdentify() {
    const file = new File(['plant-bytes'], 'plant.jpg', { type: 'image/jpeg' });
    const user = userEvent.setup();
    await user.upload(screen.getByLabelText(/choose a photo/i), file);
    fireEvent.click(await screen.findByRole('button', { name: /identify from photo/i }));
  }

  it('offers the pack at the moment of need when the 402 says it can be bought', async () => {
    vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
      budgetExhausted({
        topUpAvailable: true,
        credits: { remaining: 0, expiresAt: null },
        topUp: { credits: 20, priceUsd: 1.99 },
      })
    );
    renderPage();
    await pickPhotoAndTryIdentify();

    expect(await screen.findByTestId('identify-top-up-card')).toBeInTheDocument();
    expect(screen.getByText("This month's identifications are used up")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buy 20 for $1.99' })).toBeInTheDocument();
    expect(screen.getByText('No identification credits left')).toBeInTheDocument();
    // The raw server message is not shown as a generic failure on top.
    expect(screen.queryByText(/Seedling plan is limited to/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use' })).not.toBeInTheDocument();
  });

  it('tells a member the purchase is admin-only rather than hiding the pack', async () => {
    isAdmin.mockReturnValue(false);
    vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
      budgetExhausted({
        topUpAvailable: true,
        credits: { remaining: 0, expiresAt: null },
        topUp: { credits: 20, priceUsd: 1.99 },
      })
    );
    renderPage();
    await pickPhotoAndTryIdentify();

    expect(await screen.findByTestId('identify-top-up-card')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Buy 20/ })).not.toBeInTheDocument();
    expect(
      screen.getByText('Only a household admin can buy identification packs.')
    ).toBeInTheDocument();
  });

  it('explains the exhausted allowance without an offer when no pack can be bought here', async () => {
    vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
      budgetExhausted({ topUpAvailable: false, credits: null, topUp: null })
    );
    renderPage();
    await pickPhotoAndTryIdentify();

    expect(
      await screen.findByText(/This month's plant identifications are used up/)
    ).toBeInTheDocument();
    expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Buy/ })).not.toBeInTheDocument();
  });

  describe('a plan with no bundled identifications (Garden, ADR 0042)', () => {
    const GARDEN = { allowance: 0, planName: 'Garden' };
    const PACK = {
      topUpAvailable: true,
      credits: { remaining: 0, expiresAt: null },
      topUp: { credits: 20, priceUsd: 1.99 },
    };

    it('says identification is not included, with the catalog price and the buy button', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({ ...GARDEN, ...PACK })
      );
      renderPage();
      await pickPhotoAndTryIdentify();

      expect(await screen.findByTestId('identify-top-up-card')).toBeInTheDocument();
      expect(screen.getByText('Plant identification is sold separately')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Identification is sold as a 20-identification pack for $1.99; it is not included in Garden.'
        )
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Buy 20 for $1.99' })).toBeInTheDocument();
      // Old copy, each line of it false for an allowance of 0.
      expect(screen.queryByText(/used up/)).not.toBeInTheDocument();
      expect(screen.queryByText(/resets/)).not.toBeInTheDocument();
      expect(screen.queryByText(/monthly (identification )?allowance/)).not.toBeInTheDocument();
    });

    it('takes its price from the refusal rather than from the copy', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({ ...GARDEN, ...PACK, topUp: { credits: 25, priceUsd: 2.49 } })
      );
      renderPage();
      await pickPhotoAndTryIdentify();
      expect(
        await screen.findByText(
          'Identification is sold as a 25-identification pack for $2.49; it is not included in Garden.'
        )
      ).toBeInTheDocument();
    });

    it('still tells a Garden household whose pack is spent, with the balance', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({ ...GARDEN, ...PACK })
      );
      renderPage();
      await pickPhotoAndTryIdentify();
      expect(await screen.findByText('No identification credits left')).toBeInTheDocument();
      expect(screen.getByText('Plant identification is sold separately')).toBeInTheDocument();
    });

    it('offers no pack and no reset when none can be bought on the website', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({ ...GARDEN, topUpAvailable: false, credits: null, topUp: null })
      );
      renderPage();
      await pickPhotoAndTryIdentify();

      expect(
        await screen.findByText(
          "Plant identification isn't included in Garden, and identification packs aren't available right now. You can still enter the species yourself."
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/resets/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
    });

    it('lets a Garden household with credits left identify, with no refusal copy', async () => {
      vi.mocked(plantService.identifyPlant).mockResolvedValueOnce({
        configured: true,
        suggestions: [
          { scientificName: 'Monstera deliciosa', commonName: 'Monstera', probability: 0.9 },
        ],
        usage: {
          used: 0,
          allowance: 0,
          meteringEnabled: true,
          source: 'credit',
          credits: { remaining: 12, expiresAt: null },
        },
      } as never);
      renderPage();
      await pickPhotoAndTryIdentify();

      expect(await screen.findByRole('button', { name: 'Use' })).toBeInTheDocument();
      expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
      expect(screen.queryByText(/used up|resets|not included|isn't included/)).toBeNull();
    });
  });

  describe('a plan with a monthly allowance still resets (Seedling)', () => {
    const SEEDLING = { allowance: 1, planName: 'Seedling' };

    it('reads the reset message when no pack can be bought', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({ ...SEEDLING, topUpAvailable: false, credits: null, topUp: null })
      );
      renderPage();
      await pickPhotoAndTryIdentify();
      expect(
        await screen.findByText(
          "This month's plant identifications are used up. Your allowance resets at the start of next month."
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/not included|isn't included/)).toBeNull();
    });

    it('reads the reset in the pack card too', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({
          ...SEEDLING,
          topUpAvailable: true,
          credits: { remaining: 0, expiresAt: null },
          topUp: { credits: 20, priceUsd: 1.99 },
        })
      );
      renderPage();
      await pickPhotoAndTryIdentify();
      expect(
        await screen.findByText("This month's identifications are used up")
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Your allowance resets at the start of next month/)
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Buy 20 for $1.99' })).toBeInTheDocument();
      expect(screen.queryByText(/not included|isn't included/)).toBeNull();
    });

    it("keeps today's reset copy against a backend that does not send the allowance", async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({ topUpAvailable: false, credits: null, topUp: null })
      );
      renderPage();
      await pickPhotoAndTryIdentify();
      expect(await screen.findByText(/Your allowance resets/)).toBeInTheDocument();
    });
  });

  describe('inside the native (Capacitor) shells', () => {
    beforeEach(() => {
      // Simulate the global the Capacitor bridge injects (lib/platform.ts
      // reads it instead of importing @capacitor/core) — same pattern as
      // BillingSettings.test.tsx's native-shell suite.
      (window as unknown as { Capacitor?: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
      };
      // The suite exercises an iPhone build that offers identification; the
      // default build hides it (the describe block after this one).
      vi.stubEnv('VITE_IOS_PLANT_IDENTIFICATION', 'true');
      // The Plant.id permission (Guideline 5.1.2(i)) is its own test below;
      // the rest of this suite starts from a device that already said yes.
      grantThirdPartyConsent('identify');
    });

    afterEach(() => {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
      vi.unstubAllEnvs();
      localStorage.clear();
    });

    async function pickNativePhotoAndTryIdentify(source: 'camera' | 'library' = 'library') {
      pickNativePhoto.mockResolvedValueOnce(
        new File(['plant-bytes'], 'plant-photo.jpg', { type: 'image/jpeg' })
      );
      const user = userEvent.setup();
      await user.click(
        screen.getByRole('button', { name: source === 'camera' ? 'Take photo' : 'Choose photo' })
      );
      fireEvent.click(await screen.findByRole('button', { name: /identify from photo/i }));
    }

    it('asks before sending the photo to Plant.id, and "Not now" sends nothing (Guideline 5.1.2(i))', async () => {
      localStorage.clear();
      vi.mocked(plantService.identifyPlant).mockResolvedValue({
        configured: true,
        suggestions: [],
      } as never);
      renderPage();
      await pickNativePhotoAndTryIdentify();

      expect(await screen.findByRole('dialog')).toHaveTextContent('Send this photo to Plant.id?');
      fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(plantService.identifyPlant).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: /identify from photo/i }));
      fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
      await waitFor(() => expect(plantService.identifyPlant).toHaveBeenCalledTimes(1));
    });

    it('offers the camera and the photo picker in place of the file input', async () => {
      vi.mocked(plantService.identifyPlant).mockResolvedValueOnce({
        configured: true,
        suggestions: [],
      } as never);
      renderPage();
      expect(await screen.findByRole('button', { name: 'Take photo' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Choose photo' })).toBeInTheDocument();
      expect(document.querySelector('input[type="file"]')).toBeNull();

      await pickNativePhotoAndTryIdentify('camera');
      expect(pickNativePhoto).toHaveBeenCalledWith('camera');
      await waitFor(() => expect(plantService.identifyPlant).toHaveBeenCalledTimes(1));
    });

    it('tells Garden identification is not included, with no price, pack or reset (Guideline 3.1.1)', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({
          allowance: 0,
          planName: 'Garden',
          topUpAvailable: true,
          credits: { remaining: 0, expiresAt: null },
          topUp: { credits: 20, priceUsd: 1.99 },
        })
      );
      renderPage();
      await pickNativePhotoAndTryIdentify();

      expect(
        await screen.findByText(
          "Plant identification isn't included in Garden. You can still enter the species yourself."
        )
      ).toBeInTheDocument();
      expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Buy/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/\$1\.99|pack|resets|used up/)).toBeNull();
    });

    it('still reads a Seedling household the reset, with no purchase', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({
          allowance: 1,
          planName: 'Seedling',
          topUpAvailable: true,
          credits: { remaining: 0, expiresAt: null },
          topUp: { credits: 20, priceUsd: 1.99 },
        })
      );
      renderPage();
      await pickNativePhotoAndTryIdentify();

      expect(
        await screen.findByText(
          "This month's plant identifications are used up. Your allowance resets at the start of next month."
        )
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Buy/ })).not.toBeInTheDocument();
    });

    it('never offers the top-up purchase, even when the 402 says it can be bought (store payment rules)', async () => {
      vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
        budgetExhausted({
          topUpAvailable: true,
          credits: { remaining: 0, expiresAt: null },
          topUp: { credits: 20, priceUsd: 1.99 },
        })
      );
      renderPage();
      await pickNativePhotoAndTryIdentify();

      expect(
        await screen.findByText(/This month's plant identifications are used up/)
      ).toBeInTheDocument();
      expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Buy/ })).not.toBeInTheDocument();
    });
  });

  describe('Identify from photo, by platform (Guideline 2.1)', () => {
    function setPlatform(platform: 'ios' | 'android') {
      (window as unknown as { Capacitor?: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => platform,
      };
    }

    async function pickNativePhoto_() {
      pickNativePhoto.mockResolvedValueOnce(
        new File(['plant-bytes'], 'plant-photo.jpg', { type: 'image/jpeg' })
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Choose photo' }));
    }

    afterEach(() => {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
      vi.unstubAllEnvs();
      localStorage.clear();
    });

    it('is not offered in an iPhone build that does not turn it on, and nothing is sent', async () => {
      setPlatform('ios');
      renderPage();
      await pickNativePhoto_();

      // The photo is taken: the form shows it, with no identify button and no
      // Plant.id permission dialog to reach.
      await waitFor(() => expect(pickNativePhoto).toHaveBeenCalled());
      expect(await screen.findByAltText(/preview/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /identify from photo/i })).toBeNull();
      expect(screen.queryByText('Send this photo to Plant.id?')).toBeNull();
      expect(plantService.identifyPlant).not.toHaveBeenCalled();
    });

    it('is offered in an iPhone build that sets VITE_IOS_PLANT_IDENTIFICATION=true', async () => {
      setPlatform('ios');
      vi.stubEnv('VITE_IOS_PLANT_IDENTIFICATION', 'true');
      renderPage();
      await pickNativePhoto_();
      expect(
        await screen.findByRole('button', { name: /identify from photo/i })
      ).toBeInTheDocument();
    });

    it('is not turned on by any value but exactly "true"', async () => {
      setPlatform('ios');
      vi.stubEnv('VITE_IOS_PLANT_IDENTIFICATION', '1');
      renderPage();
      await pickNativePhoto_();
      expect(await screen.findByAltText(/preview/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /identify from photo/i })).toBeNull();
    });

    it('is still offered in the Android app, whatever the iPhone switch says', async () => {
      setPlatform('android');
      renderPage();
      await pickNativePhoto_();
      expect(
        await screen.findByRole('button', { name: /identify from photo/i })
      ).toBeInTheDocument();
    });
  });

  it('still surfaces an ordinary failure as before', async () => {
    vi.mocked(plantService.identifyPlant).mockRejectedValueOnce(
      Object.assign(new Error('boom'), {
        isAxiosError: true,
        response: {
          status: 502,
          // The message the API actually sends now: it says the state of the
          // world, and quotes no upstream or SDK error text.
          data: {
            message:
              'Plant identification is temporarily unavailable. Nothing was charged — please try again.',
          },
        },
      })
    );
    renderPage();
    await pickPhotoAndTryIdentify();

    expect(
      await screen.findByText(/Plant identification is temporarily unavailable/)
    ).toBeInTheDocument();
    expect(screen.queryByTestId('identify-top-up-card')).not.toBeInTheDocument();
  });
});

/**
 * Confidence floor and provenance (#344).
 *
 * A species drives watering cadence, light, and pet-toxicity advice, so a
 * weak guess presented at the same weight as a strong one is not a cosmetic
 * problem. The floor DEMOTES: every candidate stays listed and every "Use"
 * keeps working, because filtering would make an empty list mean both "not
 * confident" and "identification failed".
 */
describe('AddPlantPage identification confidence and provenance', () => {
  const weakSuggestions = [
    {
      scientificName: 'Peperomia obtusifolia',
      commonName: 'Baby rubber plant',
      probability: 0.18,
    },
    { scientificName: 'Pilea peperomioides', commonName: 'Chinese money plant', probability: 0.12 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    isAdmin.mockReturnValue(true);
    vi.mocked(speciesService.careSuggestions).mockResolvedValue(null);
    vi.mocked(speciesService.search).mockResolvedValue({ source: 'perenual', results: [] });
    vi.mocked(taskService.listTemplates).mockResolvedValue([]);
    vi.mocked(plantService.getPlants).mockResolvedValue([]);
  });

  it('warns that a below-floor match is not confident, quoting the numbers the server applied', async () => {
    vi.mocked(plantService.identifyPlant).mockResolvedValue({
      configured: true,
      suggestions: weakSuggestions,
      confidenceFloor: 0.3,
      lowConfidence: true,
    });
    renderPage();
    await pickPhotoAndIdentify();

    expect(await screen.findByText('Not a confident match')).toBeInTheDocument();
    // The percentages come from the response, not from a threshold the page
    // invented: 18% is the top candidate, 30% is the server's floor.
    expect(screen.getByText(/only 18% sure/)).toBeInTheDocument();
    expect(screen.getByText(/below the 30%/)).toBeInTheDocument();
    // …and it says why it matters, because this is what the species decides.
    expect(screen.getByText(/watering, light, and pet-safety advice/)).toBeInTheDocument();
    // Demoted, not withheld: both candidates are still offered.
    expect(screen.getAllByRole('button', { name: 'Use' })).toHaveLength(2);
    expect(screen.getByText(/Peperomia obtusifolia • 18% confidence/)).toBeInTheDocument();
  });

  it('says nothing extra when the top candidate clears the floor', async () => {
    vi.mocked(plantService.identifyPlant).mockResolvedValue({
      configured: true,
      suggestions: [
        { scientificName: 'Monstera deliciosa', commonName: 'Monstera', probability: 0.94 },
      ],
      confidenceFloor: 0.3,
      lowConfidence: false,
    });
    renderPage();
    // Waits on the positive end state (the list rendered) before asserting
    // that the warning is absent.
    await pickPhotoAndIdentify();
    expect(screen.getByText(/Monstera deliciosa • 94% confidence/)).toBeInTheDocument();
    expect(screen.queryByText('Not a confident match')).not.toBeInTheDocument();
  });

  it('does not invent a verdict when the server sends no confidence fields', async () => {
    // An older server omits both. The page must fall back to the list it
    // always rendered rather than guessing a floor of its own.
    vi.mocked(plantService.identifyPlant).mockResolvedValue({
      configured: true,
      suggestions: weakSuggestions,
    });
    renderPage();
    await pickPhotoAndIdentify();
    expect(screen.getAllByRole('button', { name: 'Use' })).toHaveLength(2);
    expect(screen.queryByText('Not a confident match')).not.toBeInTheDocument();
  });

  it('tells the server the saved species is a photo guess, and stops saying so once it is edited by hand', async () => {
    vi.mocked(plantService.identifyPlant).mockResolvedValue({
      configured: true,
      suggestions: weakSuggestions,
      confidenceFloor: 0.3,
      lowConfidence: true,
    });
    vi.mocked(plantService.createPlant).mockResolvedValue({
      id: 'plant-created',
      householdId: 'household-1',
      name: 'Baby rubber plant',
      species: 'Peperomia obtusifolia',
      location: null,
      imageUrl: null,
      notes: null,
      createdAt: '2026-04-25T00:00:00.000Z',
      createdBy: 'user-1',
      updatedAt: '2026-04-25T00:00:00.000Z',
    } as never);

    const user = userEvent.setup();
    renderPage();
    await pickPhotoAndIdentify();

    // Accepting the suggestion fills in both the species and (because the
    // name is still blank) the common name.
    fireEvent.click(screen.getAllByRole('button', { name: 'Use' })[0]);
    await waitFor(() =>
      expect(speciesService.search).toHaveBeenCalledWith('Peperomia obtusifolia')
    );

    await user.click(screen.getByRole('button', { name: /add plant/i }));
    await waitFor(() => expect(plantService.createPlant).toHaveBeenCalledTimes(1));
    expect(vi.mocked(plantService.createPlant).mock.calls[0][0]).toMatchObject({
      species: 'Peperomia obtusifolia',
      identifiedSpecies: 'Peperomia obtusifolia',
    });
  });

  it('drops the photo-guess claim when the species is corrected by hand before saving', async () => {
    vi.mocked(plantService.identifyPlant).mockResolvedValue({
      configured: true,
      suggestions: weakSuggestions,
      confidenceFloor: 0.3,
      lowConfidence: true,
    });
    vi.mocked(plantService.createPlant).mockResolvedValue({
      id: 'plant-created',
      householdId: 'household-1',
      name: 'Baby rubber plant',
      species: 'Aglaonema commutatum',
      location: null,
      imageUrl: null,
      notes: null,
      createdAt: '2026-04-25T00:00:00.000Z',
      createdBy: 'user-1',
      updatedAt: '2026-04-25T00:00:00.000Z',
    } as never);

    const user = userEvent.setup();
    renderPage();
    await pickPhotoAndIdentify();
    fireEvent.click(screen.getAllByRole('button', { name: 'Use' })[0]);
    await waitFor(() =>
      expect(speciesService.search).toHaveBeenCalledWith('Peperomia obtusifolia')
    );

    // The person looked at the plant and typed the real species. What gets
    // saved is now a stated fact, and must not be filed as a model's guess.
    const speciesField = screen.getByLabelText('Species');
    await user.clear(speciesField);
    await user.type(speciesField, 'Aglaonema commutatum');

    await user.click(screen.getByRole('button', { name: /add plant/i }));
    await waitFor(() => expect(plantService.createPlant).toHaveBeenCalledTimes(1));
    const payload = vi.mocked(plantService.createPlant).mock.calls[0][0];
    expect(payload.species).toBe('Aglaonema commutatum');
    expect(payload.identifiedSpecies).toBeUndefined();
  });
});

describe('AddPlantPage offline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(speciesService.careSuggestions).mockResolvedValue(null);
    vi.mocked(taskService.listTemplates).mockResolvedValue([]);
    vi.mocked(plantService.getPlants).mockResolvedValue([]);
    vi.mocked(plantService.createPlant).mockResolvedValue({
      id: 'plant-created',
      householdId: 'household-1',
      name: 'Saved Fern',
      species: null,
      location: null,
      imageUrl: null,
      notes: null,
      createdAt: '',
      createdBy: 'user-1',
      updatedAt: '',
    } as never);
  });
  afterEach(() => onlineManager.setOnline(true));

  it('refuses at once, keeps what was typed, and saves on a retry once online', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/plant name/i), 'Saved Fern');
    act(() => onlineManager.setOnline(false));
    await user.click(screen.getByRole('button', { name: /add plant/i }));

    expect(
      await screen.findByText("You're offline. Nothing was saved. Try again once you're connected.")
    ).toBeInTheDocument();
    // Nothing was sent, not even the first-plant lookup, and nothing spins.
    expect(plantService.createPlant).not.toHaveBeenCalled();
    expect(plantService.getPlants).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /add plant/i })).toBeEnabled();
    expect(screen.getByLabelText(/plant name/i)).toHaveValue('Saved Fern');

    // No queue: reconnecting does not create the refused plant behind the user's back.
    act(() => onlineManager.setOnline(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(plantService.createPlant).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /add plant/i }));
    await screen.findByRole('heading', { name: 'Plant detail destination' });
    expect(plantService.createPlant).toHaveBeenCalledTimes(1);
  });
});
