import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { searchSpecies, SpeciesEntry, speciesCatalog } from '@/utils/species';
import { speciesService, type PerenualSpeciesSummary } from '@/services/speciesService';

interface SpeciesComboboxProps {
  value: string;
  onChange: (value: string) => void;
  /** When the user picks a catalog entry, called with both common + scientific so the form can mirror them. */
  onPick?: (entry: SpeciesEntry) => void;
  /** When the user picks a Perenual-backed suggestion, the parent can latch
   *  the species id so it's persisted on the plant for downstream care
   *  enrichment. Static-catalog picks pass `null`. */
  onPerenualPick?: (id: number | null) => void;
  label?: string;
  error?: string;
  helperText?: string;
  placeholder?: string;
}

/** Finds the Perenual result (if any) matching `val` by scientific or common
 *  name, shared by the input's synchronous onChange check and the effect
 *  that re-checks once debounced results land. */
function matchPerenual(results: PerenualSpeciesSummary[] | undefined, val: string): number | null {
  const hit = (results ?? []).find(
    (r) =>
      r.scientificName.toLowerCase() === val.toLowerCase() ||
      r.commonName.toLowerCase() === val.toLowerCase()
  );
  return hit ? hit.id : null;
}

/**
 * iPhone and iPad WebKit (the app, Safari, and every other browser there),
 * which alone knows this property.
 *
 * Its datalist is a system menu that opens over the page on focus, and it gets
 * in the way of typing. Measured in the iPhone app in the simulator (iOS 26.5):
 * three taps on the on-screen keyboard while it was open entered no letter at
 * all (all three without it), and each change of its options could stop the
 * page from painting for seconds. So there the suggestions are a list in the
 * page instead.
 */
function datalistBlocksTyping(): boolean {
  return typeof CSS !== 'undefined' && CSS.supports?.('-webkit-touch-callout', 'none') === true;
}

/**
 * Free-text species input backed by the native <datalist> element. Browsers
 * render their own dropdown UI and handle keyboard nav + a11y. On iPhone and
 * iPad the same suggestions are an ARIA combobox list under the field (see
 * datalistBlocksTyping), shown once there is something typed.
 *
 * Suggestions come from two sources:
 *  - The static catalog (`utils/species`) — instant, offline, ~245 entries.
 *  - Perenual species search — broader coverage (10k+ species), debounced
 *    300ms, falls back to static-only if the API is disabled, errored, or
 *    over budget. We never block on the network: the static results render
 *    immediately while Perenual loads in.
 *
 * `onPick` fires whenever the typed value matches an entry exactly — useful
 * for autofilling related fields (e.g. plant name).
 */
export function SpeciesCombobox({
  value,
  onChange,
  onPick,
  onPerenualPick,
  label: labelProp,
  error,
  helperText,
  placeholder: placeholderProp,
}: SpeciesComboboxProps) {
  const { t } = useTranslation();
  const label = labelProp ?? t('plants.speciesLabel');
  const placeholder = placeholderProp ?? t('plants.speciesPlaceholder');
  const id = useId();
  const listId = `${id}-list`;
  const errorId = `${id}-error`;
  const helperId = `${id}-helper`;

  // Debounce the query that gets sent to Perenual — typeahead spam burns
  // through our daily budget without offering better suggestions.
  const [debouncedQuery, setDebouncedQuery] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(value), 300);
    return () => clearTimeout(t);
  }, [value]);

  const { data: perenual } = useQuery({
    queryKey: ['species', 'search', debouncedQuery.trim().toLowerCase()],
    queryFn: () => speciesService.search(debouncedQuery),
    enabled: debouncedQuery.trim().length >= 2,
    staleTime: 5 * 60 * 1000,
  });

  // The debounced network results only reflect the exact keystroke that was
  // typed when onChange fired — 300ms later, once Perenual actually answers,
  // nothing re-checks it against what's currently typed. Re-run the same
  // match here whenever fresh results arrive.
  //
  // Gate on `perenual` actually being loaded (not just changed): firing this
  // while a query is merely in flight would report a false `null` for a
  // value that already has a confirmed match (e.g. a plant's previously-
  // linked species, shown on mount before the first search round-trip
  // completes) — the onChange handler already covers the "unconfirmed yet"
  // case for live edits.
  useEffect(() => {
    if (!onPerenualPick || perenual === undefined) return;
    onPerenualPick(matchPerenual(perenual.results, value));
  }, [perenual, value, onPerenualPick]);

  // Local catalog suggestions are instant; Perenual layers on top, deduped by
  // scientific name to avoid showing the same plant twice.
  //
  // When the input is empty the user is browsing — show the full local
  // catalog (~245 entries) so they can scroll. While they're typing we cap
  // the merged set at 24 to keep the native dropdown snappy.
  const merged = useMemo(() => {
    const trimmed = value.trim();
    if (trimmed.length === 0) return speciesCatalog;

    const local = searchSpecies(value, 12);
    // `perenual` reflects debouncedQuery, which lags the live input by
    // 300ms — while a request for the current text is in flight (or hasn't
    // started), remote still holds the PREVIOUS query's results. Only mix
    // them in once the query that produced them matches what's now typed.
    const queryIsCurrent = debouncedQuery.trim().toLowerCase() === value.trim().toLowerCase();
    const remote: SpeciesEntry[] = queryIsCurrent
      ? (perenual?.results ?? []).map((r: PerenualSpeciesSummary) => ({
          common: r.commonName,
          scientific: r.scientificName,
        }))
      : [];
    const seen = new Set<string>();
    const out: SpeciesEntry[] = [];
    for (const entry of [...local, ...remote]) {
      const key = entry.scientific.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
      if (out.length >= 24) break;
    }
    return out;
  }, [value, perenual, debouncedQuery]);

  const [inPage] = useState(datalistBlocksTyping);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const suggestions = inPage && open && value.trim() ? merged : [];
  const listOpen = suggestions.length > 0;
  const optionId = (index: number) => `${listId}-${index}`;

  /** `picked`: the row that was chosen, when it was (two can share a species). */
  const change = (next: string, picked?: SpeciesEntry) => {
    onChange(next);
    if (onPick) {
      const isExact = (entry: SpeciesEntry) =>
        entry.scientific.toLowerCase() === next.toLowerCase() ||
        entry.common.toLowerCase() === next.toLowerCase();
      const exact =
        picked && speciesCatalog.includes(picked) ? picked : speciesCatalog.find(isExact);
      if (exact) onPick(exact);
    }
    if (onPerenualPick) {
      // Pass the id when we recognize the value, otherwise null so a
      // user backspacing away from a known species clears the link.
      // `perenual` here is almost always stale (debounced 300ms behind
      // `next`) — the effect above re-checks once fresh results land.
      onPerenualPick(matchPerenual(perenual?.results, next));
    }
  };

  const close = () => {
    setOpen(false);
    setActive(-1);
  };

  const choose = (entry: SpeciesEntry) => {
    change(entry.scientific, entry);
    close();
  };

  const moveTo = (index: number) => {
    setActive(index);
    document.getElementById(optionId(index))?.scrollIntoView?.({ block: 'nearest' });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && !listOpen) {
      setOpen(true);
    } else if (!listOpen) {
      return;
    } else if (e.key === 'ArrowDown') {
      moveTo((active + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      moveTo(active <= 0 ? suggestions.length - 1 : active - 1);
    } else if (e.key === 'Enter' && suggestions[active]) {
      choose(suggestions[active]);
    } else if (e.key === 'Escape') {
      // Closes the list only, not the dialog the field may be in.
      e.stopPropagation();
      close();
    } else {
      return;
    }
    e.preventDefault();
  };

  return (
    <div className={inPage ? 'relative' : undefined}>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input
        id={id}
        list={inPage ? undefined : listId}
        type="text"
        autoComplete="off"
        spellCheck={false}
        className={clsx('input', error && 'input-error')}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          if (inPage) {
            setOpen(true);
            setActive(-1);
          }
          change(e.target.value);
        }}
        {...(inPage && {
          role: 'combobox',
          'aria-autocomplete': 'list' as const,
          'aria-expanded': listOpen,
          'aria-controls': listOpen ? listId : undefined,
          'aria-activedescendant': suggestions[active] ? optionId(active) : undefined,
          onKeyDown: handleKeyDown,
          onBlur: close,
        })}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : helperText ? helperId : undefined}
      />
      {inPage ? (
        <>
          <p className="sr-only" role="status">
            {listOpen ? t('plants.speciesSuggestions', { count: suggestions.length }) : ''}
          </p>
          {listOpen && (
            <div
              id={listId}
              role="listbox"
              aria-label={label}
              className="absolute inset-x-0 z-10 mt-1 max-h-60 overflow-y-auto rounded-lg border border-primary-200 bg-white py-1 shadow-lg"
            >
              {suggestions.map((entry, index) => (
                // The keyboard is the input's (aria-activedescendant), so an
                // option takes no focus of its own.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                  tabIndex={-1}
                  key={`${entry.scientific}|${entry.common}`}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  className={clsx(
                    'flex min-h-touch cursor-pointer flex-col justify-center px-3 py-1.5',
                    index === active && 'bg-primary-100'
                  )}
                  // Keeps focus, and so the keyboard, in the field.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(entry)}
                >
                  <span className="text-base text-gray-900">{entry.scientific}</span>
                  <span className="text-xs text-gray-600">{entry.common}</span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <datalist id={listId}>
          {merged.map((entry) => (
            // The visible label is the scientific name (the canonical value we
            // store); the `label` attribute lets browsers like Firefox render
            // the common name beside it.
            // The catalog can hold two entries with the same scientific name
            // (e.g. "Bell pepper" / "Hot pepper" are both Capsicum annuum), so
            // the key needs the common name too to stay unique.
            <option
              key={`${entry.scientific}|${entry.common}`}
              value={entry.scientific}
              label={entry.common}
            />
          ))}
        </datalist>
      )}
      {error ? (
        <p id={errorId} className="error-message">
          {error}
        </p>
      ) : helperText ? (
        <p id={helperId} className="mt-1 text-sm text-gray-500">
          {helperText}
        </p>
      ) : null}
    </div>
  );
}
