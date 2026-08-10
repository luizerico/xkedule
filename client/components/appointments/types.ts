export interface NamedRef {
  _id: string;
  displayName?: string;
  name?: string;
  label?: string;
  address?: string;
}

export interface AppointmentRecord {
  _id: string;
  status: string;
  scheduledStart: string;
  scheduledEnd: string;
  workDayStart?: string | null;
  workDayEnd?: string | null;
  dailyLogs?: AppointmentDailyLog[];
  actualStart?: string | null;
  actualEnd?: string | null;
  notes?: string;
  maid?: NamedRef | null;
  maids?: NamedRef[];
  client?: NamedRef | null;
  locality?: NamedRef | null;
  maidId: string;
  maidIds?: string[];
  teamGroupId?: string | null;
  clientId: string;
  localityId: string;
}

export interface AppointmentDailyLog {
  date: string;
  maidId?: string | null;
  actualStart?: string | null;
  actualEnd?: string | null;
  noShow?: boolean;
}

export const APPOINTMENT_STATUS_OPTIONS = [
  'SCHEDULED',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
] as const;

export type ViewMode = 'table' | 'calendar';
export type CalendarMode = 'day' | 'week' | 'month';

export function toLocalInputValue(iso: string | Date) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function startOfDay(d: Date) {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

export function endOfDay(d: Date) {
  const copy = startOfDay(d);
  copy.setDate(copy.getDate() + 1);
  copy.setMilliseconds(-1);
  return copy;
}

export function startOfWeek(d: Date) {
  const copy = new Date(d);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setHours(0, 0, 0, 0);
  copy.setDate(copy.getDate() + diff);
  return copy;
}

export function endOfWeek(d: Date) {
  const start = startOfWeek(d);
  const end = new Date(start);
  end.setDate(start.getDate() + 7);
  end.setMilliseconds(-1);
  return end;
}

export function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function endOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
}

export function formatRange(start: string, end: string) {
  const s = new Date(start);
  const e = new Date(end);
  const sameDay =
    s.getFullYear() === e.getFullYear() &&
    s.getMonth() === e.getMonth() &&
    s.getDate() === e.getDate();
  if (sameDay) {
    return `${s.toLocaleString()} – ${e.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  return `${s.toLocaleString()} – ${e.toLocaleString()}`;
}

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function maidLabel(item: AppointmentRecord) {
  if (item.maids?.length) {
    return item.maids.map((m) => m.displayName || m.name).filter(Boolean).join(', ');
  }
  return item.maid?.displayName || item.maid?.name || '—';
}

/** Inclusive calendar-day coverage using half-open [start, end). */
export function appointmentCoversDay(item: AppointmentRecord, day: Date) {
  const dayStart = startOfDay(day).getTime();
  const nextDay = new Date(dayStart);
  nextDay.setDate(nextDay.getDate() + 1);
  const start = new Date(item.scheduledStart).getTime();
  const end = new Date(item.scheduledEnd).getTime();
  return start < nextDay.getTime() && end > dayStart;
}

export type AppointmentSpanRole = 'single' | 'start' | 'middle' | 'end';

export function appointmentSpanRole(
  item: AppointmentRecord,
  day: Date
): AppointmentSpanRole {
  const dayStart = startOfDay(day);
  const startDay = startOfDay(new Date(item.scheduledStart));
  const endInstant = new Date(item.scheduledEnd);
  let endDay = startOfDay(endInstant);
  if (endInstant.getTime() === endDay.getTime()) {
    endDay = new Date(endDay);
    endDay.setDate(endDay.getDate() - 1);
  }
  const same = startDay.getTime() === endDay.getTime();
  if (same) return 'single';
  if (dayStart.getTime() === startDay.getTime()) return 'start';
  if (dayStart.getTime() === endDay.getTime()) return 'end';
  return 'middle';
}

export function durationLabel(start: string, end: string) {
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const totalMinutes = Math.round(ms / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes && !days) parts.push(`${minutes}m`);
  return parts.join(' ') || '0m';
}

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

export function toDateKey(date: Date | string) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Calendar days covered by [start, end) half-open interval. */
export function coveredDateKeys(scheduledStart: string, scheduledEnd: string) {
  const start = new Date(scheduledStart);
  const end = new Date(scheduledEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return [] as string[];
  }
  const keys: string[] = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  if (end.getTime() === endDay.getTime()) {
    endDay.setDate(endDay.getDate() - 1);
  }
  while (cursor.getTime() <= endDay.getTime()) {
    keys.push(toDateKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return keys;
}

export function combineDateAndTime(dateKey: string, hhmm: string) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, h || 0, min || 0, 0, 0);
}
