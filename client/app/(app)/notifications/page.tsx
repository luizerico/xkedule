"use client";

import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPatch, apiPost } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { AccessPrimaryButton } from '@/components/ui/AccessControls';
import type { PaginatedList } from '@/lib/listTypes';

interface NotificationRecord {
  _id: string;
  type: string;
  title: string;
  body?: string;
  payload?: Record<string, unknown>;
  readAt?: string | null;
  createdAt: string;
}

export default function NotificationsPage() {
  const { pushToast } = useToast();
  const { companyRole } = useAccess();
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        limit: '50',
        sort: 'createdAt',
        order: 'desc',
      });
      if (unreadOnly) params.set('unread', 'true');
      const result = await apiGet<PaginatedList<NotificationRecord>>(`/notifications?${params}`);
      setItems(result.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load notifications.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [unreadOnly]);

  useEffect(() => {
    if (companyRole) void load();
    else setLoading(false);
  }, [companyRole, load]);

  const markRead = async (item: NotificationRecord) => {
    if (item.readAt) return;
    try {
      await apiPatch(`/notifications/${item._id}/read`, {});
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark as read.');
    }
  };

  const markAllRead = async () => {
    try {
      await apiPost('/notifications/read-all', {});
      pushToast({ tone: 'success', title: 'All notifications marked read' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark all read.');
    }
  };

  if (!companyRole) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Notifications' }]} />
        <p className="text-sm text-[var(--muted)]">Notifications require a company membership.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Notifications' }]} />
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)]">
              Notifications
            </h1>
            <p className="mt-2 text-sm text-[var(--muted)]">
              In-app feed for appointment lifecycle updates.
            </p>
          </div>
          <AccessPrimaryButton allowed onClick={() => void markAllRead()}>
            Mark all read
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

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={unreadOnly}
          onChange={(e) => setUnreadOnly(e.target.checked)}
        />
        Unread only
      </label>

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">No notifications yet.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li
              key={item._id}
              className={`rounded-xl border border-[var(--border)] px-4 py-3 ${
                item.readAt ? 'bg-[var(--background)]' : 'bg-[var(--surface)]'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-[var(--foreground)]">{item.title}</p>
                  {item.body ? (
                    <p className="mt-1 text-sm text-[var(--muted)]">{item.body}</p>
                  ) : null}
                  <p className="mt-2 text-xs text-[var(--muted)]">
                    {item.type} · {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
                {!item.readAt ? (
                  <button
                    type="button"
                    className="text-sm text-[var(--accent)] hover:underline"
                    onClick={() => void markRead(item)}
                  >
                    Mark read
                  </button>
                ) : (
                  <span className="text-xs text-[var(--muted)]">Read</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
