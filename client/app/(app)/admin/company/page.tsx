"use client";

import { FormEvent, useCallback, useEffect, useState } from 'react';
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
  role: string;
  userId: string;
  user?: {
    _id: string;
    username: string;
    email: string;
    displayName?: string;
  };
}

const ROLES = ['OWNER', 'STAFF', 'MAID', 'CLIENT'] as const;

export default function CompanyAdminPage() {
  const { pushToast } = useToast();
  const { company, companyRole, isCompanyStaff, refresh } = useAccess();
  const canManage = isCompanyStaff;
  const canRemove = companyRole === 'OWNER';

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
  const [inviteRole, setInviteRole] = useState<(typeof ROLES)[number]>('STAFF');
  const [inviting, setInviting] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<MemberRecord | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    if (!company?.id) {
      setLoading(false);
      setError('No company membership on this account.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [companyRes, membersRes] = await Promise.all([
        apiGet<{ company: CompanyRecord }>(`/companies/${company.id}`),
        apiGet<{ items: MemberRecord[] }>(`/companies/${company.id}/members`),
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
  }, [company?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!company?.id) return;
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, string> = { name, timezone };
      if (companyRole === 'OWNER') {
        payload.status = status;
      }
      const result = await apiPatch<{ company: CompanyRecord }>(`/companies/${company.id}`, payload);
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
    if (!company?.id) return;
    setInviting(true);
    setError(null);
    try {
      await apiPost(`/companies/${company.id}/members`, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      pushToast({ tone: 'success', title: 'Member added', message: inviteEmail });
      setInviteOpen(false);
      setInviteEmail('');
      setInviteRole('STAFF');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add member.');
    } finally {
      setInviting(false);
    }
  };

  const onRemove = async () => {
    if (!company?.id || !pendingRemove) return;
    setRemoving(true);
    try {
      await apiDelete(`/companies/${company.id}/members/${pendingRemove._id}`);
      pushToast({ tone: 'info', title: 'Member removed', message: 'Membership deleted.' });
      setPendingRemove(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove member.');
    } finally {
      setRemoving(false);
    }
  };

  if (!canManage) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Company' }]} />
        <p className="text-sm text-[var(--muted)]">Company settings require OWNER or STAFF role.</p>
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
          Manage your tenant settings and link users with company roles.
        </p>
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
              {companyRole === 'OWNER' ? (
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
                <AccessPrimaryButton allowed type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save changes'}
                </AccessPrimaryButton>
              </div>
            </form>
          </section>

          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-[var(--foreground)]">Members</h2>
              <AccessPrimaryButton allowed onClick={() => setInviteOpen(true)}>
                Add member
              </AccessPrimaryButton>
            </div>
            <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b border-[var(--border)] bg-[var(--surface)]">
                  <tr>
                    <th className="px-4 py-3 font-medium">User</th>
                    <th className="px-4 py-3 font-medium">Email</th>
                    <th className="px-4 py-3 font-medium">Role</th>
                    <th className="px-4 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {members.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-[var(--muted)]">
                        No members yet.
                      </td>
                    </tr>
                  ) : (
                    members.map((member) => (
                      <tr key={member._id} className="border-b border-[var(--border)] last:border-0">
                        <td className="px-4 py-3">
                          {member.user?.displayName || member.user?.username || member.userId}
                        </td>
                        <td className="px-4 py-3">{member.user?.email || '—'}</td>
                        <td className="px-4 py-3">{member.role}</td>
                        <td className="px-4 py-3">
                          {canRemove ? (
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

      <Modal isOpen={inviteOpen} onClose={() => setInviteOpen(false)} title="Add company member">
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
          <div>
            <label className="mb-1 block text-sm font-medium" htmlFor="invite-role">
              Role
            </label>
            <select
              id="invite-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as (typeof ROLES)[number])}
              className="w-full rounded-md border border-[var(--border)] px-3 py-2 text-sm"
            >
              {ROLES.filter((role) => companyRole === 'OWNER' || role !== 'OWNER').map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </div>
          <AccessPrimaryButton allowed type="submit" disabled={inviting}>
            {inviting ? 'Adding…' : 'Add member'}
          </AccessPrimaryButton>
        </form>
      </Modal>

      <ConfirmDeleteDialog
        isOpen={Boolean(pendingRemove)}
        title="Remove member?"
        description={
          pendingRemove
            ? `Remove ${pendingRemove.user?.username || pendingRemove.userId} from this company?`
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
