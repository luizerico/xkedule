'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPatch, apiPost } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import { AccessPrimaryButton } from '@/components/ui/AccessControls';
import type { PaginatedList } from '@/lib/listTypes';
import AppointmentFilters from '@/components/appointments/AppointmentFilters';
import AppointmentTable from '@/components/appointments/AppointmentTable';
import AppointmentCalendar from '@/components/appointments/AppointmentCalendar';
import AppointmentDetailModal from '@/components/appointments/AppointmentDetailModal';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import {
  type AppointmentRecord,
  type CalendarMode,
  type ViewMode,
  endOfDay,
  endOfMonth,
  endOfWeek,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from '@/components/appointments/types';

interface MaidOption {
  _id: string;
  displayName: string;
  active: boolean;
}

interface ClientOption {
  _id: string;
  displayName: string;
  active: boolean;
}

interface LocalityOption {
  _id: string;
  label: string;
  clientId: string;
}

const SESSION_VIEW_MODE_KEY = 'appointments_viewMode';
const SESSION_CALENDAR_MODE_KEY = 'appointments_calendarMode';
const SESSION_OPTIONS_OPEN_KEY = 'appointments_optionsOpen';

function readSessionViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'calendar';
  try {
    const value = sessionStorage.getItem(SESSION_VIEW_MODE_KEY);
    return value === 'table' || value === 'calendar' ? value : 'calendar';
  } catch {
    return 'calendar';
  }
}

function readSessionCalendarMode(): CalendarMode {
  if (typeof window === 'undefined') return 'month';
  try {
    const value = sessionStorage.getItem(SESSION_CALENDAR_MODE_KEY);
    return value === 'day' || value === 'week' || value === 'month' ? value : 'month';
  } catch {
    return 'month';
  }
}

function readSessionOptionsOpen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return sessionStorage.getItem(SESSION_OPTIONS_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSession(key: string, value: string) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function initialAnchor(viewMode: ViewMode, calendarMode: CalendarMode) {
  const now = new Date();
  if (viewMode === 'calendar' && calendarMode === 'day') return startOfDay(now);
  if (viewMode === 'calendar' && calendarMode === 'month') return startOfMonth(now);
  return startOfWeek(now);
}

export default function AppointmentsPage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const { isCompanyStaff, companyRole, selectedCompanyId } = useAccess();
  const canManage = isCompanyStaff;
  const canCheckInOut = isCompanyStaff || companyRole === 'MAID';

  const [viewMode, setViewMode] = useState<ViewMode>('calendar');
  const [calendarMode, setCalendarMode] = useState<CalendarMode>('month');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [prefsReady, setPrefsReady] = useState(false);
  const [anchor, setAnchor] = useState(() => startOfMonth(new Date()));
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [maidFilter, setMaidFilter] = useState('');
  const [clientFilter, setClientFilter] = useState('');
  const [localityFilter, setLocalityFilter] = useState('');

  useEffect(() => {
    const nextView = readSessionViewMode();
    const nextCalendar = readSessionCalendarMode();
    setViewMode(nextView);
    setCalendarMode(nextCalendar);
    setOptionsOpen(readSessionOptionsOpen());
    setAnchor(initialAnchor(nextView, nextCalendar));
    setPrefsReady(true);
  }, []);

  useEffect(() => {
    if (!prefsReady) return;
    writeSession(SESSION_VIEW_MODE_KEY, viewMode);
  }, [viewMode, prefsReady]);

  useEffect(() => {
    if (!prefsReady) return;
    writeSession(SESSION_CALENDAR_MODE_KEY, calendarMode);
  }, [calendarMode, prefsReady]);

  useEffect(() => {
    if (!prefsReady) return;
    writeSession(SESSION_OPTIONS_OPEN_KEY, optionsOpen ? '1' : '0');
  }, [optionsOpen, prefsReady]);

  const updateViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    setAnchor(initialAnchor(mode, calendarMode));
  };

  const updateCalendarMode = (mode: CalendarMode) => {
    setCalendarMode(mode);
    setAnchor(initialAnchor(viewMode, mode));
  };

  const [items, setItems] = useState<AppointmentRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [maids, setMaids] = useState<MaidOption[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [localities, setLocalities] = useState<LocalityOption[]>([]);

  const [selectedAppointment, setSelectedAppointment] = useState<AppointmentRecord | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [tableConfirm, setTableConfirm] = useState<
    | null
    | { type: 'cancel'; item: AppointmentRecord }
    | { type: 'check-in'; item: AppointmentRecord }
    | { type: 'check-out'; item: AppointmentRecord }
  >(null);

  const range = useMemo(() => {
    if (viewMode === 'calendar') {
      if (calendarMode === 'day') {
        return { from: startOfDay(anchor), to: endOfDay(anchor) };
      }
      if (calendarMode === 'month') {
        return {
          from: startOfWeek(startOfMonth(anchor)),
          to: endOfWeek(endOfMonth(anchor)),
        };
      }
      return { from: startOfWeek(anchor), to: endOfWeek(anchor) };
    }
    return { from: startOfWeek(anchor), to: endOfWeek(anchor) };
  }, [viewMode, calendarMode, anchor]);

  const rangeLabel = useMemo(() => {
    if (viewMode === 'calendar' && calendarMode === 'day') {
      return anchor.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    }
    if (viewMode === 'calendar' && calendarMode === 'month') {
      return anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }
    return `${range.from.toLocaleDateString()} – ${range.to.toLocaleDateString()}`;
  }, [viewMode, calendarMode, anchor, range]);

  const filteredLocalities = useMemo(() => {
    return localities.filter((loc) => !clientFilter || String(loc.clientId) === clientFilter);
  }, [localities, clientFilter]);

  const loadOptions = useCallback(async () => {
    try {
      const [maidRes, clientRes, localityRes] = await Promise.all([
        apiGet<PaginatedList<MaidOption>>('/maids?limit=100&sort=displayName&order=asc&active=true'),
        apiGet<PaginatedList<ClientOption>>(
          '/clients?limit=100&sort=displayName&order=asc&active=true'
        ),
        apiGet<PaginatedList<LocalityOption>>('/localities?limit=100&sort=label&order=asc'),
      ]);
      setMaids(maidRes.items || []);
      setClients(clientRes.items || []);
      setLocalities(localityRes.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load filter options.');
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        sort: 'scheduledStart',
        order: viewMode === 'table' ? 'desc' : 'asc',
      });
      if (viewMode === 'table') {
        params.set('page', String(page));
        params.set('limit', '25');
      } else {
        params.set('page', '1');
        params.set('limit', '500');
        params.set('from', range.from.toISOString());
        params.set('to', range.to.toISOString());
      }
      if (statusFilter) params.set('status', statusFilter);
      if (maidFilter) params.set('maidId', maidFilter);
      if (clientFilter) params.set('clientId', clientFilter);
      if (localityFilter) params.set('localityId', localityFilter);

      const result = await apiGet<PaginatedList<AppointmentRecord>>(`/appointments?${params}`);
      setItems(result.items || []);
      setTotal(result.pagination?.total || 0);
      setTotalPages(result.pagination?.totalPages || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load appointments.');
      setItems([]);
      setTotal(0);
      setTotalPages(0);
    } finally {
      setLoading(false);
    }
  }, [
    range,
    viewMode,
    page,
    statusFilter,
    maidFilter,
    clientFilter,
    localityFilter,
  ]);

  useEffect(() => {
    if (!prefsReady) return;
    if (companyRole) {
      void loadOptions();
      void load();
    } else {
      setLoading(false);
    }
  }, [companyRole, load, loadOptions, selectedCompanyId, prefsReady]);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, maidFilter, clientFilter, localityFilter, viewMode, calendarMode, anchor]);

  useEffect(() => {
    if (!selectedAppointment) return;
    const fresh = items.find((item) => item._id === selectedAppointment._id);
    if (fresh) setSelectedAppointment(fresh);
  }, [items, selectedAppointment?._id]);

  const setStatus = async (item: AppointmentRecord, status: string) => {
    setDetailBusy(true);
    try {
      const result = await apiPatch<{ appointment: AppointmentRecord }>(
        `/appointments/${item._id}`,
        { status }
      );
      pushToast({ tone: 'success', title: 'Appointment updated', message: status });
      if (result.appointment) setSelectedAppointment(result.appointment);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update appointment.');
    } finally {
      setDetailBusy(false);
    }
  };

  const cancelAppointment = async (item: AppointmentRecord) => {
    setDetailBusy(true);
    try {
      const result = await apiPost<{ appointment: AppointmentRecord }>(
        `/appointments/${item._id}/cancel`,
        {}
      );
      pushToast({ tone: 'info', title: 'Appointment cancelled' });
      if (result.appointment) setSelectedAppointment(result.appointment);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel appointment.');
    } finally {
      setDetailBusy(false);
    }
  };

  const uncancelAppointment = async (item: AppointmentRecord) => {
    setDetailBusy(true);
    try {
      const result = await apiPatch<{ appointment: AppointmentRecord }>(
        `/appointments/${item._id}`,
        { status: 'SCHEDULED' }
      );
      pushToast({ tone: 'success', title: 'Appointment restored' });
      if (result.appointment) setSelectedAppointment(result.appointment);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to uncancel appointment.');
    } finally {
      setDetailBusy(false);
    }
  };

  const uncompleteAppointment = async (item: AppointmentRecord) => {
    setDetailBusy(true);
    try {
      const result = await apiPatch<{ appointment: AppointmentRecord }>(
        `/appointments/${item._id}`,
        { status: 'IN_PROGRESS' }
      );
      pushToast({ tone: 'success', title: 'Appointment reopened' });
      if (result.appointment) setSelectedAppointment(result.appointment);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to uncomplete appointment.');
    } finally {
      setDetailBusy(false);
    }
  };

  const primaryMaidId = (item: AppointmentRecord) => {
    if (item.maidIds?.length === 1) return String(item.maidIds[0]);
    if (item.maids?.length === 1) return String(item.maids[0]._id);
    if (item.maid?._id) return String(item.maid._id);
    return '';
  };

  const checkIn = async (
    item: AppointmentRecord,
    at?: string,
    date?: string,
    maidId?: string
  ) => {
    const resolvedMaidId = maidId || primaryMaidId(item);
    if (!resolvedMaidId && (item.maidIds?.length || 0) > 1) {
      setSelectedAppointment(item);
      pushToast({
        tone: 'info',
        title: 'Select a maid',
        message: 'Open the appointment to check in each maid.',
      });
      return;
    }
    setDetailBusy(true);
    try {
      const body: { actualStart?: string; date?: string; maidId?: string } = {};
      if (at && !Number.isNaN(new Date(at).getTime())) {
        body.actualStart = new Date(at).toISOString();
      }
      if (date) body.date = date;
      if (resolvedMaidId) body.maidId = resolvedMaidId;
      const result = await apiPost<{ appointment: AppointmentRecord }>(
        `/appointments/${item._id}/check-in`,
        body
      );
      pushToast({ tone: 'success', title: 'Checked in' });
      if (result.appointment) setSelectedAppointment(result.appointment);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check in.');
    } finally {
      setDetailBusy(false);
    }
  };

  const checkOut = async (
    item: AppointmentRecord,
    at?: string,
    checkInAt?: string,
    date?: string,
    maidId?: string
  ) => {
    const resolvedMaidId = maidId || primaryMaidId(item);
    if (!resolvedMaidId && (item.maidIds?.length || 0) > 1) {
      setSelectedAppointment(item);
      pushToast({
        tone: 'info',
        title: 'Select a maid',
        message: 'Open the appointment to check out each maid.',
      });
      return;
    }
    setDetailBusy(true);
    try {
      const body: {
        actualEnd?: string;
        actualStart?: string;
        date?: string;
        maidId?: string;
      } = {};
      if (at && !Number.isNaN(new Date(at).getTime())) {
        body.actualEnd = new Date(at).toISOString();
      }
      if (checkInAt && !Number.isNaN(new Date(checkInAt).getTime())) {
        body.actualStart = new Date(checkInAt).toISOString();
      }
      if (date) body.date = date;
      if (resolvedMaidId) body.maidId = resolvedMaidId;
      const result = await apiPost<{ appointment: AppointmentRecord }>(
        `/appointments/${item._id}/check-out`,
        body
      );
      pushToast({ tone: 'success', title: 'Checked out' });
      if (result.appointment) setSelectedAppointment(result.appointment);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check out.');
    } finally {
      setDetailBusy(false);
    }
  };

  const markMaidNoShow = async (item: AppointmentRecord, date: string, maidId: string) => {
    setDetailBusy(true);
    try {
      const result = await apiPost<{ appointment: AppointmentRecord }>(
        `/appointments/${item._id}/maid-no-show`,
        { date, maidId }
      );
      pushToast({ tone: 'info', title: 'Maid marked no-show' });
      if (result.appointment) setSelectedAppointment(result.appointment);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark no-show.');
    } finally {
      setDetailBusy(false);
    }
  };

  const saveActualTimes = async (
    item: AppointmentRecord,
    times: {
      date?: string;
      maidId?: string;
      actualStart?: string | null;
      actualEnd?: string | null;
    }
  ) => {
    setDetailBusy(true);
    try {
      const result = await apiPatch<{ appointment: AppointmentRecord }>(
        `/appointments/${item._id}/actual-times`,
        times
      );
      pushToast({ tone: 'success', title: 'Times updated' });
      if (result.appointment) setSelectedAppointment(result.appointment);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update times.');
    } finally {
      setDetailBusy(false);
    }
  };

  const shiftAnchor = (delta: number) => {
    setAnchor((prev) => {
      const next = new Date(prev);
      if (viewMode === 'calendar' && calendarMode === 'day') {
        next.setDate(next.getDate() + delta);
        return startOfDay(next);
      }
      if (viewMode === 'calendar' && calendarMode === 'month') {
        return startOfMonth(new Date(next.getFullYear(), next.getMonth() + delta, 1));
      }
      next.setDate(next.getDate() + delta * 7);
      return startOfWeek(next);
    });
  };

  const goToday = () => {
    const now = new Date();
    if (viewMode === 'calendar' && calendarMode === 'day') setAnchor(startOfDay(now));
    else if (viewMode === 'calendar' && calendarMode === 'month') setAnchor(startOfMonth(now));
    else setAnchor(startOfWeek(now));
  };

  if (!companyRole) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Appointments' }]} />
        <p className="text-sm text-[var(--muted)]">Appointments require a company membership.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs items={[{ label: 'Home', href: '/' }, { label: 'Appointments' }]} />
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-[var(--foreground)]">
              Appointments
            </h1>
            <p className="mt-2 text-sm text-[var(--muted)]">
              Browse the schedule. Click an appointment to view details or edit.
            </p>
          </div>
          {canManage ? (
            <AccessPrimaryButton allowed onClick={() => router.push('/appointments/new')}>
              Schedule appointment
            </AccessPrimaryButton>
          ) : null}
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

      <div className="flex flex-wrap items-center gap-3">
        {viewMode === 'calendar' ? (
          <>
            <button
              type="button"
              className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]"
              onClick={() => shiftAnchor(-1)}
            >
              Previous
            </button>
            <button
              type="button"
              className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]"
              onClick={goToday}
            >
              Today
            </button>
            <button
              type="button"
              className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]"
              onClick={() => shiftAnchor(1)}
            >
              Next
            </button>
            <span className="text-sm font-medium text-[var(--foreground)]">{rangeLabel}</span>
          </>
        ) : (
          <span className="text-sm font-medium text-[var(--foreground)]">All appointments</span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-md border border-[var(--border)] p-0.5"
            role="group"
            aria-label="View mode"
          >
            {(['table', 'calendar'] as ViewMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`rounded px-3 py-1.5 text-sm capitalize ${
                  viewMode === mode
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--muted)] hover:bg-[var(--surface)]'
                }`}
                onClick={() => updateViewMode(mode)}
              >
                {mode}
              </button>
            ))}
          </div>
          {viewMode === 'calendar' ? (
            <div
              className="inline-flex rounded-md border border-[var(--border)] p-0.5"
              role="group"
              aria-label="Calendar range"
            >
              {(['day', 'week', 'month'] as CalendarMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`rounded px-3 py-1.5 text-sm capitalize ${
                    calendarMode === mode
                      ? 'bg-[var(--background)] font-medium text-[var(--foreground)]'
                      : 'text-[var(--muted)] hover:bg-[var(--background)]'
                  }`}
                  onClick={() => updateCalendarMode(mode)}
                >
                  {mode}
                </button>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)]"
            aria-expanded={optionsOpen}
            onClick={() => setOptionsOpen((open) => !open)}
          >
            {optionsOpen ? 'Hide filters' : 'Show filters'}
          </button>
        </div>
      </div>

      {optionsOpen ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)]/40 p-3">
          <AppointmentFilters
            statusFilter={statusFilter}
            onStatusChange={setStatusFilter}
            maidFilter={maidFilter}
            onMaidChange={setMaidFilter}
            clientFilter={clientFilter}
            onClientChange={(value) => {
              setClientFilter(value);
              setLocalityFilter('');
            }}
            localityFilter={localityFilter}
            onLocalityChange={setLocalityFilter}
            maids={maids.map((m) => ({ _id: m._id, label: m.displayName }))}
            clients={clients.map((c) => ({ _id: c._id, label: c.displayName }))}
            localities={filteredLocalities.map((l) => ({ _id: l._id, label: l.label }))}
          />
        </div>
      ) : null}

      {viewMode === 'table' ? (
        <AppointmentTable
          items={items}
          loading={loading}
          page={page}
          totalPages={totalPages}
          total={total}
          onPageChange={setPage}
          canManage={canManage}
          canCheckInOut={canCheckInOut}
          onSelect={setSelectedAppointment}
          onConfirm={(item) => void setStatus(item, 'CONFIRMED')}
          onCancel={(item) => setTableConfirm({ type: 'cancel', item })}
          onUncancel={(item) => void uncancelAppointment(item)}
          onUncomplete={(item) => void uncompleteAppointment(item)}
          onCheckIn={(item) => {
            if ((item.maidIds?.length || item.maids?.length || 0) > 1) {
              setSelectedAppointment(item);
              return;
            }
            setTableConfirm({ type: 'check-in', item });
          }}
          onCheckOut={(item) => {
            if ((item.maidIds?.length || item.maids?.length || 0) > 1) {
              setSelectedAppointment(item);
              return;
            }
            setTableConfirm({ type: 'check-out', item });
          }}
        />
      ) : (
        <AppointmentCalendar
          items={items}
          loading={loading}
          mode={calendarMode}
          anchor={anchor}
          onSelect={setSelectedAppointment}
        />
      )}

      <AppointmentDetailModal
        item={selectedAppointment}
        onClose={() => setSelectedAppointment(null)}
        canManage={canManage}
        canCheckInOut={canCheckInOut}
        busy={detailBusy}
        onConfirm={(item) => setStatus(item, 'CONFIRMED')}
        onCancel={cancelAppointment}
        onUncancel={uncancelAppointment}
        onUncomplete={uncompleteAppointment}
        onCheckIn={checkIn}
        onCheckOut={checkOut}
        onMaidNoShow={markMaidNoShow}
        onSaveActualTimes={saveActualTimes}
      />

      <ConfirmDialog
        isOpen={Boolean(tableConfirm)}
        onClose={() => setTableConfirm(null)}
        busy={detailBusy}
        title={
          tableConfirm?.type === 'cancel'
            ? 'Cancel appointment?'
            : tableConfirm?.type === 'check-in'
              ? 'Confirm check-in?'
              : 'Confirm check-out?'
        }
        description={
          tableConfirm?.type === 'cancel'
            ? `Cancel the appointment for ${
                tableConfirm.item.client?.displayName ||
                tableConfirm.item.client?.name ||
                'this client'
              }? You can restore it later with Uncancel.`
            : tableConfirm?.type === 'check-in'
              ? `Check in now for ${
                  tableConfirm.item.client?.displayName ||
                  tableConfirm.item.client?.name ||
                  'this appointment'
                }?`
              : tableConfirm
                ? `Check out now for ${
                    tableConfirm.item.client?.displayName ||
                    tableConfirm.item.client?.name ||
                    'this appointment'
                  }?`
                : ''
        }
        confirmLabel={
          tableConfirm?.type === 'cancel'
            ? 'Cancel appointment'
            : tableConfirm?.type === 'check-in'
              ? 'Check in'
              : 'Check out'
        }
        cancelLabel="Go back"
        tone={tableConfirm?.type === 'cancel' ? 'danger' : 'accent'}
        onConfirm={async () => {
          if (!tableConfirm) return;
          const action = tableConfirm;
          setTableConfirm(null);
          if (action.type === 'cancel') await cancelAppointment(action.item);
          else if (action.type === 'check-in') await checkIn(action.item);
          else await checkOut(action.item);
        }}
      />
    </div>
  );
}
