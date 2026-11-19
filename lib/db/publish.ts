import type { Prisma } from '@prisma/client';
import { DomainError } from '@/lib/actions/result';

type Row = { id: string; teacherId: string; classGroupId: string; subjectId: string; day: number; period: number };

const fingerprint = (rows: Row[]) =>
  rows
    .map((a) => `${a.id}:${a.teacherId}:${a.classGroupId}:${a.subjectId}:${a.day}:${a.period}`)
    .sort()
    .join('|');

/**
 * Inside a publish transaction: the version must still be a draft holding the
 * grid that was just validated, or that validation says nothing about it.
 *
 * Lives outside app/actions on purpose: every export of a "use server" module
 * is a callable endpoint, and this is plumbing, not an action.
 */
export async function assertDraftUnchanged(tx: Prisma.TransactionClient, versionId: string, validated: Row[]) {
  const current = await tx.timetableVersion.findUnique({ where: { id: versionId }, include: { assignments: true } });
  if (!current || current.state !== 'DRAFT') {
    throw new DomainError('NOT_A_DRAFT', 'That draft was changed or discarded while publishing. Reload and try again.');
  }
  if (fingerprint(current.assignments) !== fingerprint(validated)) {
    throw new DomainError('DRAFT_CHANGED', 'The draft was edited while publishing. Review it and publish again.');
  }
}
