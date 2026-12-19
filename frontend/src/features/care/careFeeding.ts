import type { CareFeeding, CareGuide, CareSource } from './careGuides';

/** A guide's feeding answer with its sources resolved to the guide's own citations. */
export interface ResolvedCareFeeding {
  answer: string;
  read: string;
  sources: CareSource[];
}

/**
 * The guide's feeding answer, ready to print, or undefined when there is none.
 *
 * Each URL in `feeding.sources` is looked up in the guide's own `careSources`,
 * so the page names the publisher the reader will find in "Where this care
 * advice comes from". If any URL is missing there, the whole answer is
 * withheld: an answer whose citation cannot be shown is not printed at all
 * (careFeeding.test holds every published guide to this).
 */
export function careFeeding(guide: CareGuide): ResolvedCareFeeding | undefined {
  const feeding: CareFeeding | undefined = guide.feeding;
  if (!feeding || feeding.sources.length === 0) return undefined;
  const sources: CareSource[] = [];
  for (const url of feeding.sources) {
    const source = guide.careSources.find((s) => s.url === url);
    if (!source) return undefined;
    sources.push(source);
  }
  return { answer: feeding.answer, read: feeding.read, sources };
}
