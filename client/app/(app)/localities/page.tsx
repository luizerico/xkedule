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

interface ClientOption {
  _id: string;
  displayName: string;
}

interface LocalityRecord {
  _id: string;
  clientId: string;
  label: string;
  address: string;
  notes: string;
  workDayStart?: string;
  workDayEnd?: string;
}

export default function LocalitiesPage() {
  const { pushToast } = useToast();
  const { isCompanyStaff } = useAccess();
  const [items, setItems] = useState<LocalityRecord[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [clientFilter, setClientFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [label, setLabel] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [workDayStart, setWorkDayStart] = useState('09:00');
  const [workDayEnd, setWorkDayEnd] = useState('17:00');
  const [saving, setSaving] = useState(false);

  const [editItem, setEditItem] = useState<LocalityRecord | null>(null);
  const [pendingDelete, setPendingDelete] = useState<LocalityRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const clientName = useCallback(
    (id: string) => clients.find((c) => c._id === id)?.displayName || id,
    [clients]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: '100', sort: 'label', order: 'asc' });
      if (q.trim()) params.set('q', q.trim());
      if (clientFilter) params.set('clientId', clientFilter);
      const [localities, clientList] = await Promise.all([
        apiGet<PaginatedList<LocalityRecord>>(`/localities?${params}`),
        apiGet<PaginatedList<ClientOption>>('/clients?limit=100&sort=displayName&order=asc'),
      ]);
      setItems(localities.items || []);
      setClients(clientList.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load localities.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [q, clientFilter]);

  useEffect(() => {
    if (isCompanyStaff) void load();
    else setLoading(false);
  }, [isCompanyStaff, load]);

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiPost('/localities', {
        clientId,
        label: label.trim(),
        address: address.trim(),
        notes: notes.trim(),
        workDayStart,
        workDayEnd,
      });
      pushToast({ tone: 'success', title: 'Locality created', message: label });
      setCreateOpen(false);
      setLabel('');
      setAddress('');
      setNotes('');
      setWorkDayStart('09:00');
      setWorkDayEnd('17:00');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create locality.');
    } finally {
      setSaving(false);
    }
  };

  const onEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editItem) return;
    setSaving(true);
    try {
      await apiPatch(`/localities/${editItem._id}`, {
        label: label.trim(),
        address: address.trim(),
        notes: notes.trim(),
        clientId,
        workDayStart,
        workDayEnd,
      });
      pushToast({ tone: 'success', title: 'Locality updated', message: label });
      setEditItem(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update locality.');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (item: LocalityRecord) => {
    setEditItem(item);
    setClientId(item.clientId);
    setLabel(item.label);
    setAddress(item.address || '');
    setNotes(item.notes || '');
    setWorkDayStart(item.workDayStart || '09:00');
    setWorkDayEnd(item.workDayEnd || '17:00');
  };

  const openCreate = () => {
    setCreateOpen(true);
    setClientId(clients[0]?._id || '');
    setLabel('');
    setAddress('');
    setNotes('');
    setWorkDayStart('09:00');
    setWorkDayEnd('17:00');
  };

  const onDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await apiDelete(`/localities/${pendingDelete._id}`);
      pushToast({ tone: 'info', title: 'Locality deleted', message: pendingDelete.label });
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete locality.');
    } finally {
      setDeleting(false);
    }
  };

  if (!isCompanyStaff) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Localities' }]} />
        <p className="text-sm text-[var(--muted)]">Localities require OWNER or STAFF role.</p>
      </div>
    );
  }

  const formFields = (
    <>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="loc-client">
          Client
        </label>
        <select
          id="loc-client"
          required
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        >
          <option value="" disabled>
            Select client
          </option>
          {clients.map((c) => (
            <option key={c._id} value={c._id}>
              {c.displayName}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="loc-label">
          Label
        </label>
        <input
          id="loc-label"
          required
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="loc-address">
          Address
        </label>
        <input
          id="loc-address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="loc-notes">
          Notes
        </label>
        <textarea
          id="loc-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="loc-work-start">
          Work day start
        </label>
        <input
          id="loc-work-start"
          type="time"
          required
          value={workDayStart}
          onChange={(e) => setWorkDayStart(e.target.value)}
          className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="loc-work-end">
          Work day end
        </label>
        <input
          id="loc-work-end"
          type="time"
          required
          value={workDayEnd}
          onChange={(e) => setWorkDayEnd(e.target.value)}
          className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        />
      </div>
    </>
  );

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Localities' }]} />
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)]">
              Localities
            </h1>
            <p className="mt-2 text-sm text-[var(--muted)]">Service sites linked to clients.</p>
          </div>
          <AccessPrimaryButton allowed onClick={openCreate} disabled={clients.length === 0}>
            Add locality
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
          placeholder="Search label or address"
          className="min-w-[12rem] flex-1 rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        />
        <select
          value={clientFilter}
          onChange={(e) => setClientFilter(e.target.value)}
          className="rounded-md border border-[var(--border)] px-3 py-2 text-sm"
        >
          <option value="">All clients</option>
          {clients.map((c) => (
            <option key={c._id} value={c._id}>
              {c.displayName}
            </option>
          ))}
        </select>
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
                <th className="px-4 py-3 font-medium">Label</th>
                <th className="px-4 py-3 font-medium">Client</th>
                <th className="px-4 py-3 font-medium">Address</th>
                <th className="px-4 py-3 font-medium">Work day</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-[var(--muted)]">
                    {clients.length === 0
                      ? 'Create a client before adding localities.'
                      : 'No localities yet.'}
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item._id} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-4 py-3 font-medium">{item.label}</td>
                    <td className="px-4 py-3">{clientName(item.clientId)}</td>
                    <td className="px-4 py-3">{item.address || '—'}</td>
                    <td className="px-4 py-3">
                      {item.workDayStart || '09:00'} – {item.workDayEnd || '17:00'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-3">
                        <button
                          type="button"
                          className="text-[var(--accent)] hover:underline"
                          onClick={() => openEdit(item)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="text-[var(--danger)] hover:underline"
                          onClick={() => setPendingDelete(item)}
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

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Add locality">
        <form onSubmit={onCreate} className="space-y-4">
          {formFields}
          <AccessPrimaryButton allowed type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Create'}
          </AccessPrimaryButton>
        </form>
      </Modal>

      <Modal isOpen={Boolean(editItem)} onClose={() => setEditItem(null)} title="Edit locality">
        <form onSubmit={onEdit} className="space-y-4">
          {formFields}
          <AccessPrimaryButton allowed type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </AccessPrimaryButton>
        </form>
      </Modal>

      <ConfirmDeleteDialog
        isOpen={Boolean(pendingDelete)}
        title="Delete locality?"
        itemLabel={pendingDelete?.label}
        busy={deleting}
        onConfirm={onDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
