import { useEffect, useState } from 'react';

const localDay = () => new Date().toDateString();

/** How long until just after the next local midnight. */
function untilTomorrow(): number {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return Math.max(1_000, next.getTime() - now.getTime() + 50);
}

/**
 * Today's local date, as a string that changes when the day does, re-rendering
 * whoever uses it.
 *
 * "Due today" is computed while rendering. The iPhone app keeps its page alive
 * for days, and nothing re-rendered it when the date changed (a refetch that
 * brings back the same tasks does not), so a list opened last night still
 * filed this morning's work under Tomorrow. A timer covers an app left on
 * screen; the visibility check covers one that slept through midnight.
 */
export function useLocalDay(): string {
  const [day, setDay] = useState(localDay);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      setDay(localDay());
      clearTimeout(timer);
      timer = setTimeout(check, untilTomorrow());
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return day;
}
