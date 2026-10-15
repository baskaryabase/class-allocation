'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { createTeacher, deactivateTeacher, updateTeacher } from '@/app/actions/master-data';
import { useAction } from '@/components/shell/useAction';
import { Badge, Button, Card, EmptyState, Input } from '@/components/ui/primitives';
import { AvailabilityGrid } from './AvailabilityGrid';

/** FR-2 -- teachers, their qualifications and their weekly maximum. */
export function TeacherTable({ data }: { data: AppData }) {
  const create = useAction(createTeacher);
  const update = useAction(updateTeacher);
  const deactivate = useAction(deactivateTeacher);
  const [adding, setAdding] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [availabilityFor, setAvailabilityFor] = React.useState<string | null>(null);

  const blockedCount = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of data.unavailability) counts.set(u.teacherId, (counts.get(u.teacherId) ?? 0) + 1);
    return counts;
  }, [data.unavailability]);

  const assigned = React.useMemo(() => {
    const counts = new Map<string, number>();
    const grid = data.draft?.assignments ?? data.published?.assignments ?? [];
    for (const a of grid) counts.set(a.teacherId, (counts.get(a.teacherId) ?? 0) + 1);
    return counts;
  }, [data.draft, data.published]);

  async function submit(formData: FormData, id?: string) {
    const input = {
      ...(id ? { id } : {}),
      name: String(formData.get('name') ?? ''),
      shortName: String(formData.get('shortName') ?? ''),
      email: String(formData.get('email') ?? ''),
      maxPeriodsPerWeek: Number(formData.get('maxPeriodsPerWeek') ?? 30),
      active: formData.get('active') === 'on',
      subjectIds: formData.getAll('subjectIds').map(String),
      classSubjects: formData.getAll('classSubject').map((v) => {
        const [classGroupId, subjectId] = String(v).split('|');
        return { classGroupId, subjectId };
      }),
      classGroupIds:
        formData.get('classScope') === 'all' ? [] : formData.getAll('classGroupIds').map(String),
    };
    const result = id ? await update.call(input as never) : await create.call(input as never);
    if (result !== undefined) {
      setAdding(false);
      setEditing(null);
    }
  }

  const teacher = data.teachers.find((t) => t.id === availabilityFor);
  const capacity = data.grid.teachingDays * data.grid.periodsPerDay;

  return (
    <>
      <Card
        title="Teachers"
        description={`${data.teachers.filter((t) => t.active).length} active · availability is recorded as exceptions, so a full-time teacher needs no entries`}
        actions={
          <Button size="sm" variant="primary" onClick={() => setAdding(true)} disabled={data.subjects.length === 0}>
            Add teacher
          </Button>
        }
      >
        {data.subjects.length === 0 ? (
          <EmptyState title="Add subjects first">
            A teacher's qualifications are subjects, so the subject list has to exist before a teacher can.
          </EmptyState>
        ) : data.teachers.length === 0 && !adding ? (
          <EmptyState title="No teachers yet">
            Record each teacher once, with the subjects they are qualified to teach and their weekly maximum.
          </EmptyState>
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">Teachers, qualifications, weekly maximum and unavailability</caption>
            <thead className="text-xs text-[var(--color-muted)]">
              <tr className="border-b border-[var(--color-line)]">
                <th scope="col" className="px-4 py-2 text-left font-medium">Name</th>
                <th scope="col" className="px-2 py-2 text-left font-medium">Qualified for</th>
                <th scope="col" className="px-2 py-2 text-left font-medium">Class groups</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">Assigned / max</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">Blocked slots</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-line)]">
              {data.teachers.map((t) =>
                editing === t.id ? (
                  <tr key={t.id}>
                    <td colSpan={6} className="px-4 py-3">
                      <TeacherForm
                        teacher={t}
                        subjects={data.subjects}
                        classGroups={data.classGroups}
                        pending={update.pending}
                        errors={update.fieldErrors}
                        onCancel={() => setEditing(null)}
                        onSubmit={(fd) => submit(fd, t.id)}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={t.id} className={t.active ? 'hover:bg-slate-50' : 'bg-slate-50/60 text-[var(--color-muted)]'}>
                    <td className="px-4 py-2">
                      <span className="flex items-center gap-2">
                        {t.name}
                        {t.shortName && <Badge tone="brand">{t.shortName}</Badge>}
                        {!t.active && <Badge>inactive</Badge>}
                      </span>
                      <span className="block text-xs text-[var(--color-muted)]">{t.email}</span>
                    </td>
                    <td className="px-2 py-2">
                      <span className="flex flex-wrap gap-1">
                        {t.subjectIds.length === 0 ? (
                          <Badge tone="danger">none</Badge>
                        ) : (
                          t.subjectIds.map((id) => (
                            <Badge key={id}>{data.subjects.find((s) => s.id === id)?.code ?? id}</Badge>
                          ))
                        )}
                      </span>
                    </td>
                    <td className="px-2 py-2">
                      {(t.classSubjects ?? []).length > 0 && (
                        <span className="mb-1 flex flex-wrap gap-1">
                          {(t.classSubjects ?? []).map((p) => (
                            <Badge key={`${p.classGroupId}|${p.subjectId}`}>
                              {data.subjects.find((s) => s.id === p.subjectId)?.code ?? p.subjectId} ·{' '}
                              {data.classGroups.find((c) => c.id === p.classGroupId)?.name ?? p.classGroupId}
                            </Badge>
                          ))}
                        </span>
                      )}
                      {t.classGroupIds.length === 0 ? (
                        <span className="text-[var(--color-muted)]">Any class</span>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {t.classGroupIds.map((id) => (
                            <Badge key={id} tone="brand">
                              {data.classGroups.find((c) => c.id === id)?.name ?? id}
                            </Badge>
                          ))}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {assigned.get(t.id) ?? 0} / {t.maxPeriodsPerWeek}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {blockedCount.get(t.id) ? (
                        <span>
                          {blockedCount.get(t.id)} of {capacity}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" onClick={() => setAvailabilityFor(t.id)}>
                        Availability
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(t.id)}>
                        Edit
                      </Button>
                      {t.active && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={deactivate.pending}
                          onClick={() => {
                            if (confirm(`Deactivate ${t.name}? Their existing assignments stay in place.`)) {
                              void deactivate.call({ id: t.id } as never);
                            }
                          }}
                        >
                          Deactivate
                        </Button>
                      )}
                    </td>
                  </tr>
                ),
              )}
              {adding && (
                <tr>
                  <td colSpan={6} className="px-4 py-3">
                    <TeacherForm
                      subjects={data.subjects}
                      classGroups={data.classGroups}
                      pending={create.pending}
                      errors={create.fieldErrors}
                      onCancel={() => setAdding(false)}
                      onSubmit={(fd) => submit(fd)}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </Card>

      {teacher && (
        <AvailabilityGrid
          teacher={teacher}
          grid={data.grid}
          unavailability={data.unavailability.filter((u) => u.teacherId === teacher.id)}
          onClose={() => setAvailabilityFor(null)}
        />
      )}
    </>
  );
}

function TeacherForm({
  teacher,
  subjects,
  classGroups,
  pending,
  errors,
  onCancel,
  onSubmit,
}: {
  teacher?: AppData['teachers'][number];
  subjects: AppData['subjects'];
  classGroups: AppData['classGroups'];
  pending: boolean;
  errors: Record<string, string[]>;
  onCancel: () => void;
  onSubmit: (formData: FormData) => void;
}) {
  const [restricted, setRestricted] = React.useState((teacher?.classGroupIds.length ?? 0) > 0);
  const [pairs, setPairs] = React.useState<Array<{ classGroupId: string; subjectId: string }>>(
    teacher?.classSubjects ?? [],
  );
  const [pairClass, setPairClass] = React.useState(classGroups[0]?.id ?? '');
  const [pairSubject, setPairSubject] = React.useState(subjects[0]?.id ?? '');
  const addPair = () => {
    if (!pairClass || !pairSubject) return;
    setPairs((cur) =>
      cur.some((p) => p.classGroupId === pairClass && p.subjectId === pairSubject)
        ? cur
        : [...cur, { classGroupId: pairClass, subjectId: pairSubject }],
    );
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(new FormData(e.currentTarget));
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex-1 min-w-40 text-xs text-[var(--color-muted)]">
          Name
          <Input name="name" defaultValue={teacher?.name} required aria-invalid={!!errors.name} />
          {errors.name && <span className="text-[var(--color-danger)]">{errors.name[0]}</span>}
        </label>
        <label className="w-24 text-xs text-[var(--color-muted)]">
          Short name
          <Input name="shortName" defaultValue={teacher?.shortName ?? ''} maxLength={12} placeholder="SG" />
        </label>
        <label className="flex-1 min-w-48 text-xs text-[var(--color-muted)]">
          Email
          <Input name="email" type="email" defaultValue={teacher?.email} required aria-invalid={!!errors.email} />
          {errors.email && <span className="text-[var(--color-danger)]">{errors.email[0]}</span>}
        </label>
        <label className="w-36 text-xs text-[var(--color-muted)]">
          Max periods / week
          <Input
            name="maxPeriodsPerWeek"
            type="number"
            min={1}
            max={80}
            defaultValue={teacher?.maxPeriodsPerWeek ?? 30}
            required
          />
        </label>
        <label className="flex items-center gap-1.5 pb-2 text-xs text-[var(--color-muted)]">
          <input type="checkbox" name="active" defaultChecked={teacher?.active ?? true} /> Active
        </label>
      </div>

      <fieldset className="rounded-md border border-[var(--color-line)] px-3 py-2">
        <legend className="px-1 text-xs font-medium text-[var(--color-muted)]">Qualified subjects</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {subjects.map((s) => (
            <label key={s.id} className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                name="subjectIds"
                value={s.id}
                defaultChecked={teacher?.subjectIds.includes(s.id)}
              />
              {s.name}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="rounded-md border border-[var(--color-line)] px-3 py-2">
        <legend className="px-1 text-xs font-medium text-[var(--color-muted)]">Class groups</legend>
        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="classScope"
              value="all"
              checked={!restricted}
              onChange={() => setRestricted(false)}
            />
            Any class group
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="classScope"
              value="some"
              checked={restricted}
              onChange={() => setRestricted(true)}
            />
            Only these class groups
          </label>
          {restricted && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6 pt-1">
              {classGroups.length === 0 ? (
                <p className="text-xs text-[var(--color-muted)]">
                  No class groups exist yet. Add one before restricting a teacher to it.
                </p>
              ) : (
                classGroups.map((c) => (
                  <label key={c.id} className="flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      name="classGroupIds"
                      value={c.id}
                      defaultChecked={teacher?.classGroupIds.includes(c.id)}
                    />
                    {c.name}
                  </label>
                ))
              )}
            </div>
          )}
          <p className="pt-0.5 text-xs text-slate-400">
            Leaving this on “any class group” stores no restriction, so the solver may give this teacher
            any class they are qualified for.
          </p>
        </div>
      </fieldset>

      <fieldset className="rounded-md border border-[var(--color-line)] px-3 py-2">
        <legend className="px-1 text-xs font-medium text-[var(--color-muted)]">
          Class-specific subjects
        </legend>
        <div className="space-y-2">
          <p className="text-xs text-slate-400">
            Give this teacher a subject in one class, whatever they are qualified for. For a class listed
            here they take exactly these subjects and nothing else, so a maths specialist can take Tamil in
            6-A without being offered Tamil anywhere else.
          </p>
          {pairs.map((p) => (
            <input key={`${p.classGroupId}|${p.subjectId}`} type="hidden" name="classSubject" value={`${p.classGroupId}|${p.subjectId}`} />
          ))}
          {pairs.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {pairs.map((p) => (
                <li key={`${p.classGroupId}|${p.subjectId}`}>
                  <Badge tone="brand">
                    {subjects.find((s) => s.id === p.subjectId)?.name ?? p.subjectId} ·{' '}
                    {classGroups.find((c) => c.id === p.classGroupId)?.name ?? p.classGroupId}
                    <button
                      type="button"
                      className="ml-1.5 text-slate-500 hover:text-slate-900"
                      aria-label={`Remove ${subjects.find((s) => s.id === p.subjectId)?.name} in ${classGroups.find((c) => c.id === p.classGroupId)?.name}`}
                      onClick={() =>
                        setPairs((cur) =>
                          cur.filter((q) => !(q.classGroupId === p.classGroupId && q.subjectId === p.subjectId)),
                        )
                      }
                    >
                      ×
                    </button>
                  </Badge>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-[var(--color-muted)]">
              Class
              <select
                className="mt-0.5 block rounded-md border border-[var(--color-line)] bg-white px-2 py-1.5 text-sm"
                value={pairClass}
                onChange={(e) => setPairClass(e.target.value)}
              >
                {classGroups.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-[var(--color-muted)]">
              Subject
              <select
                className="mt-0.5 block rounded-md border border-[var(--color-line)] bg-white px-2 py-1.5 text-sm"
                value={pairSubject}
                onChange={(e) => setPairSubject(e.target.value)}
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <Button type="button" size="sm" variant="ghost" onClick={addPair}>
              Add assignment
            </Button>
          </div>
        </div>
      </fieldset>

      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {teacher ? 'Save' : 'Add'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
