import type { ReactNode } from 'react';
import { ChevronRightIcon } from '@heroicons/react/24/outline';
import { LoadingSpinner } from '@/components/LoadingSpinner';

/**
 * The setup screens inside the apps: a bar with text buttons and grouped
 * lists, the shapes a phone's own setup screens use. The website never
 * renders these (their callers ask `hasNativeFrame()`).
 */

/** A screen's large title, left-aligned under its bar. */
export const NATIVE_TITLE_CLASS =
  'px-4 font-serif text-4xl leading-tight tracking-tight text-ink focus:outline-hidden';

/** Stays at the top while the list scrolls, so Skip and Back always show. */
export function NativeBar({ leading, trailing }: { leading?: ReactNode; trailing?: ReactNode }) {
  return (
    // These screens have no native bar above them, so this one clears the clock.
    <div className="sticky top-0 z-10 bg-paper px-4 pt-[env(safe-area-inset-top)]">
      <div className="flex min-h-touch items-center justify-between gap-4">
        <div className="flex items-center">{leading}</div>
        <div className="flex items-center">{trailing}</div>
      </div>
    </div>
  );
}

export function NativeBarButton({
  onPress,
  disabled,
  children,
}: {
  onPress: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className="flex min-h-touch items-center rounded-lg text-[1.0625rem] text-primary-700 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500 active:bg-primary-100 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function NativeList({
  heading,
  headingId,
  headingAs: Heading = 'h2',
  children,
}: {
  heading?: string;
  headingId?: string;
  headingAs?: 'h2' | 'h3';
  children: ReactNode;
}) {
  return (
    <div>
      {heading && (
        <Heading id={headingId} className="px-4 pb-2 text-[0.9375rem] font-semibold text-gray-700">
          {heading}
        </Heading>
      )}
      <ul className="divide-y divide-primary-100/80 overflow-hidden rounded-2xl bg-white">
        {children}
      </ul>
    </div>
  );
}

interface NativeListRowProps {
  title: string;
  detail?: string;
  /** The detail's language, when it is not the page's (a Latin name). */
  detailLang?: string;
  onPress: (from: Element) => void;
  disabled?: boolean;
  isLoading?: boolean;
}

export function NativeListRow({
  title,
  detail,
  detailLang,
  onPress,
  disabled,
  isLoading,
}: NativeListRowProps) {
  return (
    <li>
      <button
        type="button"
        onClick={(event) => onPress(event.currentTarget)}
        disabled={disabled}
        aria-busy={isLoading || undefined}
        className="flex min-h-[52px] w-full items-center justify-between gap-3 px-4 py-2 text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 active:bg-primary-100"
      >
        <span className="min-w-0">
          <span className="block text-[1.0625rem] leading-snug text-gray-900">{title}</span>
          {detail && (
            <span lang={detailLang} className="block text-[0.9375rem] leading-snug text-gray-600">
              {detail}
            </span>
          )}
        </span>
        {isLoading ? (
          <LoadingSpinner size="sm" />
        ) : (
          <ChevronRightIcon
            className="h-4 w-4 shrink-0 text-gray-400"
            strokeWidth={2.5}
            aria-hidden="true"
          />
        )}
      </button>
    </li>
  );
}
