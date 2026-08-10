"use client";

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { apiGet } from '@/lib/apiUtils';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { AccessPrimaryButton } from '@/components/ui/AccessControls';
import type { PaginatedList } from '@/lib/listTypes';

interface MaidOption {
  _id: string;
  displayName: string;
}

interface ClientOption {
  _id: string;
  displayName: string;
}

interface HoursRow {
  maidId: string | null;
  maidName: string | null;
  clientId: string | null;
  clientName: string | null;
  appointmentCount: number;
  hours: number;
  cost: number;
  currency: string;
}

interface HoursReport {
  from: string;
  to: string;
  groupBy: string;
  currency: string;
  totals: {
    appointmentCount: number;
    hours: number;
    cost: number;
    missingRateCount: number;
  };
  rows: HoursRow[];
}

function toDateInputValue(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function startOfMonth(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

function endOfMonth(d = new Date()) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
}

function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export default function HoursReportPage() {
  const { isCompanyStaff, isAdmin } = useAccess();
  const canViewReport = isCompanyStaff || isAdmin;

  const [from, setFrom] = useState(() => toDateInputValue(startOfMonth()));
  const [to, setTo] = useState(() => toDateInputValue(endOfMonth()));
  const [groupBy, setGroupBy] = useState('maid');
  const [maidId, setMaidId] = useState('');
  const [clientId, setClientId] = useState('');
  const [maids, setMaids] = useState<MaidOption[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [report, setReport] = useState<HoursReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOptions = useCallback(async () => {
    try {
      const [maidRes, clientRes] = await Promise.all([
        apiGet<PaginatedList<MaidOption>>('/maids?limit=100&sort=displayName&order=asc'),
        apiGet<PaginatedList<ClientOption>>('/clients?limit=100&sort=displayName&order=asc'),
      ]);
      setMaids(maidRes.items || []);
      setClients(clientRes.items || []);
    } catch {
      // Filters stay empty if options fail; report can still run.
    }
  }, []);

  const runReport = async (event?: FormEvent) => {
    event?.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const fromDate = new Date(`${from}T00:00:00`);
      const toDate = new Date(`${to}T23:59:59.999`);
      const params = new URLSearchParams({
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        groupBy,
      });
      if (maidId) params.set('maidId', maidId);
      if (clientId) params.set('clientId', clientId);
      const result = await apiGet<HoursReport>(`/reports/hours?${params}`);
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load report.');
      setReport(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!canViewReport) return;
    void loadOptions();
    void runReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial staff/admin load only
  }, [canViewReport]);

  if (!canViewReport) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Hours report' }]} />
        <p className="text-sm text-[var(--muted)]">
          Hours reports are available to company staff and administrators.
        </p>
      </div>
    );
  }

  const showMaid = groupBy.includes('maid');
  const showClient = groupBy.includes('client');

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Hours report' }]} />
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
          Hours & cost
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Completed visits: hours worked × maid hourly rate for the period.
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

      <form
        onSubmit={runReport}
        className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="hours-from">
            From
          </label>
          <input
            id="hours-from"
            type="date"
            required
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="hours-to">
            To
          </label>
          <input
            id="hours-to"
            type="date"
            required
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="hours-group">
            Group by
          </label>
          <select
            id="hours-group"
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value)}
            className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
          >
            <option value="maid">Maid</option>
            <option value="client">Client</option>
            <option value="maid,client">Maid + client</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="hours-maid">
            Maid filter
          </label>
          <select
            id="hours-maid"
            value={maidId}
            onChange={(e) => setMaidId(e.target.value)}
            className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
          >
            <option value="">All maids</option>
            {maids.map((maid) => (
              <option key={maid._id} value={maid._id}>
                {maid.displayName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium" htmlFor="hours-client">
            Client filter
          </label>
          <select
            id="hours-client"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
          >
            <option value="">All clients</option>
            {clients.map((client) => (
              <option key={client._id} value={client._id}>
                {client.displayName}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <AccessPrimaryButton allowed type="submit" disabled={loading}>
            {loading ? 'Loading…' : 'Run report'}
          </AccessPrimaryButton>
        </div>
      </form>

      {report ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[var(--border)] px-4 py-3">
              <p className="text-xs uppercase tracking-wide text-[var(--muted)]">Appointments</p>
              <p className="mt-1 text-2xl font-semibold">{report.totals.appointmentCount}</p>
            </div>
            <div className="rounded-xl border border-[var(--border)] px-4 py-3">
              <p className="text-xs uppercase tracking-wide text-[var(--muted)]">Hours</p>
              <p className="mt-1 text-2xl font-semibold">{report.totals.hours}</p>
            </div>
            <div className="rounded-xl border border-[var(--border)] px-4 py-3">
              <p className="text-xs uppercase tracking-wide text-[var(--muted)]">Cost</p>
              <p className="mt-1 text-2xl font-semibold">
                {formatMoney(report.totals.cost, report.currency)}
              </p>
            </div>
          </div>
          {report.totals.missingRateCount > 0 ? (
            <p className="text-sm text-amber-700">
              {report.totals.missingRateCount} appointment(s) had no matching rate period (cost counted as
              0).
            </p>
          ) : null}

          <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--surface)]">
                <tr>
                  {showMaid ? <th className="px-4 py-3 font-medium">Maid</th> : null}
                  {showClient ? <th className="px-4 py-3 font-medium">Client</th> : null}
                  <th className="px-4 py-3 font-medium">Appointments</th>
                  <th className="px-4 py-3 font-medium">Hours</th>
                  <th className="px-4 py-3 font-medium">Cost</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={(showMaid ? 1 : 0) + (showClient ? 1 : 0) + 3}
                      className="px-4 py-6 text-[var(--muted)]"
                    >
                      No completed visits in this period.
                    </td>
                  </tr>
                ) : (
                  report.rows.map((row, idx) => (
                    <tr
                      key={`${row.maidId || ''}-${row.clientId || ''}-${idx}`}
                      className="border-b border-[var(--border)] last:border-0"
                    >
                      {showMaid ? (
                        <td className="px-4 py-3">{row.maidName || '—'}</td>
                      ) : null}
                      {showClient ? (
                        <td className="px-4 py-3">{row.clientName || '—'}</td>
                      ) : null}
                      <td className="px-4 py-3">{row.appointmentCount}</td>
                      <td className="px-4 py-3">{row.hours}</td>
                      <td className="px-4 py-3">{formatMoney(row.cost, row.currency)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
