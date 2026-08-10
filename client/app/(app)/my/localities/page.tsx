"use client";

import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '@/lib/apiUtils';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import type { PaginatedList } from '@/lib/listTypes';

interface LocalityRecord {
  _id: string;
  label: string;
  address?: string;
  notes?: string;
  workDayStart?: string;
  workDayEnd?: string;
}

export default function MyLocalitiesPage() {
  const { companyRole } = useAccess();
  const isClient = companyRole === 'CLIENT';

  const [items, setItems] = useState<LocalityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await apiGet<PaginatedList<LocalityRecord>>(
        '/localities?limit=100&sort=label&order=asc'
      );
      setItems(result.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load localities.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isClient) void load();
    else setLoading(false);
  }, [isClient, load]);

  if (!isClient) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'My localities' }]} />
        <p className="text-sm text-[var(--muted)]">This page is for client accounts.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'My localities' }]} />
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
          My localities
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Service sites linked to your client profile.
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

      {loading ? (
        <p className="text-sm text-[var(--muted)]">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">No localities on file yet.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((loc) => (
            <li
              key={loc._id}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4"
            >
              <h2 className="text-lg font-semibold text-[var(--foreground)]">{loc.label}</h2>
              {loc.address ? (
                <p className="mt-1 text-sm text-[var(--muted)]">{loc.address}</p>
              ) : null}
              <p className="mt-1 text-sm text-[var(--muted)]">
                Work day {loc.workDayStart || '09:00'} – {loc.workDayEnd || '17:00'}
              </p>
              {loc.notes ? (
                <p className="mt-2 text-sm text-[var(--foreground)]">{loc.notes}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
