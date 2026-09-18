'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

/**
 * TDD 5.3 -- tab and selection state lives in the URL (?tab=timetable&class=7a)
 * so views stay linkable and browser-back behaves sensibly, without a full
 * navigation. `scroll: false` keeps the grid where the administrator left it.
 */
export function useUrlState() {
  const router = useRouter();
  const search = useSearchParams();

  const set = React.useCallback(
    (patch: Record<string, string | undefined>) => {
      const next = new URLSearchParams(search.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined || value === '') next.delete(key);
        else next.set(key, value);
      }
      router.replace(`/?${next.toString()}`, { scroll: false });
    },
    [router, search],
  );

  return { get: (key: string) => search.get(key) ?? undefined, set };
}
