'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { createClassGroup, deleteClassGroup, updateClassGroup } from '@/app/actions/master-data';
import { useAction } from '@/components/shell/useAction';
import { Button, Card, EmptyState, Input, Select } from '@/components/ui/primitives';

/** FR-3 -- inline-editable class group table. */
export function ClassTable({ data }: { data: AppData }) {
  const create = useAction(createClassGroup);
  const update = useAction(updateClassGroup);
  const remove = useAction(deleteClassGroup);
  const [adding, setAdding] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);

  const required = React.useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of data.requirements) {
      totals.set(r.classGroupId, (totals.get(r.classGroupId) ?? 0) + r.periodsPerWeek);
    }
    return totals;
  }, [data.requirements]);

  const capacity = data.grid.teachingDays * data.grid.periodsPerDay;
  const teacherName = React.useMemo(
    () => new Map(data.teachers.map((t) => [t.id, t.name])),
    [data.teachers],
  );

  async function submit(formData: FormData, id?: string) {
    const strength = String(formData.get('strength') ?? '').trim();
    const input = {
      ...(id ? { id } : {}),
      name: String(formData.get('name') ?? ''),
      gradeLevel: Number(formData.get('gradeLevel') ?? 0),
      // An empty select means "no class teacher", which the action stores as null.
      classTeacherId: String(formData.get('classTeacherId') ?? '') || null,
      strength: strength === '' ? null : Number(strength),
      medium: String(formData.get('medium') ?? '').trim() || null,
    };
    const result = id ? await update.call(input as never) : await create.call(input as never);
    if (result !== undefined) {
      setAdding(false);
      setEditing(null);
    }
  }

  return (
    <Card
      title="Class groups"
      description={`${data.classGroups.length} group${data.classGroups.length === 1 ? '' : 's'} · ${capacity} periods available per week`}
      actions={
        <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
          Add class group
        </Button>
      }
    >
      {data.classGroups.length === 0 && !adding ? (
        <EmptyState title="No class groups yet">A class group is a cohort taught together, such as Grade 7-A.</EmptyState>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Class groups and their weekly requirement totals</caption>
          <thead className="text-xs text-[var(--color-muted)]">
            <tr className="border-b border-[var(--color-line)]">
              <th scope="col" className="px-4 py-2 text-left font-medium">Name</th>
              <th scope="col" className="px-2 py-2 text-left font-medium">Grade</th>
              <th scope="col" className="px-2 py-2 text-left font-medium">Class teacher</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Strength</th>
              <th scope="col" className="px-2 py-2 text-left font-medium">Medium</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Required / week</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-line)]">
            {data.classGroups.map((c) =>
              editing === c.id ? (
                <tr key={c.id}>
                  <td colSpan={7} className="px-4 py-2">
                    <ClassForm
                      group={c}
                      teachers={data.teachers.filter((t) => t.active || t.id === c.classTeacherId)}
                      pending={update.pending}
                      errors={update.fieldErrors}
                      onCancel={() => setEditing(null)}
                      onSubmit={(fd) => submit(fd, c.id)}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2">{c.name}</td>
                  <td className="px-2 py-2 text-[var(--color-muted)]">{c.gradeLevel}</td>
                  <td className="px-2 py-2">
                    {c.classTeacherId ? (
                      (teacherName.get(c.classTeacherId) ?? <span className="text-[var(--color-danger)]">unknown</span>)
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right text-[var(--color-muted)]">{c.strength ?? '—'}</td>
                  <td className="px-2 py-2 text-[var(--color-muted)]">{c.medium ?? '—'}</td>
                  <td className="px-2 py-2 text-right">
                    <span className={(required.get(c.id) ?? 0) > capacity ? 'text-[var(--color-danger)]' : ''}>
                      {required.get(c.id) ?? 0} / {capacity}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(c.id)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={remove.pending}
                      onClick={() => {
                        if (confirm(`Delete ${c.name} and its requirements?`)) {
                          void remove.call({ id: c.id } as never);
                        }
                      }}
                    >
                      Delete
                    </Button>
                  </td>
                </tr>
              ),
            )}
            {adding && (
              <tr>
                <td colSpan={7} className="px-4 py-2">
                  <ClassForm
                    teachers={data.teachers.filter((t) => t.active)}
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
  );
}

function ClassForm({
  group,
  teachers,
  pending,
  errors,
  onCancel,
  onSubmit,
}: {
  group?: AppData['classGroups'][number];
  teachers: AppData['teachers'];
  pending: boolean;
  errors: Record<string, string[]>;
  onCancel: () => void;
  onSubmit: (formData: FormData) => void;
}) {
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(new FormData(e.currentTarget));
      }}
    >
      <label className="flex-1 min-w-40 text-xs text-[var(--color-muted)]">
        Name
        <Input name="name" defaultValue={group?.name} required aria-invalid={!!errors.name} />
        {errors.name && <span className="text-[var(--color-danger)]">{errors.name[0]}</span>}
      </label>
      <label className="w-24 text-xs text-[var(--color-muted)]">
        Grade
        <Input name="gradeLevel" type="number" min={1} max={13} defaultValue={group?.gradeLevel ?? 7} required />
      </label>
      <label className="w-48 text-xs text-[var(--color-muted)]">
        Class teacher
        <Select name="classTeacherId" defaultValue={group?.classTeacherId ?? ''}>
          <option value="">None</option>
          {teachers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.active ? '' : ' (inactive)'}
            </option>
          ))}
        </Select>
        {errors.classTeacherId && (
          <span className="text-[var(--color-danger)]">{errors.classTeacherId[0]}</span>
        )}
      </label>
      <label className="w-24 text-xs text-[var(--color-muted)]">
        Strength
        <Input name="strength" type="number" min={0} max={500} defaultValue={group?.strength ?? ''} />
      </label>
      <label className="w-32 text-xs text-[var(--color-muted)]">
        Medium
        <Input name="medium" defaultValue={group?.medium ?? ''} placeholder="Tamil" />
      </label>
      <Button type="submit" variant="primary" size="sm" disabled={pending}>
        {group ? 'Save' : 'Add'}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}
