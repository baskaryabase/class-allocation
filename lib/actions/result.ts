import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { UnauthorizedError, requireAdmin } from '@/lib/authz';

/** TDD 8 -- the single return shape of every Server Action. */
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; fieldErrors?: Record<string, string[]> } };

export const ok = <T>(data: T): ActionResult<T> => ({ ok: true, data });

export const fail = (
  code: string,
  message: string,
  fieldErrors?: Record<string, string[]>,
): ActionResult<never> => ({ ok: false, error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } });

/** Thrown by domain-gated actions; carries a code the UI can branch on. */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

let correlation = 0;
const nextCorrelationId = () => `${Date.now().toString(36)}-${(correlation++).toString(36)}`;

/**
 * The action boundary: session check -> Zod parse -> handler -> typed return.
 * Exceptions are caught here and mapped to an ActionResult; they never reach
 * the client as stack traces (TDD 10.2).
 */
export function action<Schema extends z.ZodTypeAny, Data>(
  name: string,
  schema: Schema,
  handler: (input: z.infer<Schema>, session: { userId: string; email: string }) => Promise<Data>,
): (raw: unknown) => Promise<ActionResult<Data>> {
  return async (raw: unknown): Promise<ActionResult<Data>> => {
    const startedAt = Date.now();
    const correlationId = nextCorrelationId();
    let outcome: ActionResult<Data>;

    try {
      const session = await requireAdmin();
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        const flat = parsed.error.flatten();
        outcome = fail(
          'VALIDATION_FAILED',
          flat.formErrors[0] ?? 'Some fields need attention.',
          flat.fieldErrors as Record<string, string[]>,
        );
      } else {
        outcome = ok(await handler(parsed.data, session));
      }
    } catch (error) {
      outcome = mapError(error, correlationId);
    }

    // TDD 10.3 -- structured logs at the action boundary.
    console.log(
      JSON.stringify({
        action: name,
        correlationId,
        durationMs: Date.now() - startedAt,
        ok: outcome.ok,
        ...(outcome.ok ? {} : { errorCode: outcome.error.code }),
      }),
    );
    return outcome;
  };
}

export function mapError(error: unknown, correlationId: string): ActionResult<never> {
  if (error instanceof UnauthorizedError) return fail('UNAUTHORIZED', error.message);
  if (error instanceof DomainError) return fail(error.code, error.message, error.fieldErrors);

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // TDD 10.2 -- database constraints are the last line of defence and their
    // failures must read as domain errors, not as SQL.
    if (error.code === 'P2002') {
      const target = (error.meta?.target as string | string[] | undefined) ?? '';
      const name = Array.isArray(target) ? target.join(',') : String(target);
      if (name.includes('teacher') && name.includes('day')) {
        return fail('TEACHER_DOUBLE_BOOKED', 'That teacher is already booked in that period.');
      }
      if (name.includes('classGroup') && name.includes('day')) {
        return fail('CLASS_DOUBLE_BOOKED', 'That class already has a subject in that period.');
      }
      return fail('DUPLICATE', `That ${humanise(name)} is already taken.`);
    }
    if (error.code === 'P2003' || error.code === 'P2014') {
      return fail(
        'IN_USE',
        'That record is referenced by a timetable and cannot be deleted. Deactivate it instead.',
      );
    }
    if (error.code === 'P2025') return fail('NOT_FOUND', 'That record no longer exists. Reload and try again.');
  }

  console.error(
    JSON.stringify({
      event: 'action.unhandled',
      correlationId,
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    }),
  );
  return fail('INTERNAL', `Something went wrong. Reference ${correlationId}.`);
}

function humanise(target: string): string {
  const field = target.split(/[_,]/).filter((p) => p && p !== 'key' && p !== 'Assignment')[0] ?? 'value';
  return field.replace(/([A-Z])/g, ' $1').trim().toLowerCase();
}
