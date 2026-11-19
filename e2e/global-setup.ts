import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { E2E_DATABASE_URL } from './db';

/** A fresh e2e database with the current schema, seeded, before the first spec. */
export default function globalSetup() {
  const file = E2E_DATABASE_URL.replace(/^file:/, '').split('?')[0]!;
  for (const f of [file, `${file}-journal`]) fs.rmSync(f, { force: true });
  const env = { ...process.env, DATABASE_URL: E2E_DATABASE_URL };
  execSync('npx prisma db push --skip-generate', { env, stdio: 'pipe' });
  execSync('npm run seed', { env, stdio: 'pipe' });
}
