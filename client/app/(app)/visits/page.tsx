"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, apiGet, apiPatch, apiPost } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { Modal } from '@/components/ui/Modal';
import { AccessPrimaryButton } from '@/components/ui/AccessControls';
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
  maids?: NamedRef[];
  client?: NamedRef | null;
  locality?: NamedRef | null;
  maidId: string;
  clientId: string;
  localityId: string;
}

interface MaidOption {
  _id: string;
  displayName: string;
  active: boolean;
}

interface ClientOption {
  _id: string;
  displayName: string;
  active: boolean;
}

interface LocalityOption {
  _id: string;
  label: string;
  clientId: string;
}

const STATUS_OPTIONS = [
  'SCHEDULED',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
] as const;

function toLocalInputValue(iso: string | Date) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

export default function VisitsPage() {
  const { pushToast } = useToast();
  const { isCompanyStaff, companyRole } = useAccess();
  const canManage = isCompanyStaff;
  const canCheckInOut = isCompanyStaff || companyRole === 'MAID';

  const [weekAnchor, setWeekAnchor] = useState(() => startOfWeek(new Date()));
  const [statusFilter, setStatusFilter] = useState('');
  const [items, setItems] = useState<VisitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [maids, setMaids] = useState<MaidOption[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [localities, setLocalities] = useState<LocalityOption[]>([]);
  const [maidId, setMaidId] = useState('');
  const [clientId, setClientId] = useState('');
  const [localityId, setLocalityId] = useState('');
  const [scheduledStart, setScheduledStart] = useState('');
  const [scheduledEnd, setScheduledEnd] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [conflicts, setConflicts] = useState<VisitRecord[] | null>(null);

  const weekFrom = useMemo(() => weekAnchor.toISOString(), [weekAnchor]);
  const weekTo = useMemo(() => endOfWeek(weekAnchor).toISOString(), [weekAnchor]);

  const weekLabel = useMemo(() => {
    const end = endOfWeek(weekAnchor);
    return `${weekAnchor.toLocaleDateString()} – ${end.toLocaleDateString()}`;
  }, [weekAnchor]);

  const filteredLocalities = useMemo(
    () => localities.filter((loc) => !clientId || String(loc.clientId) === clientId),
    [localities, clientId]
  );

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
      const result = await apiGet<PaginatedList<VisitRecord>>(`/visits?${params}`);
      setItems(result.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load visits.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [weekFrom, weekTo, statusFilter]);

  useEffect(() => {
    if (companyRole) void load();
    else setLoading(false);
  }, [companyRole, load]);

  const loadFormOptions = async () => {
    try {
      const [maidRes, clientRes, localityRes] = await Promise.all([
        apiGet<PaginatedList<MaidOption>>('/maids?limit=100&sort=displayName&order=asc&active=true'),
        apiGet<PaginatedList<ClientOption>>(
          '/clients?limit=100&sort=displayName&order=asc&active=true'
        ),
        apiGet<PaginatedList<LocalityOption>>('/localities?limit=100&sort=label&order=asc'),
      ]);
      setMaids(maidRes.items || []);
      setClients(clientRes.items || []);
      setLocalities(localityRes.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load form options.');
    }
  };

  const openCreate = async () => {
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    const end = new Date(start);
    end.setHours(end.getHours() + 2);
    setScheduledStart(toLocalInputValue(start));
    setScheduledEnd(toLocalInputValue(end));
    setMaidId('');
    setClientId('');
    setLocalityId('');
    setNotes('');
    setConflicts(null);
    setCreateOpen(true);
    await loadFormOptions();
  };

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setConflicts(null);
    try {
      await apiPost('/visits', {
        maidId,
        clientId,
        localityId,
        scheduledStart: new Date(scheduledStart).toISOString(),
        scheduledEnd: new Date(scheduledEnd).toISOString(),
        notes: notes.trim(),
      });
      pushToast({ tone: 'success', title: 'Visit scheduled' });
      setCreateOpen(false);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && Array.isArray(err.details?.conflicts)) {
        setConflicts(err.details.conflicts as VisitRecord[]);
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to create visit.');
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (visit: VisitRecord, status: string) => {
    try {
      await apiPatch(`/visits/${visit._id}`, { status });
      pushToast({ tone: 'success', title: 'Visit updated', message: status });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update visit.');
    }
  };

  const cancelVisit = async (visit: VisitRecord) => {
    try {
      await apiPost(`/visits/${visit._id}/cancel`, {});
      pushToast({ tone: 'info', title: 'Visit cancelled' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel visit.');
    }
  };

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

  if (!companyRole) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Visits' }]} />
        <p className="text-sm text-[var(--muted)]">Visits require a company membership.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Visits' }]} />
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)]">
              Schedule
            </h1>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Weekly visit list. Create, confirm, and track visit status.
            </p>
          </div>
          {canManage ? (
            <AccessPrimaryButton allowed onClick={() => void openCreate()}>
              Schedule visit
            </AccessPrimaryButton>
          ) : null}
        </div>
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
              {status}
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
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Locality</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-[var(--muted)]">
                    No visits this week.
                  </td>
                </tr>
              ) : (
                items.map((visit) => (
                  <tr key={visit._id} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-4 py-3 whitespace-nowrap">
                      {formatRange(visit.scheduledStart, visit.scheduledEnd)}
                    </td>
                    <td className="px-4 py-3">{visit.maid?.displayName || '—'}</td>
                    <td className="px-4 py-3">{visit.client?.displayName || '—'}</td>
                    <td className="px-4 py-3">{visit.locality?.label || '—'}</td>
                    <td className="px-4 py-3">
                      <span className="rounded-md bg-[var(--surface)] px-2 py-0.5 text-xs font-medium">
                        {visit.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        {canManage && visit.status === 'SCHEDULED' ? (
                          <button
                            type="button"
                            className="text-[var(--accent)] hover:underline"
                            onClick={() => void setStatus(visit, 'CONFIRMED')}
                          >
                            Confirm
                          </button>
                        ) : null}
                        {canCheckInOut &&
                        (visit.status === 'SCHEDULED' || visit.status === 'CONFIRMED') ? (
                          <button
                            type="button"
                            className="text-[var(--accent)] hover:underline"
                            onClick={() => void checkIn(visit)}
                          >
                            Check in
                          </button>
                        ) : null}
                        {canCheckInOut && visit.status === 'IN_PROGRESS' ? (
                          <button
                            type="button"
                            className="text-[var(--accent)] hover:underline"
                            onClick={() => void checkOut(visit)}
                          >
                            Check out
                          </button>
                        ) : null}
                        {canManage &&
                        !['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(visit.status) ? (
                          <button
                            type="button"
                            className="text-[var(--danger)] hover:underline"
                            onClick={() => void cancelVisit(visit)}
                          >
                            Cancel
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Schedule visit" size="lg">
        <form onSubmit={onCreate} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="visit-maid">
                Maid
              </label>
              <select
                id="visit-maid"
                required
                value={maidId}
                onChange={(e) => setMaidId(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              >
                <option value="">Select maid</option>
                {maids.map((maid) => (
                  <option key={maid._id} value={maid._id}>
                    {maid.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="visit-client">
                Client
              </label>
              <select
                id="visit-client"
                required
                value={clientId}
                onChange={(e) => {
                  setClientId(e.target.value);
                  setLocalityId('');
                }}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              >
                <option value="">Select client</option>
                {clients.map((client) => (
                  <option key={client._id} value={client._id}>
                    {client.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-sm font-medium" htmlFor="visit-locality">
                Locality
              </label>
              <select
                id="visit-locality"
                required
                value={localityId}
                onChange={(e) => setLocalityId(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
                disabled={!clientId}
              >
                <option value="">Select locality</option>
                {filteredLocalities.map((loc) => (
                  <option key={loc._id} value={loc._id}>
                    {loc.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="visit-start">
                Start
              </label>
              <input
                id="visit-start"
                type="datetime-local"
                required
                value={scheduledStart}
                onChange={(e) => setScheduledStart(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="visit-end">
                End
              </label>
              <input
                id="visit-end"
                type="datetime-local"
                required
                value={scheduledEnd}
                onChange={(e) => setScheduledEnd(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-sm font-medium" htmlFor="visit-notes">
                Notes
              </label>
              <textarea
                id="visit-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <AccessPrimaryButton allowed type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Create visit'}
          </AccessPrimaryButton>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(conflicts)}
        onClose={() => setConflicts(null)}
        title="Scheduling conflict"
        size="lg"
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--muted)]">
            One or more maids are already booked during this window. Choose a different time or
            maid, or review the conflicting visit(s) below.
          </p>
          <ul className="space-y-2">
            {(conflicts || []).map((visit) => (
              <li
                key={visit._id}
                className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
              >
                <p className="font-medium">
                  {formatRange(visit.scheduledStart, visit.scheduledEnd)}
                </p>
                <p className="mt-0.5">
                  {(visit.maids?.length
                    ? visit.maids.map((m) => m.displayName).join(', ')
                    : visit.maid?.displayName) || 'Maid'}{' '}
                  · {visit.client?.displayName || 'Client'}
                </p>
              </li>
            ))}
          </ul>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setConflicts(null)}
              className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--accent-soft)]"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
