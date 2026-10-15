// Sets each teacher's H7 class allow-list from the printed timetable
// (scripts/analysis/existing-timetable.json). A class counts when the row has
// at least 2 periods there, which drops one-off activity cells (LIB/EC/CC...).
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

const sheet = JSON.parse(readFileSync('scripts/analysis/existing-timetable.json', 'utf8'));
const NAMES: Record<string, string> = {
  SG: 'Gunasundari S', AS: 'Sathiavathi A', SA: 'Alavudheen S', VG: 'Gomathi V',
  RB: 'Bhuvaneswari R', MS: 'Sangeetha M', CSG: 'Siyamala Gowri C', SV: 'Velraj S',
  PKD: 'Kanchana Devi P', PS: 'Shivani P', AA: 'Amaly Arokia Viji', DV: 'Vijayalakshmi D',
  PG: 'Geetha P', PR: 'Renuka P', 'SS/MV': 'Vijayan M',
};
const p = new PrismaClient();
const teachers = await p.teacher.findMany();
const groups = await p.classGroup.findMany();
const gid = (c: string) => groups.find((g) => g.name === `Grade ${c.slice(0, -1)}-${c.slice(-1)}`)?.id;

await p.$transaction(async (tx) => {
  await tx.teacherClassGroup.deleteMany();
  for (const [key, name] of Object.entries(NAMES)) {
    const t = teachers.find((x) => x.name === name);
    if (!t) throw new Error(`no teacher ${name}`);
    const n = new Map<string, number>();
    for (const day of sheet.rows[key] as string[])
      for (const cell of day.split('|')) {
        if (cell.trim() === '-') continue;
        const [cls] = cell.trim().split(' ');
        for (const c of cls.split(',')) n.set(c, (n.get(c) ?? 0) + 1);
      }
    const classes = [...n].filter(([, v]) => v >= 2).map(([c]) => c).sort();
    const ids = classes.map((c) => gid(c)!);
    if (ids.some((i) => !i)) throw new Error(`unmapped class for ${key}`);
    await tx.teacherClassGroup.createMany({ data: ids.map((classGroupId) => ({ teacherId: t.id, classGroupId })) });
    console.log(key.padEnd(6), name.padEnd(20), classes.join(' '));
  }
});
console.log('rows:', await p.teacherClassGroup.count());
await p.$disconnect();
