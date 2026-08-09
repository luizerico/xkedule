"use client";

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { Modal } from '@/components/ui/Modal';
import ConfirmDeleteDialog from '@/components/ui/ConfirmDeleteDialog';
import { AccessPrimaryButton } from '@/components/ui/AccessControls';
import type { PaginatedList } from '@/lib/listTypes';

interface MaidRecord {
  _id: string;
  displayName: string;
  active: boolean;
  userId?: string | null;
}

interface RateRecord {
  _id: string;
  hourlyRate: number;
  currency: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
}

export default function MaidsPage() {
  const { pushToast } = useToast();
  const { isCompanyStaff } = useAccess();
  const [items, setItems] = useState<MaidRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [saving, setSaving] = useState(false);

  const [ratesMaid, setRatesMaid] = useState<MaidRecord | null>(null);
  const [rates, setRates] = useState<RateRecord[]>([]);
  const [rateHourly, setRateHourly] = useState('25');
  const [rateCurrency, setRateCurrency] = useState('USD');
  const [rateFrom, setRateFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [savingRate, setSavingRate] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<MaidRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: '100', sort: 'displayName', order: 'asc' });
      if (q.trim()) params.set('q', q.trim());
      const result = await apiGet<PaginatedList<MaidRecord>>(`/maids?${params}`);
      setItems(result.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load maids.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    if (isCompanyStaff) void load();
    else setLoading(false);
  }, [isCompanyStaff, load]);

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiPost('/maids', { displayName: displayName.trim(), active: true });
      pushToast({ tone: 'success', title: 'Maid created', message: displayName });
      setCreateOpen(false);
      setDisplayName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create maid.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (maid: MaidRecord) => {
    try {
      await apiPatch(`/maids/${maid._id}`, { active: !maid.active });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update maid.');
    }
  };

  const openRates = async (maid: MaidRecord) => {
    setRatesMaid(maid);
    setError(null);
    try {
      const result = await apiGet<PaginatedList<RateRecord>>(
        `/maids/${maid._id}/rates?limit=50&sort=effectiveFrom&order=desc`
      );
      setRates(result.items || []);
    } catch (err) {
      setRates([]);
      setError(err instanceof Error ? err.message : 'Failed to load rates.');
    }
  };

  const onAddRate = async (event: FormEvent) => {
    event.preventDefault();
    if (!ratesMaid) return;
    setSavingRate(true);
    try {
      await apiPost(`/maids/${ratesMaid._id}/rates`, {
        hourlyRate: Number(rateHourly),
        currency: rateCurrency,
        effectiveFrom: new Date(`${rateFrom}T00:00:00.000Z`).toISOString(),
      });
      pushToast({ tone: 'success', title: 'Rate added', message: `${rateCurrency} ${rateHourly}/hr` });
      await openRates(ratesMaid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add rate.');
    } finally {
      setSavingRate(false);
    }
  };

  const onDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await apiDelete(`/maids/${pendingDelete._id}`);
      pushToast({ tone: 'info', title: 'Maid deleted', message: pendingDelete.displayName });
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete maid.');
    } finally {
      setDeleting(false);
    }
  };

  if (!isCompanyStaff) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Maids' }]} />
        <p className="text-sm text-[var(--muted)]">Maids management requires OWNER or STAFF role.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Maids' }]} />
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)]">Maids</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Company maid profiles and hourly rate periods.
            </p>
          </div>
          <AccessPrimaryButton allowed onClick={() => setCreateOpen(true)}>
            Add maid
          </AccessPrimaryButton>
        </div>
      </header>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </div>
      ) : null}

      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by name"
          className="min-w-[12rem] flex-1 rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        />
        <AccessPrimaryButton allowed type="submit">
          Search
        </AccessPrimaryButton>
      </form>

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Loading…</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--border)] bg-[var(--surface)]">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Active</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-4 py-6 text-[var(--muted)]">
                    No maids yet.
                  </td>
                </tr>
              ) : (
                items.map((maid) => (
                  <tr key={maid._id} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-4 py-3 font-medium">{maid.displayName}</td>
                    <td className="px-4 py-3">{maid.active ? 'Yes' : 'No'}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-3">
                        <button
                          type="button"
                          className="text-[var(--accent)] hover:underline"
                          onClick={() => void openRates(maid)}
                        >
                          Rates
                        </button>
                        <button
                          type="button"
                          className="text-[var(--accent)] hover:underline"
                          onClick={() => void toggleActive(maid)}
                        >
                          {maid.active ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          className="text-[var(--danger)] hover:underline"
                          onClick={() => setPendingDelete(maid)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Add maid">
        <form onSubmit={onCreate} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="maid-name">
              Display name
            </label>
            <input
              id="maid-name"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
            />
          </div>
          <AccessPrimaryButton allowed type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Create'}
          </AccessPrimaryButton>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(ratesMaid)}
        onClose={() => setRatesMaid(null)}
        title={ratesMaid ? `Rates — ${ratesMaid.displayName}` : 'Rates'}
        size="lg"
      >
        <div className="space-y-6">
          <ul className="space-y-2 text-sm">
            {rates.length === 0 ? (
              <li className="text-[var(--muted)]">No rate periods yet.</li>
            ) : (
              rates.map((rate) => (
                <li key={rate._id} className="rounded-md border border-[var(--border)] px-3 py-2">
                  {rate.currency} {Number(rate.hourlyRate).toFixed(2)}/hr from{' '}
                  {new Date(rate.effectiveFrom).toLocaleDateString()}
                  {rate.effectiveTo
                    ? ` to ${new Date(rate.effectiveTo).toLocaleDateString()}`
                    : ' (open-ended)'}
                </li>
              ))
            )}
          </ul>
          <form onSubmit={onAddRate} className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="rate-amount">
                Hourly rate
              </label>
              <input
                id="rate-amount"
                type="number"
                min="0"
                step="0.01"
                required
                value={rateHourly}
                onChange={(e) => setRateHourly(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="rate-currency">
                Currency
              </label>
              <input
                id="rate-currency"
                required
                maxLength={3}
                value={rateCurrency}
                onChange={(e) => setRateCurrency(e.target.value.toUpperCase())}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="rate-from">
                Effective from
              </label>
              <input
                id="rate-from"
                type="date"
                required
                value={rateFrom}
                onChange={(e) => setRateFrom(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-3">
              <AccessPrimaryButton allowed type="submit" disabled={savingRate}>
                {savingRate ? 'Adding…' : 'Add rate'}
              </AccessPrimaryButton>
            </div>
          </form>
        </div>
      </Modal>

      <ConfirmDeleteDialog
        isOpen={Boolean(pendingDelete)}
        title="Delete maid?"
        itemLabel={pendingDelete?.displayName}
        busy={deleting}
        onConfirm={onDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
