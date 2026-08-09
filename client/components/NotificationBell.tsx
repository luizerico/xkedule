"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { apiGet } from '@/lib/apiUtils';
import { useAccess } from '@/components/AccessProvider';

/**
 * Compact unread badge + link for the app shell header / nav.
 */
export default function NotificationBell({ collapsed = false }: { collapsed?: boolean }) {
  const { companyRole } = useAccess();
  const [count, setCount] = useState(0);

  const load = useCallback(async () => {
    if (!companyRole) {
      setCount(0);
      return;
    }
    try {
      const result = await apiGet<{ count: number }>('/notifications/unread-count');
      setCount(result.count || 0);
    } catch {
      setCount(0);
    }
  }, [companyRole]);

  useEffect(() => {
    void load();
    if (!companyRole) return;
    const id = window.setInterval(() => void load(), 60000);
    return () => window.clearInterval(id);
  }, [companyRole, load]);

  if (!companyRole) return null;

  if (collapsed) {
    return (
      <Link
        href="/notifications"
        title={count > 0 ? `${count} unread notifications` : 'Notifications'}
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
        className="relative flex h-10 w-10 items-center justify-center rounded-md text-teal-50/85 hover:bg-teal-900 hover:text-white"
      >
        <BellIcon />
        {count > 0 ? (
          <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-400" aria-hidden />
        ) : null}
      </Link>
    );
  }

  return (
    <Link
      href="/notifications"
      className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm text-teal-50/85 hover:bg-teal-900 hover:text-white"
    >
      <span className="relative">
        <BellIcon className="h-4 w-4" />
        {count > 0 ? (
          <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-amber-400" aria-hidden />
        ) : null}
      </span>
      <span>Notifications</span>
      {count > 0 ? (
        <span className="ml-auto rounded-md bg-teal-900 px-1.5 py-0.5 text-xs text-white">
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </Link>
  );
}

function BellIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      className={className}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.75}
        d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2a2 2 0 0 1-.6 1.4L4 17h5"
      />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M9 17a3 3 0 0 0 6 0" />
    </svg>
  );
}
