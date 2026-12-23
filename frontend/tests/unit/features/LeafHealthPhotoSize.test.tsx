import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LeafHealthCard } from '@/features/plants/LeafHealthCard';
import { prepareImageForUpload } from '@/utils/image';

vi.mock('@/utils/image', () => ({ prepareImageForUpload: vi.fn() }));

const LIMIT = 350_000; // the server's cap on the base64 text
const jpeg = (bytes: number) => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });

async function pick() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LeafHealthCard plantId="p1" isOpen onClose={() => {}} />
    </QueryClientProvider>
  );
  await userEvent.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    new File(['x'], 'leaf.jpg', { type: 'image/jpeg' })
  );
}

beforeEach(() => vi.mocked(prepareImageForUpload).mockReset());

// WebKit cannot encode WebP from a canvas, so on an iPhone the photo is a
// JPEG, and a detailed leaf at the first quality can pass the cap.
it('compresses a detailed photo further instead of refusing it', async () => {
  vi.mocked(prepareImageForUpload).mockImplementation(async (_file, _edge, quality = 0.8) =>
    jpeg(quality >= 0.8 ? 300_000 : 200_000)
  );
  await pick();
  const preview = await screen.findByRole('img');
  expect(preview.getAttribute('src')!.length).toBeLessThanOrEqual(LIMIT);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('still refuses a photo that stays too large', async () => {
  vi.mocked(prepareImageForUpload).mockResolvedValue(jpeg(400_000));
  await pick();
  expect(await screen.findByRole('alert')).toHaveTextContent(/too large/i);
});
