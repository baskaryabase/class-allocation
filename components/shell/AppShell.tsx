'use client';

import * as React from 'react';
import { TABS, formatInstant, isTab, type AppData, type Tab } from '@/lib/view';
import { useUrlState } from './useTabState';
import { cn } from '@/lib/cn';
import { SetupTab } from '@/components/setup/SetupTab';
import { TimetableTab } from '@/components/timetable/TimetableTab';
import { SubstitutesTab } from '@/components/substitutes/SubstitutesTab';
import { SpecialDaysTab } from '@/components/special/SpecialDaysTab';
import { Badge } from '@/components/ui/primitives';

export function AppShell({
  data,
  params,
  userEmail,
}: {
  data: AppData;
  params: { tab?: string };
  userEmail: string;
}) {
  const { set } = useUrlState();
  const tab: Tab = isTab(params.tab) ? params.tab : 'timetable';

  const errors = data.violations.filter((v) => v.severity === 'ERROR').length;
  const hasMasterData =
    data.subjects.length > 0 && data.teachers.length > 0 && data.classGroups.length > 0;

  return (
    <div className="min-h-screen">
      <header
        className="sticky top-0 z-30 border-b border-[var(--color-line)] bg-white/95 backdrop-blur"
        data-print="hide"
      >
        <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-2">
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-semibold">Allocate</span>
            <span className="text-xs text-[var(--color-muted)]">Teacher timetabling</span>
          </div>

          <nav aria-label="Sections" className="flex items-center gap-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-current={tab === t.id ? 'page' : undefined}
                onClick={() => set({ tab: t.id })}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                  tab === t.id
                    ? 'bg-slate-100 text-[var(--color-ink)]'
                    : 'text-[var(--color-muted)] hover:bg-slate-50',
                )}
              >
                {t.label}
                {t.id === 'timetable' && errors > 0 && (
                  <span className="ml-1.5 align-middle">
                    <Badge tone="danger">{errors}</Badge>
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-3 text-xs text-[var(--color-muted)]">
            {data.published ? (
              <span>Published {formatInstant(data.published.publishedAt)}</span>
            ) : (
              <span>No published timetable</span>
            )}
            <span aria-hidden>·</span>
            <span>{userEmail}</span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-4">
        {tab === 'setup' && <SetupTab data={data} />}
        {tab === 'timetable' && <TimetableTab data={data} hasMasterData={hasMasterData} />}
        {tab === 'substitutes' && <SubstitutesTab data={data} />}
        {tab === 'special' && <SpecialDaysTab data={data} />}
      </main>
    </div>
  );
}
