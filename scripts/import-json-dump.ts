/**
 * One-off: load a JSON dump (`{ ModelName: rows[] }`) taken from the old
 * Postgres database into the current SQLite one.
 *
 *   npx tsx --env-file=.env scripts/import-json-dump.ts path/to/dump.json
 *
 * Refuses to run against a database that already has teachers, so it cannot
 * silently merge into live data. Models are inserted parents-first, derived
 * from the Prisma schema, and date columns are revived from their ISO strings.
 */
import { readFileSync } from 'node:fs';
import { Prisma, PrismaClient } from '@prisma/client';

const file = process.argv[2];
if (!file) throw new Error('usage: import-json-dump.ts <dump.json>');
const dump = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Array<Record<string, unknown>>>;
type Delegate = { createMany: (a: unknown) => Promise<{ count: number }>; count: () => Promise<number> };
const client = new PrismaClient();
const prisma = client as unknown as Record<string, Delegate>;

const models = Prisma.dmmf.datamodel.models;
const parents = (name: string) =>
  models
    .find((m) => m.name === name)!
    .fields.filter((f) => f.kind === 'object' && (f.relationFromFields?.length ?? 0) > 0 && f.type !== name)
    .map((f) => f.type);

const ordered: string[] = [];
const visit = (name: string) => {
  if (ordered.includes(name)) return;
  for (const p of parents(name)) visit(p);
  ordered.push(name);
};
models.forEach((m) => visit(m.name));

async function main() {
  if ((await client.teacher.count()) > 0) throw new Error('Database already has teachers; refusing to import.');
  for (const name of ordered) {
    const rows = dump[name] ?? [];
    if (rows.length === 0) continue;
    const dates = models.find((m) => m.name === name)!.fields.filter((f) => f.type === 'DateTime').map((f) => f.name);
    const data = rows.map((r) => {
      const row = { ...r };
      for (const d of dates) if (typeof row[d] === 'string') row[d] = new Date(row[d] as string);
      return row;
    });
    const key = name.charAt(0).toLowerCase() + name.slice(1);
    const { count } = await prisma[key]!.createMany({ data });
    console.log(name.padEnd(24), count);
  }
}
main().finally(() => client.$disconnect());
