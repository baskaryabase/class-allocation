import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The integration suite empties every table, so it runs against its own SQLite
 * file. Start each run from a missing file and let `prisma db push` build the
 * schema from prisma/schema.prisma, so a schema change never leaves the suite
 * testing yesterday's tables. (Deleting the file, rather than `--force-reset`,
 * keeps this a plain create: nothing here ever resets a database in place.)
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? `file:${path.resolve('prisma/test.db')}`;
  const file = url.replace(/^file:/, '').split('?')[0]!;
  if (!path.isAbsolute(file) || !file.endsWith('test.db')) {
    throw new Error(`Refusing to recreate ${file}: the test database must be an absolute path ending in test.db`);
  }
  for (const f of [file, `${file}-journal`]) fs.rmSync(f, { force: true });
  execSync('npx prisma db push --skip-generate', {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
