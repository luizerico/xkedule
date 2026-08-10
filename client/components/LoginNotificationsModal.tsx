"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiGet, apiPost } from '@/lib/apiUtils';
import { Modal } from '@/components/ui/Modal';
import { useAccess } from '@/components/AccessProvider';

const SESSION_DISMISS_KEY = 'login_notifications_shown_v1';

interface NotificationItem {
  _id: string;
  type: string;
  title: string;
  body: string;
  createdAt: string;
}

interface AppointmentItem {
  _id: string;
  scheduledStart: string;
  scheduledEnd: string;
  status: string;
  client?: { name?: string; displayName?: string } | null;
  locality?: { name?: string; label?: string; address?: string } | null;
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Shows once per login session (sessionStorage-gated): unread notifications for
 * everyone with a company profile, plus an upcoming-24h schedule for maids.
 */
export default function LoginNotificationsModal() {
  const { ready, profileKind, company } = useAccess();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [upcomingAppointments, setUpcomingAppointments] = useState<AppointmentItem[]>([]);

  const alreadyShown = useCallback(() => {
    if (typeof window === 'undefined') return true;
    try {
      return sessionStorage.getItem(SESSION_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  }, []);

  const markShown = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.setItem(SESSION_DISMISS_KEY, '1');
    } catch {
      // ignore storage errors (private mode, etc.)
    }
  }, []);

  useEffect(() => {
    if (!ready || !company || alreadyShown()) return;

    let cancelled = false;
    setLoading(true);

    (async () => {
      try {
        const tasks: Promise<void>[] = [];

        tasks.push(
          apiGet<{ items: NotificationItem[] }>('/notifications?unread=true&limit=10')
            .then((result) => {
              if (!cancelled) setNotifications(result.items || []);
            })
            .catch(() => undefined)
        );

        if (profileKind === 'MAID') {
          const from = new Date();
          const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
          tasks.push(
            apiGet<{ items: AppointmentItem[] }>(
              `/appointments?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(
                to.toISOString()
              )}&sort=scheduledStart&order=asc&limit=10`
            )
              .then((result) => {
                if (!cancelled) setUpcomingAppointments(result.items || []);
              })
              .catch(() => undefined)
          );
        }

        await Promise.all(tasks);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // Only run once per mount after access is ready — sessionStorage prevents repeats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, company, profileKind]);

  useEffect(() => {
    if (loading || alreadyShown()) return;
    if (notifications.length > 0 || upcomingAppointments.length > 0) {
      setOpen(true);
      markShown();
    }
  }, [loading, notifications, upcomingAppointments, alreadyShown, markShown]);

  const handleClose = () => {
    setOpen(false);
  };

  const handleMarkAllRead = async () => {
    try {
      await apiPost('/notifications/read-all', {});
      setNotifications([]);
    } catch {
      // Ignore — user can retry from the notifications page.
    }
    setOpen(false);
  };

  if (!open) return null;

  return (
    <Modal isOpen={open} onClose={handleClose} title="What's new" size="lg">
      <div className="space-y-5">
        {notifications.length > 0 ? (
          <section>
            <h4 className="mb-2 text-sm font-semibold text-gray-900">
              Unread notifications ({notifications.length})
            </h4>
            <ul className="max-h-64 space-y-2 overflow-y-auto">
              {notifications.map((item) => (
                <li key={item._id} className="rounded-md border border-gray-200 p-3">
                  <p className="text-sm font-medium text-gray-900">{item.title}</p>
                  {item.body ? <p className="mt-0.5 text-sm text-gray-600">{item.body}</p> : null}
                  <p className="mt-1 text-xs text-gray-400">{formatWhen(item.createdAt)}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {profileKind === 'MAID' && upcomingAppointments.length > 0 ? (
          <section>
            <h4 className="mb-2 text-sm font-semibold text-gray-900">Your schedule — next 24 hours</h4>
            <ul className="max-h-64 space-y-2 overflow-y-auto">
              {upcomingAppointments.map((appointment) => (
                <li key={appointment._id} className="rounded-md border border-gray-200 p-3">
                  <p className="text-sm font-medium text-gray-900">
                    {formatWhen(appointment.scheduledStart)} – {formatWhen(appointment.scheduledEnd)}
                  </p>
                  <p className="mt-0.5 text-sm text-gray-600">
                    {appointment.client?.name || appointment.client?.displayName || 'Client'} ·{' '}
                    {appointment.locality?.name || appointment.locality?.label || 'Locality'}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--accent-soft)]"
          >
            Dismiss
          </button>
          <Link
            href="/notifications"
            onClick={handleClose}
            className="rounded-md border border-[var(--border)] px-4 py-2 text-center text-sm hover:bg-[var(--accent-soft)]"
          >
            Go to notifications
          </Link>
          {notifications.length > 0 ? (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-strong)]"
            >
              Mark all read
            </button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
