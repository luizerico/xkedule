"use client";

import type { AppointmentRecord } from './types';
import { formatRange, maidLabel } from './types';
import AppointmentStatusBadge from './AppointmentStatusBadge';

interface AppointmentTableProps {
  items: AppointmentRecord[];
  loading?: boolean;
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (page: number) => void;
  canManage?: boolean;
  canCheckInOut?: boolean;
  onSelect?: (item: AppointmentRecord) => void;
  onConfirm?: (item: AppointmentRecord) => void;
  onCancel?: (item: AppointmentRecord) => void;
  onUncancel?: (item: AppointmentRecord) => void;
  onUncomplete?: (item: AppointmentRecord) => void;
  onCheckIn?: (item: AppointmentRecord) => void;
  onCheckOut?: (item: AppointmentRecord) => void;
}

export default function AppointmentTable({
  items,
  loading,
  page,
  totalPages,
  total,
  onPageChange,
  canManage,
  canCheckInOut,
  onSelect,
  onConfirm,
  onCancel,
  onUncancel,
  onUncomplete,
  onCheckIn,
  onCheckOut,
}: AppointmentTableProps) {
  if (loading) {
    return <p className="text-sm text-[var(--muted)]">Loading…</p>;
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-[var(--border)] bg-[var(--surface)]">
            <tr>
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">Appointment</th>
              <th className="px-4 py-3 font-medium">Maid</th>
              <th className="px-4 py-3 font-medium">Locality</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-[var(--muted)]">
                  No appointments found.
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const name = item.client?.displayName || item.client?.name || 'Appointment';
                return (
                  <tr key={item._id} className="border-b border-[var(--border)] last:border-0">
                    <td className="whitespace-nowrap px-4 py-3">
                      {formatRange(item.scheduledStart, item.scheduledEnd)}
                    </td>
                    <td className="px-4 py-3">
                      {onSelect ? (
                        <button
                          type="button"
                          className="font-medium text-[var(--accent)] hover:underline"
                          onClick={() => onSelect(item)}
                        >
                          {name}
                        </button>
                      ) : (
                        name
                      )}
                    </td>
                    <td className="px-4 py-3">{maidLabel(item)}</td>
                    <td className="px-4 py-3">
                      {item.locality?.label || item.locality?.name || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <AppointmentStatusBadge status={item.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        {canManage && item.status === 'SCHEDULED' && onConfirm ? (
                          <button
                            type="button"
                            className="text-[var(--accent)] hover:underline"
                            onClick={() => onConfirm(item)}
                          >
                            Confirm
                          </button>
                        ) : null}
                        {canCheckInOut &&
                        (item.status === 'SCHEDULED' || item.status === 'CONFIRMED') &&
                        onCheckIn ? (
                          <button
                            type="button"
                            className="text-[var(--accent)] hover:underline"
                            onClick={() => onCheckIn(item)}
                          >
                            Check in
                          </button>
                        ) : null}
                        {canCheckInOut && item.status === 'IN_PROGRESS' && onCheckOut ? (
                          <button
                            type="button"
                            className="text-[var(--accent)] hover:underline"
                            onClick={() => onCheckOut(item)}
                          >
                            Check out
                          </button>
                        ) : null}
                        {canManage &&
                        !['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(item.status) &&
                        onCancel ? (
                          <button
                            type="button"
                            className="text-[var(--danger)] hover:underline"
                            onClick={() => onCancel(item)}
                          >
                            Cancel
                          </button>
                        ) : null}
                        {canManage && item.status === 'CANCELLED' && onUncancel ? (
                          <button
                            type="button"
                            className="text-[var(--accent)] hover:underline"
                            onClick={() => onUncancel(item)}
                          >
                            Uncancel
                          </button>
                        ) : null}
                        {canManage && item.status === 'COMPLETED' && onUncomplete ? (
                          <button
                            type="button"
                            className="text-[var(--accent)] hover:underline"
                            onClick={() => onUncomplete(item)}
                          >
                            Uncomplete
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--muted)]">
        <span>
          {total} appointment{total === 1 ? '' : 's'}
          {totalPages > 0 ? ` · page ${page} of ${totalPages}` : ''}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded-md border border-[var(--border)] px-3 py-1.5 disabled:opacity-40"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            Previous
          </button>
          <button
            type="button"
            className="rounded-md border border-[var(--border)] px-3 py-1.5 disabled:opacity-40"
            disabled={totalPages === 0 || page >= totalPages}
            onClick={() => onPageChange(page + 1)}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
