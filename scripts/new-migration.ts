/**
 * Writes the next numbered SQL file in prisma/migrations-sql: whatever turns a
 * database built from the existing files into one that matches
 * prisma/schema.prisma. The desktop app applies these on start-up, once each.
 *
 *   npm run desktop:migration -- add_widget_table
 *
 * Review the output: a rename or a NOT NULL column on a table with rows needs
 * hand-written data steps that no diff can infer.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const name = (process.argv[2] ?? '').replace(/[^a-z0-9_]+/gi, '_').replace(/^_+|_+$/g, '').toLowerCase();
if (!name) throw new Error('usage: npm run desktop:migration -- <short_name>');

const dir = path.resolve('prisma/migrations-sql');
const existing = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const next = String(existing.length + 1).padStart(4, '0');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'allocate-newmig-'));
const url = `file:${path.join(tmp, 'current.db')}`;
execFileSync(process.execPath, ['electron/migrate.cjs', dir], { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });

const sql = execFileSync(
  'npx',
  ['prisma', 'migrate', 'diff', '--from-url', url, '--to-schema-datamodel', 'prisma/schema.prisma', '--script'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
)
  // SQLite reads a bare `[]` default as an identifier; the Json default must be a string.
  .replace(/DEFAULT \[\]/g, "DEFAULT '[]'");

if (/^-- This is an empty migration/m.test(sql.trim())) {
  console.log('Schema already matches the migrations; nothing to write.');
} else {
  const file = path.join(dir, `${next}_${name}.sql`);
  fs.writeFileSync(file, sql);
  console.log(`Wrote ${path.relative(process.cwd(), file)}`);
}
