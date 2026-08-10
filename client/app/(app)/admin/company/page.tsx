"use client";

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { Modal } from '@/components/ui/Modal';
import ConfirmDeleteDialog from '@/components/ui/ConfirmDeleteDialog';
import { AccessPrimaryButton } from '@/components/ui/AccessControls';

interface CompanyRecord {
  _id: string;
  name: string;
  status: string;
  timezone: string;
}

interface MemberRecord {
  _id: string;
  kind: 'STAFF' | 'MAID' | 'CLIENT';
  userId: string;
  user?: {
    _id: string;
    username: string;
    email: string;
    displayName?: string;
  };
}

export default function CompanyAdminPage() {
  const { pushToast } = useToast();
  const { company, isAdmin, isCompanyStaff, refresh } = useAccess();
  const searchParams = useSearchParams();
  const companyIdParam = searchParams.get('companyId');
  const companyId = companyIdParam || company?.id || null;
  const viewingOtherCompany = Boolean(companyIdParam && companyIdParam !== company?.id);
  const canManage = isAdmin || (isCompanyStaff && !viewingOtherCompany);

  const [companyData, setCompanyData] = useState<CompanyRecord | null>(null);
  const [members, setMembers] = useState<MemberRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [status, setStatus] = useState('ACTIVE');

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviting, setInviting] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<MemberRecord | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    if (!companyId) {
      setLoading(false);
      setError('No company selected.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [companyRes, membersRes] = await Promise.all([
        apiGet<{ company: CompanyRecord }>(`/companies/${companyId}`),
        apiGet<{ items: MemberRecord[] }>(`/companies/${companyId}/members`),
      ]);
      setCompanyData(companyRes.company);
      setName(companyRes.company.name);
      setTimezone(companyRes.company.timezone || 'UTC');
      setStatus(companyRes.company.status || 'ACTIVE');
      setMembers(membersRes.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load company.');
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!companyId) return;
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, string> = {
        name,
        timezone,
      };
      if (isAdmin) {
        payload.status = status;
      }
      const result = await apiPatch<{ company: CompanyRecord }>(`/companies/${companyId}`, payload);
      setCompanyData(result.company);
      pushToast({ tone: 'success', title: 'Company updated', message: 'Settings saved.' });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update company.');
    } finally {
      setSaving(false);
    }
  };

  const onInvite = async (event: FormEvent) => {
    event.preventDefault();
    if (!companyId) return;
    setInviting(true);
    setError(null);
    try {
      await apiPost(`/companies/${companyId}/members`, {
        email: inviteEmail.trim(),
      });
      pushToast({ tone: 'success', title: 'Staff added', message: inviteEmail });
      setInviteOpen(false);
      setInviteEmail('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add staff.');
    } finally {
      setInviting(false);
    }
  };

  const onRemove = async () => {
    if (!companyId || !pendingRemove) return;
    setRemoving(true);
    try {
      await apiDelete(`/companies/${companyId}/members/${pendingRemove._id}`);
      pushToast({ tone: 'info', title: 'Staff removed', message: 'Staff profile deleted.' });
      setPendingRemove(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove staff.');
    } finally {
      setRemoving(false);
    }
  };

  if (!companyId) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Company' }]} />
        <p className="text-sm text-[var(--muted)]">
          No company profile on this account. Admins can open a specific company from
          Admin → Companies.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Company' }]} />
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
          Company
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Manage tenant settings and Staff profiles linked to this company.
        </p>
        {viewingOtherCompany ? (
          <p className="mt-2 text-xs text-[var(--muted)]">Viewing as administrator.</p>
        ) : null}
      </header>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Loading…</p>
      ) : (
        <>
          <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="text-lg font-semibold text-[var(--foreground)]">Settings</h2>
            <form onSubmit={onSave} className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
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
              <div>
                <label className="mb-1 block text-sm font-medium" htmlFor="company-tz">
                  Timezone
                </label>
                <input
                  id="company-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
                />
              </div>
              {isAdmin ? (
                <div>
                  <label className="mb-1 block text-sm font-medium" htmlFor="company-status">
                    Status
                  </label>
                  <select
                    id="company-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                  </select>
                </div>
              ) : (
                <div>
                  <p className="mb-1 text-sm font-medium">Status</p>
                  <p className="text-sm text-[var(--muted)]">{companyData?.status}</p>
                </div>
              )}
              <div className="sm:col-span-2">
                <AccessPrimaryButton allowed={canManage} type="submit" disabled={saving || !canManage}>
                  {saving ? 'Saving…' : 'Save changes'}
                </AccessPrimaryButton>
              </div>
            </form>
          </section>

          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-[var(--foreground)]">Staff</h2>
              <AccessPrimaryButton allowed={canManage} onClick={() => setInviteOpen(true)}>
                Add staff
              </AccessPrimaryButton>
            </div>
            <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b border-[var(--border)] bg-[var(--surface)]">
                  <tr>
                    <th className="px-4 py-3 font-medium">User</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">Profile</th>
                    <th className="px-4 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {members.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-[var(--muted)]">
                        No linked profiles yet.
                      </td>
                    </tr>
                  ) : (
                    members.map((member) => (
                      <tr key={member._id} className="border-b border-[var(--border)] last:border-0">
                        <td className="px-4 py-3">
                          {member.user?.displayName || member.user?.username || member.userId}
                        </td>
                        <td className="px-4 py-3">{member.user?.email || '—'}</td>
                        <td className="px-4 py-3">{member.kind}</td>
                        <td className="px-4 py-3">
                          {canManage && member.kind === 'STAFF' ? (
                            <button
                              type="button"
                              className="text-[var(--danger)] hover:underline"
                              onClick={() => setPendingRemove(member)}
                            >
                              Remove
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <Modal isOpen={inviteOpen} onClose={() => setInviteOpen(false)} title="Add staff">
        <form onSubmit={onInvite} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="invite-email">
              Existing user email
            </label>
            <input
              id="invite-email"
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
            />
          </div>
          <p className="text-xs text-[var(--muted)]">
            Links the user as a Staff profile with VIEW/MANAGE/SCHEDULE/ASSOCIATE/REPORT/CHECK_IN
            access on this company.
          </p>
          <AccessPrimaryButton allowed type="submit" disabled={inviting}>
            {inviting ? 'Adding…' : 'Add staff'}
          </AccessPrimaryButton>
        </form>
      </Modal>

      <ConfirmDeleteDialog
        isOpen={Boolean(pendingRemove)}
        title="Remove staff?"
        description={
          pendingRemove
            ? `Remove ${pendingRemove.user?.username || pendingRemove.userId} from this company's staff?`
            : undefined
        }
        confirmLabel="Remove"
        busy={removing}
        onConfirm={onRemove}
        onClose={() => setPendingRemove(null)}
      />
    </div>
  );
}
