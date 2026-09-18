'use client';

import * as React from 'react';
import { useToast } from '@/components/ui/toast';
import type { ActionResult } from '@/lib/actions/result';

/**
 * Calls a Server Action, surfaces failures as a toast, and exposes field
 * errors for form rendering. Every action returns the same shape, so one hook
 * covers all of them (TDD 8).
 */
export function useAction<Input, Data>(run: (input: Input) => Promise<ActionResult<Data>>) {
  const { push } = useToast();
  const [pending, setPending] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});

  const call = React.useCallback(
    async (input: Input, options?: { onSuccess?: (data: Data) => void; successMessage?: string }) => {
      setPending(true);
      setFieldErrors({});
      try {
        const result = await run(input);
        if (result.ok) {
          if (options?.successMessage) push('success', options.successMessage);
          options?.onSuccess?.(result.data);
          return result.data;
        }
        setFieldErrors(result.error.fieldErrors ?? {});
        push('error', result.error.message);
        return undefined;
      } catch {
        // A rejected action promise means the request never completed --
        // a network drop or a server restart, not a domain failure.
        push('error', 'The server could not be reached. Your change was not saved.');
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [run, push],
  );

  return { call, pending, fieldErrors };
}
