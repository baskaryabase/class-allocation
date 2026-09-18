'use client';

import * as React from 'react';
import type { AppData } from '@/lib/view';
import { createSubject, deleteSubject, updateSubject } from '@/app/actions/master-data';
import { useAction } from '@/components/shell/useAction';
import { Badge, Button, Card, EmptyState, Input } from '@/components/ui/primitives';

/** FR-1 -- inline-editable subject table. */
export function SubjectTable({ data }: { data: AppData }) {
  const create = useAction(createSubject);
  const update = useAction(updateSubject);
  const remove = useAction(deleteSubject);
  const [adding, setAdding] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);

  const usage = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of data.requirements) counts.set(r.subjectId, (counts.get(r.subjectId) ?? 0) + 1);
    return counts;
  }, [data.requirements]);

  const qualifiedCount = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of data.teachers) {
      if (!t.active) continue;
      for (const s of t.subjectIds) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return counts;
  }, [data.teachers]);

  async function submit(formData: FormData, id?: string) {
    const input = {
      ...(id ? { id } : {}),
      name: String(formData.get('name') ?? ''),
      code: String(formData.get('code') ?? ''),
      colorHex: String(formData.get('colorHex') ?? '#64748b'),
      core: formData.get('core') === 'on',
    };
    const result = id ? await update.call(input as never) : await create.call(input as never);
    if (result !== undefined) {
      setAdding(false);
      setEditing(null);
    }
  }

  return (
    <Card
      title="Subjects"
      description={`${data.subjects.length} subject${data.subjects.length === 1 ? '' : 's'}`}
      actions={
        <Button size="sm" variant="primary" onClick={() => setAdding(true)}>
          Add subject
        </Button>
      }
    >
      {data.subjects.length === 0 && !adding ? (
        <EmptyState title="No subjects yet">
          Start here: a subject is what a teacher is qualified for and what a class requires.
        </EmptyState>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Subjects, their codes and how many teachers can teach them</caption>
          <thead className="text-xs text-[var(--color-muted)]">
            <tr className="border-b border-[var(--color-line)]">
              <th scope="col" className="px-4 py-2 text-left font-medium">Name</th>
              <th scope="col" className="px-2 py-2 text-left font-medium">Code</th>
              <th scope="col" className="px-2 py-2 text-left font-medium">Core</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Qualified</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-line)]">
            {data.subjects.map((s) =>
              editing === s.id ? (
                <tr key={s.id}>
                  <td colSpan={5} className="px-4 py-2">
                    <SubjectForm
                      subject={s}
                      pending={update.pending}
                      errors={update.fieldErrors}
                      onCancel={() => setEditing(null)}
                      onSubmit={(fd) => submit(fd, s.id)}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <span className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 shrink-0 rounded"
                        style={{ background: s.colorHex }}
                        aria-hidden
                      />
                      {s.name}
                    </span>
                  </td>
                  <td className="px-2 py-2 font-mono text-xs text-[var(--color-muted)]">{s.code}</td>
                  <td className="px-2 py-2">{s.core && <Badge tone="brand">Core</Badge>}</td>
                  <td className="px-2 py-2 text-right">
                    {(qualifiedCount.get(s.id) ?? 0) === 0 ? (
                      <Badge tone="danger">none</Badge>
                    ) : (qualifiedCount.get(s.id) ?? 0) === 1 ? (
                      <Badge tone="warn">1 specialist</Badge>
                    ) : (
                      <span className="text-[var(--color-muted)]">{qualifiedCount.get(s.id)}</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(s.id)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={remove.pending}
                      onClick={() => {
                        const used = usage.get(s.id) ?? 0;
                        if (used > 0) {
                          void remove.call({ id: s.id } as never); // action explains why
                          return;
                        }
                        if (confirm(`Delete ${s.name}?`)) void remove.call({ id: s.id } as never);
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
                <td colSpan={5} className="px-4 py-2">
                  <SubjectForm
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

function SubjectForm({
  subject,
  pending,
  errors,
  onCancel,
  onSubmit,
}: {
  subject?: AppData['subjects'][number];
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
        <Input name="name" defaultValue={subject?.name} required aria-invalid={!!errors.name} />
        {errors.name && <span className="text-[var(--color-danger)]">{errors.name[0]}</span>}
      </label>
      <label className="w-24 text-xs text-[var(--color-muted)]">
        Code
        <Input name="code" defaultValue={subject?.code} required aria-invalid={!!errors.code} />
        {errors.code && <span className="text-[var(--color-danger)]">{errors.code[0]}</span>}
      </label>
      <label className="w-20 text-xs text-[var(--color-muted)]">
        Colour
        <Input type="color" name="colorHex" defaultValue={subject?.colorHex ?? '#64748b'} className="p-1" />
      </label>
      <label className="flex items-center gap-1.5 pb-2 text-xs text-[var(--color-muted)]">
        <input type="checkbox" name="core" defaultChecked={subject?.core} /> Core subject
      </label>
      <Button type="submit" variant="primary" size="sm" disabled={pending}>
        {subject ? 'Save' : 'Add'}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}
