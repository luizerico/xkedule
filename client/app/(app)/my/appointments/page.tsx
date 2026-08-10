"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiGet } from '@/lib/apiUtils';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import type { PaginatedList } from '@/lib/listTypes';
import AppointmentStatusBadge, {
  getAppointmentStatusTone,
} from '@/components/appointments/AppointmentStatusBadge';
import { APPOINTMENT_STATUS_OPTIONS } from '@/components/appointments/types';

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
  locality?: NamedRef | null;
}

const STATUS_OPTIONS = APPOINTMENT_STATUS_OPTIONS;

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

export default function MyAppointmentsPage() {
  const { companyRole } = useAccess();
  const isClient = companyRole === 'CLIENT';

  const [weekAnchor, setWeekAnchor] = useState(() => startOfWeek(new Date()));
  const [statusFilter, setStatusFilter] = useState('');
  const [items, setItems] = useState<AppointmentRecord[]>([]);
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
      if (statusFilter) params.set('status', statusFilter);
      const result = await apiGet<PaginatedList<AppointmentRecord>>(`/appointments?${params}`);
      setItems(result.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load visits.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [weekFrom, weekTo, statusFilter]);

  useEffect(() => {
    if (isClient) void load();
    else setLoading(false);
  }, [isClient, load]);

  const shiftWeek = (delta: number) => {
    setWeekAnchor((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + delta * 7);
      return startOfWeek(next);
    });
  };

  if (!isClient) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'My appointments' }]} />
        <p className="text-sm text-[var(--muted)]">This page is for client accounts.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'My appointments' }]} />
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
          My appointments
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Upcoming and recent cleaning visits at your service sites.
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
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="ml-auto rounded-md border border-[var(--border)] px-3 py-1.5 text-sm"
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((status) => (
            <option key={status} value={status}>
              {getAppointmentStatusTone(status).label}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Loading…</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--surface)]">
              <tr>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Maid</th>
                <th className="px-4 py-3 font-medium">Site</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-[var(--muted)]">
                    No appointments this week.
                  </td>
                </tr>
              ) : (
                items.map((appointment) => (
                  <tr key={appointment._id} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-4 py-3 whitespace-nowrap">
                      {formatRange(appointment.scheduledStart, appointment.scheduledEnd)}
                    </td>
                    <td className="px-4 py-3">{appointment.maid?.displayName || '—'}</td>
                    <td className="px-4 py-3">
                      {appointment.locality?.label || '—'}
                      {appointment.locality?.address ? (
                        <span className="block text-xs text-[var(--muted)]">
                          {appointment.locality.address}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <AppointmentStatusBadge status={appointment.status} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
