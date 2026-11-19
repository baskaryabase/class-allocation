/**
 * Applies the SQL files in prisma/migrations-sql to the database in
 * DATABASE_URL, once each, in order. Runs as a short child process of the
 * Electron main process so it can use the @prisma/client bundled with the
 * server, instead of shipping the Prisma CLI.
 *
 *   node migrate.cjs <migrations-dir>        (needs @prisma/client resolvable from here)
 *
 * Files are named NNNN_description.sql and are append-only. How many have been
 * applied is kept in SQLite's own `PRAGMA user_version` counter -- no table of
 * ours for schema tools to trip over. A database that already has the app's
 * tables but a counter of 0 (one made by `prisma db push` in development) is
 * baselined at migration 1.
 */
const fs = require('node:fs');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');

const statementsOf = (sql) =>
  sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim().replace(/;$/, ''))
    .filter(Boolean);

const numberOf = (file) => {
  const match = /^(\d{4})_.+\.sql$/.exec(file);
  if (!match) throw new Error(`Migration files must be named NNNN_name.sql, got "${file}"`);
  return Number(match[1]);
};

async function main() {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: migrate.cjs <migrations-dir>');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  files.forEach((file, i) => {
    if (numberOf(file) !== i + 1) throw new Error(`Migrations must be numbered 0001, 0002, ... with no gaps; "${file}" is out of place.`);
  });

  const prisma = new PrismaClient();
  try {
    const version = async () => Number((await prisma.$queryRawUnsafe('PRAGMA user_version'))[0].user_version);
    let applied = await version();

    if (applied === 0) {
      const existing = await prisma.$queryRawUnsafe(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'GridConfig'`,
      );
      if (existing.length > 0) {
        await prisma.$executeRawUnsafe('PRAGMA user_version = 1');
        applied = 1;
      }
    }
    if (applied > files.length) {
      throw new Error(`This database is from a newer version of Allocate (schema ${applied}; this app knows ${files.length}). Update the app.`);
    }

    for (const file of files.slice(applied)) {
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      const mark = `PRAGMA user_version = ${numberOf(file)}`;
      // Table rebuilds switch foreign keys off, which only works outside a transaction.
      if (/PRAGMA\s+foreign_keys\s*=\s*off/i.test(sql)) {
        for (const s of statementsOf(sql)) await prisma.$executeRawUnsafe(s);
        await prisma.$executeRawUnsafe(mark);
      } else {
        await prisma.$transaction([...statementsOf(sql).map((s) => prisma.$executeRawUnsafe(s)), prisma.$executeRawUnsafe(mark)]);
      }
      console.log(`applied ${file}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
