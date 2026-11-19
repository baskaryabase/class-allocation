import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The desktop app builds its database from prisma/migrations-sql with
 * electron/migrate.cjs, while development uses `prisma db push`. If someone
 * edits schema.prisma without adding a migration, installed copies would run
 * against the wrong tables. This builds a database the way the app does and
 * asks Prisma whether it matches the schema.
 */
describe('desktop migrations', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'allocate-migrations-'));
  const url = `file:${path.join(dir, 'fresh.db')}`;

  it('build a database that matches prisma/schema.prisma', () => {
    execFileSync(process.execPath, ['electron/migrate.cjs', 'prisma/migrations-sql'], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });

    let output = '';
    try {
      execFileSync(
        'npx',
        ['prisma', 'migrate', 'diff', '--from-url', url, '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code'],
        { stdio: 'pipe' },
      );
    } catch (error) {
      output = String((error as { stdout?: Buffer }).stdout ?? error);
    }
    expect(
      output,
      'prisma/schema.prisma has changed without a migration. Run `npm run desktop:migration -- <name>`.',
    ).toBe('');
  });

  it('are idempotent: a second run applies nothing', () => {
    const out = execFileSync(process.execPath, ['electron/migrate.cjs', 'prisma/migrations-sql'], {
      env: { ...process.env, DATABASE_URL: url },
    }).toString();
    expect(out).not.toContain('applied');
  });
});
