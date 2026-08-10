'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { AppointmentDailyLog, AppointmentRecord } from './types';
import {
  combineDateAndTime,
  coveredDateKeys,
  durationLabel,
  formatRange,
  maidLabel,
  toLocalInputValue,
} from './types';
import { Modal } from '@/components/ui/Modal';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import AppointmentStatusBadge from './AppointmentStatusBadge';

type PendingAction =
  | { type: 'cancel' }
  | { type: 'uncomplete' }
  | { type: 'check-in'; date: string; maidId: string; at: string; maidName: string }
  | { type: 'check-out'; date: string; maidId: string; at: string; checkInAt?: string; maidName: string }
  | { type: 'no-show'; date: string; maidId: string; maidName: string };

interface AppointmentDetailModalProps {
  item: AppointmentRecord | null;
  onClose: () => void;
  canManage?: boolean;
  canCheckInOut?: boolean;
  busy?: boolean;
  onConfirm?: (item: AppointmentRecord) => void | Promise<void>;
  onCancel?: (item: AppointmentRecord) => void | Promise<void>;
  onUncancel?: (item: AppointmentRecord) => void | Promise<void>;
  onUncomplete?: (item: AppointmentRecord) => void | Promise<void>;
  onCheckIn?: (
    item: AppointmentRecord,
    at: string,
    date: string,
    maidId: string
  ) => void | Promise<void>;
  onCheckOut?: (
    item: AppointmentRecord,
    at: string,
    checkInAt: string | undefined,
    date: string,
    maidId: string
  ) => void | Promise<void>;
  onMaidNoShow?: (
    item: AppointmentRecord,
    date: string,
    maidId: string
  ) => void | Promise<void>;
  onSaveActualTimes?: (
    item: AppointmentRecord,
    times: {
      date: string;
      maidId: string;
      actualStart?: string | null;
      actualEnd?: string | null;
    }
  ) => void | Promise<void>;
}

function MetaCard({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/50 p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
        {label}
      </p>
      <div className="mt-1.5 text-sm text-[var(--foreground)]">{children}</div>
    </div>
  );
}

function dayDefaults(item: AppointmentRecord, dateKey: string, log?: AppointmentDailyLog | null) {
  const workStart = item.workDayStart || '09:00';
  const workEnd = item.workDayEnd || '17:00';
  return {
    checkInAt: log?.actualStart
      ? toLocalInputValue(log.actualStart)
      : toLocalInputValue(combineDateAndTime(dateKey, workStart)),
    checkOutAt: log?.actualEnd
      ? toLocalInputValue(log.actualEnd)
      : toLocalInputValue(combineDateAndTime(dateKey, workEnd)),
  };
}

function rowKey(date: string, maidId: string) {
  return `${date}::${maidId}`;
}

export default function AppointmentDetailModal({
  item,
  onClose,
  canManage,
  canCheckInOut,
  busy,
  onConfirm,
  onCancel,
  onUncancel,
  onUncomplete,
  onCheckIn,
  onCheckOut,
  onMaidNoShow,
  onSaveActualTimes,
}: AppointmentDetailModalProps) {
  const router = useRouter();
  const [dayTimes, setDayTimes] = useState<
    Record<string, { checkInAt: string; checkOutAt: string }>
  >({});
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const crew = useMemo(() => {
    if (!item) return [] as Array<{ _id: string; name: string }>;
    if (item.maids?.length) {
      return item.maids.map((m) => ({
        _id: String(m._id),
        name: m.displayName || m.name || 'Maid',
      }));
    }
    if (item.maid?._id) {
      return [
        {
          _id: String(item.maid._id),
          name: item.maid.displayName || item.maid.name || 'Maid',
        },
      ];
    }
    return (item.maidIds || []).map((id) => ({ _id: String(id), name: 'Maid' }));
  }, [item]);

  const dayKeys = useMemo(() => {
    if (!item) return [] as string[];
    const fromLogs = [
      ...new Set((item.dailyLogs || []).map((log) => log.date).filter(Boolean)),
    ];
    if (fromLogs.length) return fromLogs;
    return coveredDateKeys(item.scheduledStart, item.scheduledEnd);
  }, [item]);

  useEffect(() => {
    if (!item) {
      setDayTimes({});
      setPendingAction(null);
      return;
    }
    const next: Record<string, { checkInAt: string; checkOutAt: string }> = {};
    for (const dateKey of dayKeys) {
      for (const maid of crew) {
        const log =
          item.dailyLogs?.find(
            (entry) => entry.date === dateKey && String(entry.maidId || '') === maid._id
          ) ||
          item.dailyLogs?.find((entry) => entry.date === dateKey && !entry.maidId) ||
          null;
        next[rowKey(dateKey, maid._id)] = dayDefaults(item, dateKey, log);
      }
    }
    setDayTimes(next);
  }, [item?._id, item?.dailyLogs, item?.workDayStart, item?.workDayEnd, dayKeys.join('|'), crew.map((m) => m._id).join('|')]);

  if (!item) return null;

  const clientName = item.client?.displayName || item.client?.name || 'Appointment';
  const duration = durationLabel(item.scheduledStart, item.scheduledEnd);
  const localityName = item.locality?.label || item.locality?.name || '—';

  const canConfirm = Boolean(canManage && item.status === 'SCHEDULED' && onConfirm);
  const canCancelAppt = Boolean(
    canManage &&
      !['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(item.status) &&
      onCancel
  );
  const canUncancel = Boolean(canManage && item.status === 'CANCELLED' && onUncancel);
  const canUncompleteAppt = Boolean(
    canManage && item.status === 'COMPLETED' && onUncomplete
  );
  const canEdit = Boolean(
    canManage && !['CANCELLED', 'NO_SHOW'].includes(item.status)
  );
  const activeForCheckInOut = !['CANCELLED', 'NO_SHOW'].includes(item.status);
  const canEditDayTimes = Boolean(canCheckInOut && onSaveActualTimes && activeForCheckInOut);
  const hasWorkflow = canConfirm || canCancelAppt || canUncancel || canUncompleteAppt;

  const goEdit = () => {
    onClose();
    router.push(`/appointments/${item._id}/edit`);
  };

  const fieldClass =
    'mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-sm';

  const updateDay = (
    dateKey: string,
    maidId: string,
    patch: Partial<{ checkInAt: string; checkOutAt: string }>
  ) => {
    const key = rowKey(dateKey, maidId);
    setDayTimes((prev) => ({
      ...prev,
      [key]: { ...prev[key], ...patch },
    }));
  };

  const findLog = (dateKey: string, maidId: string) =>
    item.dailyLogs?.find(
      (entry) => entry.date === dateKey && String(entry.maidId || '') === maidId
    ) ||
    item.dailyLogs?.find((entry) => entry.date === dateKey && !entry.maidId) ||
    null;

  return (
    <>
      <Modal isOpen={Boolean(item)} onClose={onClose} title={clientName} size="lg">
        <div className="space-y-5">
          <div className="min-w-0 space-y-2">
            <AppointmentStatusBadge status={item.status} />
            <p className="text-base font-medium text-[var(--foreground)]">
              {formatRange(item.scheduledStart, item.scheduledEnd)}
            </p>
            {duration ? (
              <p className="text-sm text-[var(--muted)]">Duration {duration}</p>
            ) : null}
            {item.workDayStart && item.workDayEnd ? (
              <p className="text-sm text-[var(--muted)]">
                Work day {item.workDayStart} – {item.workDayEnd}
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <MetaCard label="Crew">{maidLabel(item)}</MetaCard>
            <MetaCard label="Client">{clientName}</MetaCard>
            <MetaCard label="Location">
              <p>{localityName}</p>
              {item.locality?.address ? (
                <p className="mt-1 text-[var(--muted)]">{item.locality.address}</p>
              ) : null}
            </MetaCard>
            <MetaCard label="Days">
              {dayKeys.length} day{dayKeys.length === 1 ? '' : 's'} scheduled
            </MetaCard>
          </div>

          <div className="space-y-3 rounded-xl border border-[var(--border)] p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              Daily check-in / out by maid
            </p>
            <div className="space-y-4">
              {dayKeys.map((dateKey) => {
                const label = new Date(`${dateKey}T12:00:00`).toLocaleDateString(undefined, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                });
                return (
                  <div key={dateKey} className="space-y-2">
                    <p className="text-sm font-medium text-[var(--foreground)]">{label}</p>
                    {crew.map((maid) => {
                      const log = findLog(dateKey, maid._id);
                      const key = rowKey(dateKey, maid._id);
                      const times = dayTimes[key] || dayDefaults(item, dateKey, log);
                      const isNoShow = Boolean(log?.noShow);
                      const canCheckInDay = Boolean(
                        canCheckInOut &&
                          onCheckIn &&
                          activeForCheckInOut &&
                          item.status !== 'COMPLETED' &&
                          !isNoShow &&
                          !log?.actualStart &&
                          (item.status === 'SCHEDULED' ||
                            item.status === 'CONFIRMED' ||
                            item.status === 'IN_PROGRESS')
                      );
                      const canCheckOutDay = Boolean(
                        canCheckInOut &&
                          onCheckOut &&
                          activeForCheckInOut &&
                          item.status === 'IN_PROGRESS' &&
                          !isNoShow &&
                          !log?.actualEnd &&
                          (log?.actualStart || times.checkInAt)
                      );
                      const canMarkNoShow = Boolean(
                        canCheckInOut &&
                          onMaidNoShow &&
                          activeForCheckInOut &&
                          item.status !== 'COMPLETED' &&
                          !isNoShow &&
                          !log?.actualEnd
                      );
                      const statusLabel = isNoShow
                        ? 'No-show'
                        : log?.actualStart && log?.actualEnd
                          ? 'Complete'
                          : log?.actualStart
                            ? 'Checked in'
                            : 'Not started';

                      return (
                        <div
                          key={key}
                          className="rounded-lg border border-[var(--border)] bg-[var(--surface)]/40 p-3"
                        >
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-medium text-[var(--foreground)]">
                              {maid.name}
                            </p>
                            <p className="text-xs text-[var(--muted)]">{statusLabel}</p>
                          </div>
                          {!isNoShow ? (
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div>
                                <label
                                  className="block text-xs text-[var(--muted)]"
                                  htmlFor={`check-in-${key}`}
                                >
                                  Check-in
                                </label>
                                <input
                                  id={`check-in-${key}`}
                                  type="datetime-local"
                                  value={times.checkInAt}
                                  disabled={busy || (!canCheckInDay && !canEditDayTimes)}
                                  onChange={(e) =>
                                    updateDay(dateKey, maid._id, { checkInAt: e.target.value })
                                  }
                                  className={fieldClass}
                                />
                              </div>
                              <div>
                                <label
                                  className="block text-xs text-[var(--muted)]"
                                  htmlFor={`check-out-${key}`}
                                >
                                  Check-out
                                </label>
                                <input
                                  id={`check-out-${key}`}
                                  type="datetime-local"
                                  value={times.checkOutAt}
                                  disabled={
                                    busy ||
                                    (!canCheckOutDay &&
                                      !(canEditDayTimes && Boolean(log?.actualStart)))
                                  }
                                  onChange={(e) =>
                                    updateDay(dateKey, maid._id, { checkOutAt: e.target.value })
                                  }
                                  className={fieldClass}
                                />
                              </div>
                            </div>
                          ) : null}
                          <div className="mt-2 flex flex-wrap gap-2">
                            {canCheckInDay ? (
                              <button
                                type="button"
                                disabled={busy || !times.checkInAt}
                                className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                                onClick={() =>
                                  setPendingAction({
                                    type: 'check-in',
                                    date: dateKey,
                                    maidId: maid._id,
                                    at: times.checkInAt,
                                    maidName: maid.name,
                                  })
                                }
                              >
                                Check in
                              </button>
                            ) : null}
                            {canCheckOutDay ? (
                              <button
                                type="button"
                                disabled={busy || !times.checkOutAt}
                                className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                                onClick={() =>
                                  setPendingAction({
                                    type: 'check-out',
                                    date: dateKey,
                                    maidId: maid._id,
                                    at: times.checkOutAt,
                                    checkInAt: times.checkInAt,
                                    maidName: maid.name,
                                  })
                                }
                              >
                                Check out
                              </button>
                            ) : null}
                            {canMarkNoShow ? (
                              <button
                                type="button"
                                disabled={busy}
                                className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--danger)] hover:bg-red-50 disabled:opacity-50"
                                onClick={() =>
                                  setPendingAction({
                                    type: 'no-show',
                                    date: dateKey,
                                    maidId: maid._id,
                                    maidName: maid.name,
                                  })
                                }
                              >
                                No-show
                              </button>
                            ) : null}
                            {canEditDayTimes && !isNoShow && (log?.actualStart || log?.actualEnd) ? (
                              <button
                                type="button"
                                disabled={busy || !times.checkInAt}
                                className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                                onClick={() =>
                                  void onSaveActualTimes?.(item, {
                                    date: dateKey,
                                    maidId: maid._id,
                                    actualStart: times.checkInAt
                                      ? new Date(times.checkInAt).toISOString()
                                      : null,
                                    actualEnd: times.checkOutAt
                                      ? new Date(times.checkOutAt).toISOString()
                                      : null,
                                  })
                                }
                              >
                                Save times
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {item.notes ? (
            <div className="rounded-xl border border-[var(--border)] p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                Notes
              </p>
              <p className="mt-1.5 whitespace-pre-wrap text-sm text-[var(--foreground)]">
                {item.notes}
              </p>
            </div>
          ) : null}

          {hasWorkflow ? (
            <div className="space-y-2 border-t border-[var(--border)] pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
                Actions
              </p>
              <div className="flex flex-wrap gap-2">
                {canConfirm ? (
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                    onClick={() => void onConfirm?.(item)}
                  >
                    Confirm
                  </button>
                ) : null}
                {canCancelAppt ? (
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--danger)] hover:bg-red-50 disabled:opacity-50"
                    onClick={() => setPendingAction({ type: 'cancel' })}
                  >
                    Cancel
                  </button>
                ) : null}
                {canUncancel ? (
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                    onClick={() => void onUncancel?.(item)}
                  >
                    Uncancel
                  </button>
                ) : null}
                {canUncompleteAppt ? (
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                    onClick={() => setPendingAction({ type: 'uncomplete' })}
                  >
                    Uncomplete
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-4">
            <div>
              {canEdit ? (
                <button
                  type="button"
                  onClick={goEdit}
                  className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  Edit appointment
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--accent-soft)]"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(pendingAction)}
        onClose={() => setPendingAction(null)}
        busy={busy}
        title={
          pendingAction?.type === 'cancel'
            ? 'Cancel appointment?'
            : pendingAction?.type === 'uncomplete'
              ? 'Uncomplete appointment?'
              : pendingAction?.type === 'check-in'
                ? 'Confirm check-in?'
                : pendingAction?.type === 'check-out'
                  ? 'Confirm check-out?'
                  : pendingAction?.type === 'no-show'
                    ? 'Mark maid no-show?'
                    : ''
        }
        description={
          pendingAction?.type === 'cancel'
            ? `Cancel this appointment for ${clientName}? You can restore it later with Uncancel.`
            : pendingAction?.type === 'uncomplete'
              ? `Move this appointment back to In progress so attendance can be edited?`
              : pendingAction?.type === 'check-in'
                ? `Check in ${pendingAction.maidName} for ${pendingAction.date}?`
                : pendingAction?.type === 'check-out'
                  ? `Check out ${pendingAction.maidName} for ${pendingAction.date}?`
                  : pendingAction?.type === 'no-show'
                    ? `Mark ${pendingAction.maidName} as no-show for ${pendingAction.date}?`
                    : ''
        }
        confirmLabel={
          pendingAction?.type === 'cancel'
            ? 'Cancel appointment'
            : pendingAction?.type === 'uncomplete'
              ? 'Uncomplete'
              : pendingAction?.type === 'check-in'
                ? 'Check in'
                : pendingAction?.type === 'check-out'
                  ? 'Check out'
                  : pendingAction?.type === 'no-show'
                    ? 'Mark no-show'
                    : 'Confirm'
        }
        cancelLabel="Go back"
        tone={
          pendingAction?.type === 'cancel' || pendingAction?.type === 'no-show'
            ? 'danger'
            : 'accent'
        }
        onConfirm={async () => {
          if (!pendingAction) return;
          const action = pendingAction;
          setPendingAction(null);
          if (action.type === 'cancel') {
            await onCancel?.(item);
          } else if (action.type === 'uncomplete') {
            await onUncomplete?.(item);
          } else if (action.type === 'check-in') {
            await onCheckIn?.(item, action.at, action.date, action.maidId);
          } else if (action.type === 'check-out') {
            await onCheckOut?.(item, action.at, action.checkInAt, action.date, action.maidId);
          } else if (action.type === 'no-show') {
            await onMaidNoShow?.(item, action.date, action.maidId);
          }
        }}
      />
    </>
  );
}
