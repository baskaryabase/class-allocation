/**
 * Local development Postgres, for machines with no server installed.
 *
 * Downloads nothing at run time and touches nothing outside `.pgdata`:
 * `embedded-postgres` ships a real Postgres binary as a dev dependency. The
 * production target is still Neon / Supabase per TDD 5.1 -- this exists so
 * `npm run db:up && npm run seed && npm run dev` works on a clean checkout.
 *
 *   npx tsx scripts/dev-db.ts up     start (and initialise on first run)
 *   npx tsx scripts/dev-db.ts down   stop
 */
import EmbeddedPostgres from 'embedded-postgres';
import path from 'node:path';
import fs from 'node:fs';

const DATA_DIR = path.join(process.cwd(), '.pgdata');
const PORT = 55432;
const USER = 'allocate';
const PASSWORD = 'allocate';
const DATABASE = 'allocate';
/** A second database on the same cluster, for the integration suite, which
 *  truncates every table. */
const TEST_DATABASE = 'allocate_test';

const pg = new EmbeddedPostgres({
  databaseDir: DATA_DIR,
  user: USER,
  password: PASSWORD,
  port: PORT,
  persistent: true,
});

const command = process.argv[2] ?? 'up';

async function up() {
  const fresh = !fs.existsSync(DATA_DIR);
  if (fresh) {
    console.log('Initialising cluster in .pgdata ...');
    await pg.initialise();
  }
  await pg.start();
  if (fresh) {
    await pg.createDatabase(DATABASE);
    await pg.createDatabase(TEST_DATABASE);
  }
  const url = (db: string) => `postgresql://${USER}:${PASSWORD}@localhost:${PORT}/${db}?schema=public`;
  console.log(
    [
      'Postgres is up.',
      '',
      `DATABASE_URL="${url(DATABASE)}"`,
      `TEST_DATABASE_URL="${url(TEST_DATABASE)}"`,
      '',
    ].join('\n'),
  );
}

async function down() {
  await pg.stop();
  console.log('Postgres stopped.');
}

(command === 'down' ? down() : up()).catch((error) => {
  console.error(error);
  process.exit(1);
});
