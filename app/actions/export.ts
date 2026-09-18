'use server';

import { action, DomainError } from '@/lib/actions/result';
import { ExportCsvInput } from '@/lib/validation';
import { listAssignments, loadDomainContext } from '@/lib/db/repositories';
import { timetableCsv } from '@/lib/export/csv';
import { prisma } from '@/lib/db/client';

/** FR-28 -- export the timetable as CSV. */
export const exportCsv = action('exportCsv', ExportCsvInput, async (input) => {
  const version = await prisma.timetableVersion.findUnique({ where: { id: input.versionId } });
  if (!version) throw new DomainError('NOT_FOUND', 'That timetable version no longer exists.');

  const [ctx, grid] = await Promise.all([loadDomainContext(), listAssignments(input.versionId)]);
  return timetableCsv(grid, ctx, input.view);
});
