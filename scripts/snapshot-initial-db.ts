/**
 * Copies the development database to build/initial.db, which the desktop
 * installers ship as the starting data on a computer's first launch. Run it
 * (or delete build/initial.db) deliberately: whatever is in prisma/dev.db at the
 * time, teachers and classes included, goes into every installer built after.
 *
 *   npm run desktop:snapshot
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const source = path.resolve('prisma/dev.db');
const target = path.resolve('build/initial.db');
if (!fs.existsSync(source)) throw new Error(`No development database at ${source}`);
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.rmSync(target, { force: true });
// VACUUM INTO writes a consistent, compacted copy even if the app is running.
execFileSync('sqlite3', [source, `VACUUM INTO '${target.replace(/'/g, "''")}'`]);
console.log(`Wrote ${target} (${fs.statSync(target).size} bytes)`);
