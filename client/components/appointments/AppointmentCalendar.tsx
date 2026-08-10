'use client';

import { useMemo } from 'react';
import type { AppointmentRecord, AppointmentSpanRole, CalendarMode } from './types';
import {
  appointmentCoversDay,
  appointmentSpanRole,
  endOfMonth,
  formatTime,
  maidLabel,
  startOfMonth,
  startOfWeek,
} from './types';
import AppointmentStatusBadge, {
  getAppointmentStatusTone,
} from './AppointmentStatusBadge';

interface AppointmentCalendarProps {
  items: AppointmentRecord[];
  loading?: boolean;
  mode: CalendarMode;
  anchor: Date;
  onSelect?: (item: AppointmentRecord) => void;
}

function EventChip({
  item,
  onSelect,
  compact,
  spanRole = 'single',
}: {
  item: AppointmentRecord;
  onSelect?: (item: AppointmentRecord) => void;
  compact?: boolean;
  spanRole?: AppointmentSpanRole;
}) {
  const tone = getAppointmentStatusTone(item.status);
  const clientName = item.client?.displayName || item.client?.name || 'Client';

  let timeLabel = `${formatTime(item.scheduledStart)} – ${formatTime(item.scheduledEnd)}`;
  if (spanRole === 'start') {
    timeLabel = `${formatTime(item.scheduledStart)} →`;
  } else if (spanRole === 'middle') {
    timeLabel = 'Continues';
  } else if (spanRole === 'end') {
    timeLabel = `→ ${formatTime(item.scheduledEnd)}`;
  } else if (compact) {
    timeLabel = formatTime(item.scheduledStart);
  }

  const rounded =
    spanRole === 'start'
      ? 'rounded-l-md rounded-r-sm'
      : spanRole === 'end'
        ? 'rounded-r-md rounded-l-sm'
        : spanRole === 'middle'
          ? 'rounded-sm'
          : 'rounded-md';

  return (
    <button
      type="button"
      onClick={() => onSelect?.(item)}
      title={`${clientName} · ${formatTime(item.scheduledStart)} – ${formatTime(item.scheduledEnd)}`}
      className={`w-full border text-left transition hover:brightness-[0.98] ${tone.chipClassName} ${rounded} ${
        compact ? 'px-1.5 py-1 text-[11px] leading-tight' : 'px-2 py-1.5 text-xs'
      } ${spanRole !== 'single' ? 'border-l-2 border-l-[var(--accent)]' : ''}`}
    >
      <span className="flex items-start gap-1.5">
        <AppointmentStatusBadge status={item.status} compact className="mt-0.5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{timeLabel}</span>
          <span className="mt-0.5 block truncate opacity-80">
            {clientName}
            {!compact ? ` · ${maidLabel(item)}` : ''}
          </span>
        </span>
      </span>
    </button>
  );
}

function itemsForDay(items: AppointmentRecord[], day: Date) {
  return items
    .filter((item) => appointmentCoversDay(item, day))
    .sort(
      (a, b) =>
        new Date(a.scheduledStart).getTime() - new Date(b.scheduledStart).getTime()
    );
}

export default function AppointmentCalendar({
  items,
  loading,
  mode,
  anchor,
  onSelect,
}: AppointmentCalendarProps) {
  const dayItems = useMemo(() => itemsForDay(items, anchor), [items, anchor]);

  const weekDays = useMemo(() => {
    const start = startOfWeek(anchor);
    return Array.from({ length: 7 }, (_, i) => {
      const day = new Date(start);
      day.setDate(start.getDate() + i);
      return day;
    });
  }, [anchor]);

  const monthCells = useMemo(() => {
    const monthStart = startOfMonth(anchor);
    const gridStart = startOfWeek(monthStart);
    const monthEnd = endOfMonth(anchor);
    const cells: Date[] = [];
    const cursor = new Date(gridStart);
    while (cursor <= monthEnd || cells.length % 7 !== 0 || cells.length < 28) {
      cells.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
      if (cells.length >= 42) break;
    }
    while (cells.length % 7 !== 0) {
      cells.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    return cells;
  }, [anchor]);

  if (loading) {
    return <p className="text-sm text-[var(--muted)]">Loading…</p>;
  }

  if (mode === 'day') {
    return (
      <div className="space-y-2 rounded-xl border border-[var(--border)] p-4">
        <h2 className="text-sm font-semibold text-[var(--foreground)]">
          {anchor.toLocaleDateString(undefined, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
        </h2>
        {dayItems.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">No appointments this day.</p>
        ) : (
          <div className="space-y-2">
            {dayItems.map((item) => (
              <EventChip
                key={item._id}
                item={item}
                onSelect={onSelect}
                spanRole={appointmentSpanRole(item, anchor)}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (mode === 'week') {
    return (
      <div className="grid gap-2 md:grid-cols-7">
        {weekDays.map((day) => {
          const dayAppointments = itemsForDay(items, day);
          return (
            <div
              key={day.toISOString()}
              className="min-h-[8rem] rounded-xl border border-[var(--border)] p-2"
            >
              <p className="mb-2 text-xs font-semibold text-[var(--foreground)]">
                {day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
              </p>
              <div className="space-y-1.5">
                {dayAppointments.length === 0 ? (
                  <p className="text-[11px] text-[var(--muted)]">—</p>
                ) : (
                  dayAppointments.map((item) => (
                    <EventChip
                      key={item._id}
                      item={item}
                      onSelect={onSelect}
                      compact
                      spanRole={appointmentSpanRole(item, day)}
                    />
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
      <div className="grid min-w-[40rem] grid-cols-7 border-b border-[var(--border)] bg-[var(--surface)] text-center text-xs font-medium">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label) => (
          <div key={label} className="px-2 py-2">
            {label}
          </div>
        ))}
      </div>
      <div className="grid min-w-[40rem] grid-cols-7">
        {monthCells.map((day) => {
          const inMonth = day.getMonth() === anchor.getMonth();
          const dayAppointments = itemsForDay(items, day);
          return (
            <div
              key={day.toISOString()}
              className={`min-h-[5.5rem] border-b border-r border-[var(--border)] p-1.5 ${
                inMonth ? 'bg-[var(--background)]' : 'bg-[var(--surface)]/60'
              }`}
            >
              <p
                className={`mb-1 text-xs ${
                  inMonth ? 'font-semibold text-[var(--foreground)]' : 'text-[var(--muted)]'
                }`}
              >
                {day.getDate()}
              </p>
              <div className="space-y-1">
                {dayAppointments.slice(0, 3).map((item) => (
                  <EventChip
                    key={item._id}
                    item={item}
                    onSelect={onSelect}
                    compact
                    spanRole={appointmentSpanRole(item, day)}
                  />
                ))}
                {dayAppointments.length > 3 ? (
                  <p className="text-[10px] text-[var(--muted)]">
                    +{dayAppointments.length - 3} more
                  </p>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
