"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPost } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import type { PaginatedList } from '@/lib/listTypes';

interface NamedRef {
  _id: string;
  displayName?: string;
  label?: string;
  address?: string;
}

interface VisitRecord {
  _id: string;
  status: string;
  scheduledStart: string;
  scheduledEnd: string;
  actualStart?: string | null;
  actualEnd?: string | null;
  notes?: string;
  maid?: NamedRef | null;
  client?: NamedRef | null;
  locality?: NamedRef | null;
}

function startOfWeek(d: Date) {
  const copy = new Date(d);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setHours(0, 0, 0, 0);
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function endOfWeek(d: Date) {
  const start = startOfWeek(d);
  const end = new Date(start);
  end.setDate(start.getDate() + 7);
  end.setMilliseconds(-1);
  return end;
}

function formatRange(start: string, end: string) {
  const s = new Date(start);
  const e = new Date(end);
  return `${s.toLocaleString()} – ${e.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export default function MySchedulePage() {
  const { pushToast } = useToast();
  const { companyRole } = useAccess();
  const isMaid = companyRole === 'MAID';

  const [weekAnchor, setWeekAnchor] = useState(() => startOfWeek(new Date()));
  const [items, setItems] = useState<VisitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const weekFrom = useMemo(() => weekAnchor.toISOString(), [weekAnchor]);
  const weekTo = useMemo(() => endOfWeek(weekAnchor).toISOString(), [weekAnchor]);
  const weekLabel = useMemo(() => {
    const end = endOfWeek(weekAnchor);
    return `${weekAnchor.toLocaleDateString()} – ${end.toLocaleDateString()}`;
  }, [weekAnchor]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        limit: '100',
        sort: 'scheduledStart',
        order: 'asc',
        from: weekFrom,
        to: weekTo,
      });
      const result = await apiGet<PaginatedList<VisitRecord>>(`/visits?${params}`);
      setItems(result.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load schedule.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [weekFrom, weekTo]);

  useEffect(() => {
    if (isMaid) void load();
    else setLoading(false);
  }, [isMaid, load]);

  const checkIn = async (visit: VisitRecord) => {
    try {
      await apiPost(`/visits/${visit._id}/check-in`, {});
      pushToast({ tone: 'success', title: 'Checked in' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check in.');
    }
  };

  const checkOut = async (visit: VisitRecord) => {
    try {
      await apiPost(`/visits/${visit._id}/check-out`, {});
      pushToast({ tone: 'success', title: 'Checked out' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check out.');
    }
  };

  const shiftWeek = (delta: number) => {
    setWeekAnchor((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + delta * 7);
      return startOfWeek(next);
    });
  };

  if (!isMaid) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'My schedule' }]} />
        <p className="text-sm text-[var(--muted)]">This page is for maid accounts.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'My schedule' }]} />
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
          My schedule
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Your assigned visits. Check in when you start and check out when you finish.
        </p>
      </header>

      {error ? (
        <div
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          {error}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]"
          onClick={() => shiftWeek(-1)}
        >
          Previous week
        </button>
        <button
          type="button"
          className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]"
          onClick={() => setWeekAnchor(startOfWeek(new Date()))}
        >
          This week
        </button>
        <button
          type="button"
          className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]"
          onClick={() => shiftWeek(1)}
        >
          Next week
        </button>
        <span className="text-sm font-medium text-[var(--foreground)]">{weekLabel}</span>
      </div>

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Loading…</p>
      ) : (
        <ul className="space-y-3">
          {items.length === 0 ? (
            <li className="rounded-xl border border-[var(--border)] px-4 py-6 text-sm text-[var(--muted)]">
              No visits this week.
            </li>
          ) : (
            items.map((visit) => (
              <li
                key={visit._id}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-[var(--foreground)]">
                      {formatRange(visit.scheduledStart, visit.scheduledEnd)}
                    </p>
                    <p className="mt-1 text-sm text-[var(--muted)]">
                      {visit.client?.displayName || 'Client'} · {visit.locality?.label || 'Site'}
                      {visit.locality?.address ? ` — ${visit.locality.address}` : ''}
                    </p>
                    {visit.notes ? (
                      <p className="mt-2 text-sm text-[var(--foreground)]">{visit.notes}</p>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className="rounded-md bg-[var(--background)] px-2 py-0.5 text-xs font-medium">
                      {visit.status}
                    </span>
                    {visit.status === 'SCHEDULED' || visit.status === 'CONFIRMED' ? (
                      <button
                        type="button"
                        className="text-sm text-[var(--accent)] hover:underline"
                        onClick={() => void checkIn(visit)}
                      >
                        Check in
                      </button>
                    ) : null}
                    {visit.status === 'IN_PROGRESS' ? (
                      <button
                        type="button"
                        className="text-sm text-[var(--accent)] hover:underline"
                        onClick={() => void checkOut(visit)}
                      >
                        Check out
                      </button>
                    ) : null}
                  </div>
                </div>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
