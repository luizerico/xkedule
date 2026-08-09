"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiGet, apiPost } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { Modal } from '@/components/ui/Modal';
import { AccessPrimaryButton } from '@/components/ui/AccessControls';
import type { PaginatedList } from '@/lib/listTypes';

interface CompanyRecord {
  _id: string;
  name: string;
  status: string;
  timezone: string;
  createdAt?: string;
}

interface UserOption {
  _id: string;
  username: string;
  email: string;
}

const COMPANY_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;

export default function AdminCompaniesPage() {
  const { pushToast } = useToast();
  const { isAdmin } = useAccess();

  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [status, setStatus] = useState<(typeof COMPANY_STATUSES)[number]>('ACTIVE');
  const [ownerQuery, setOwnerQuery] = useState('');
  const [ownerResults, setOwnerResults] = useState<UserOption[]>([]);
  const [ownerSearching, setOwnerSearching] = useState(false);
  const [selectedOwner, setSelectedOwner] = useState<UserOption | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await apiGet<PaginatedList<CompanyRecord>>(
        '/companies?limit=100&sort=name&order=asc'
      );
      setCompanies(result.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load companies.');
      setCompanies([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setName('');
    setTimezone('UTC');
    setStatus('ACTIVE');
    setOwnerQuery('');
    setOwnerResults([]);
    setSelectedOwner(null);
  };

  const openCreate = () => {
    resetForm();
    setCreateOpen(true);
  };

  const searchOwners = async () => {
    const q = ownerQuery.trim();
    if (!q) {
      setOwnerResults([]);
      return;
    }
    setOwnerSearching(true);
    try {
      const result = await apiGet<PaginatedList<UserOption>>(
        `/users?q=${encodeURIComponent(q)}&limit=5`
      );
      setOwnerResults(result.items || []);
    } catch {
      setOwnerResults([]);
    } finally {
      setOwnerSearching(false);
    }
  };

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiPost('/companies', {
        name: name.trim(),
        timezone: timezone.trim() || 'UTC',
        status,
        ownerUserId: selectedOwner?._id,
      });
      pushToast({
        tone: 'success',
        title: 'Company created',
        message: selectedOwner
          ? `${name} was created with ${selectedOwner.username} as staff.`
          : `${name} was created.`,
      });
      setCreateOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create company.');
    } finally {
      setSaving(false);
    }
  };

  const statusBadgeClass = useMemo(
    () => (value: string) =>
      value === 'SUSPENDED'
        ? 'bg-red-50 text-red-700 border-red-200'
        : 'bg-emerald-50 text-emerald-700 border-emerald-200',
    []
  );

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Companies' }]} />
        <p className="text-sm text-[var(--muted)]">Company management is restricted to administrators.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'Admin', href: '/admin' },
            { label: 'Companies' },
          ]}
        />
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)]">
              Companies
            </h1>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Tenant companies with staff, maids, clients, and localities.
            </p>
          </div>
          <AccessPrimaryButton allowed onClick={openCreate}>
            Create company
          </AccessPrimaryButton>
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

      <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--surface)]">
            <tr>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Timezone</th>
              <th className="px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-[var(--muted)]">
                  Loading…
                </td>
              </tr>
            ) : companies.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-[var(--muted)]">
                  No companies yet.
                </td>
              </tr>
            ) : (
              companies.map((company) => (
                <tr key={company._id} className="border-b border-[var(--border)] last:border-0">
                  <td className="px-4 py-3 font-medium">{company.name}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-xs font-medium ${statusBadgeClass(
                        company.status
                      )}`}
                    >
                      {company.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">{company.timezone}</td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/company?companyId=${company._id}`}
                      className="text-[var(--accent)] hover:underline"
                    >
                      View
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create company">
        <form onSubmit={onCreate} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="company-name">
              Name
            </label>
            <input
              id="company-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="company-timezone">
                Timezone
              </label>
              <input
                id="company-timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="company-status">
                Status
              </label>
              <select
                id="company-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as (typeof COMPANY_STATUSES)[number])}
                className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
              >
                {COMPANY_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-md border border-[var(--border)] p-3">
            <p className="mb-2 text-sm font-medium">Owner / first staff (optional)</p>
            {selectedOwner ? (
              <div className="flex items-center justify-between rounded-md bg-[var(--accent-soft)]/40 px-3 py-2 text-sm">
                <span>
                  {selectedOwner.username} ({selectedOwner.email})
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedOwner(null)}
                  className="text-[var(--danger)] hover:underline"
                >
                  Remove
                </button>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <input
                    value={ownerQuery}
                    onChange={(e) => setOwnerQuery(e.target.value)}
                    placeholder="Search by username or email…"
                    className="flex-1 rounded-md border border-[var(--border)] px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void searchOwners()}
                    disabled={ownerSearching}
                    className="rounded-md border border-[var(--border)] px-3 py-2 text-sm hover:bg-[var(--accent-soft)]/40"
                  >
                    {ownerSearching ? 'Searching…' : 'Search'}
                  </button>
                </div>
                {ownerResults.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {ownerResults.map((user) => (
                      <li key={user._id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOwner(user);
                            setOwnerResults([]);
                          }}
                          className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-[var(--accent-soft)]"
                        >
                          {user.username} ({user.email})
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
            <p className="mt-2 text-xs text-[var(--muted)]">
              If selected, this user becomes a Staff profile with full VIEW/MANAGE/SCHEDULE/
              ASSOCIATE/REPORT/CHECK_IN/ADMIN access on this company.
            </p>
          </div>

          <AccessPrimaryButton allowed type="submit" disabled={saving}>
            {saving ? 'Creating…' : 'Create company'}
          </AccessPrimaryButton>
        </form>
      </Modal>
    </div>
  );
}
