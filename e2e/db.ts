import path from 'node:path';

/**
 * The E2E suite reseeds its database before every spec, so it gets a file of
 * its own and a dev server on its own port. It must never share prisma/dev.db:
 * that is the real timetable data.
 */
export const E2E_PORT = 3100;
export const E2E_DATABASE_URL = `file:${path.resolve(__dirname, '..', 'prisma', 'e2e.db')}?connection_limit=1`;
