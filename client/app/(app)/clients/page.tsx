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

interface ClientRecord {
  _id: string;
  displayName: string;
  active: boolean;
  userId?: string | null;
}

export default function ClientsPage() {
  const { pushToast } = useToast();
  const { isCompanyStaff } = useAccess();
  const [items, setItems] = useState<ClientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ClientRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: '100', sort: 'displayName', order: 'asc' });
      if (q.trim()) params.set('q', q.trim());
      const result = await apiGet<PaginatedList<ClientRecord>>(`/clients?${params}`);
      setItems(result.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load clients.');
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
      await apiPost('/clients', { displayName: displayName.trim(), active: true });
      pushToast({ tone: 'success', title: 'Client created', message: displayName });
      setCreateOpen(false);
      setDisplayName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create client.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (client: ClientRecord) => {
    try {
      await apiPatch(`/clients/${client._id}`, { active: !client.active });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update client.');
    }
  };

  const onDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await apiDelete(`/clients/${pendingDelete._id}`);
      pushToast({ tone: 'info', title: 'Client deleted', message: pendingDelete.displayName });
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete client.');
    } finally {
      setDeleting(false);
    }
  };

  if (!isCompanyStaff) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Clients' }]} />
        <p className="text-sm text-[var(--muted)]">Clients management requires OWNER or STAFF role.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Clients' }]} />
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)]">Clients</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">Company client profiles.</p>
          </div>
          <AccessPrimaryButton allowed onClick={() => setCreateOpen(true)}>
            Add client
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
                    No clients yet.
                  </td>
                </tr>
              ) : (
                items.map((client) => (
                  <tr key={client._id} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-4 py-3 font-medium">{client.displayName}</td>
                    <td className="px-4 py-3">{client.active ? 'Yes' : 'No'}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-3">
                        <button
                          type="button"
                          className="text-[var(--accent)] hover:underline"
                          onClick={() => void toggleActive(client)}
                        >
                          {client.active ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          className="text-[var(--danger)] hover:underline"
                          onClick={() => setPendingDelete(client)}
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

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Add client">
        <form onSubmit={onCreate} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="client-name">
              Display name
            </label>
            <input
              id="client-name"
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

      <ConfirmDeleteDialog
        isOpen={Boolean(pendingDelete)}
        title="Delete client?"
        itemLabel={pendingDelete?.displayName}
        description="Deleting a client also removes their localities."
        busy={deleting}
        onConfirm={onDelete}
        onClose={() => setPendingDelete(null)}
      />
    </div>
  );
}
