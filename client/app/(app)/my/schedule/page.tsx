"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet, apiPost } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import type { PaginatedList } from '@/lib/listTypes';
import AppointmentStatusBadge from '@/components/appointments/AppointmentStatusBadge';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

interface NamedRef {
  _id: string;
  displayName?: string;
  label?: string;
  address?: string;
}

interface AppointmentRecord {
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
  const [items, setItems] = useState<AppointmentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<
    null | { type: 'check-in' | 'check-out'; item: AppointmentRecord }
  >(null);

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
      const result = await apiGet<PaginatedList<AppointmentRecord>>(`/appointments?${params}`);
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

  const checkIn = async (appointment: AppointmentRecord) => {
    setBusy(true);
    try {
      await apiPost(`/appointments/${appointment._id}/check-in`, {});
      pushToast({ tone: 'success', title: 'Checked in' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check in.');
    } finally {
      setBusy(false);
    }
  };

  const checkOut = async (appointment: AppointmentRecord) => {
    setBusy(true);
    try {
      await apiPost(`/appointments/${appointment._id}/check-out`, {});
      pushToast({ tone: 'success', title: 'Checked out' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check out.');
    } finally {
      setBusy(false);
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
              No appointments this week.
            </li>
          ) : (
            items.map((appointment) => (
              <li
                key={appointment._id}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-[var(--foreground)]">
                      {formatRange(appointment.scheduledStart, appointment.scheduledEnd)}
                    </p>
                    <p className="mt-1 text-sm text-[var(--muted)]">
                      {appointment.client?.displayName || 'Client'} · {appointment.locality?.label || 'Site'}
                      {appointment.locality?.address ? ` — ${appointment.locality.address}` : ''}
                    </p>
                    {appointment.notes ? (
                      <p className="mt-2 text-sm text-[var(--foreground)]">{appointment.notes}</p>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <AppointmentStatusBadge status={appointment.status} />
                    {appointment.status === 'SCHEDULED' || appointment.status === 'CONFIRMED' ? (
                      <button
                        type="button"
                        className="text-sm text-[var(--accent)] hover:underline"
                        onClick={() => setPending({ type: 'check-in', item: appointment })}
                      >
                        Check in
                      </button>
                    ) : null}
                    {appointment.status === 'IN_PROGRESS' ? (
                      <button
                        type="button"
                        className="text-sm text-[var(--accent)] hover:underline"
                        onClick={() => setPending({ type: 'check-out', item: appointment })}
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

      <ConfirmDialog
        isOpen={Boolean(pending)}
        onClose={() => setPending(null)}
        busy={busy}
        title={pending?.type === 'check-in' ? 'Confirm check-in?' : 'Confirm check-out?'}
        description={
          pending?.type === 'check-in'
            ? `Check in for ${pending.item.client?.displayName || 'this appointment'}?`
            : pending
              ? `Check out for ${pending.item.client?.displayName || 'this appointment'}?`
              : ''
        }
        confirmLabel={pending?.type === 'check-in' ? 'Check in' : 'Check out'}
        cancelLabel="Go back"
        onConfirm={async () => {
          if (!pending) return;
          const action = pending;
          setPending(null);
          if (action.type === 'check-in') await checkIn(action.item);
          else await checkOut(action.item);
        }}
      />
    </div>
  );
}
