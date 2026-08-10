'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { apiGet } from '@/lib/apiUtils';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import AppointmentForm from '@/components/appointments/AppointmentForm';
import type { AppointmentRecord } from '@/components/appointments/types';
import { toLocalInputValue } from '@/components/appointments/types';

export default function EditAppointmentPage() {
  const params = useParams();
  const id = String(params?.id || '');
  const { companyRole, isCompanyStaff } = useAccess();
  const canManage = Boolean(isCompanyStaff);

  const [appointment, setAppointment] = useState<AppointmentRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id || !companyRole) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const result = await apiGet<{ appointment: AppointmentRecord }>(`/appointments/${id}`);
        if (!cancelled) setAppointment(result.appointment || null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load appointment.');
          setAppointment(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, companyRole]);

  if (!companyRole) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'Appointments', href: '/appointments' },
            { label: 'Edit' },
          ]}
        />
        <p className="text-sm text-[var(--muted)]">Appointments require a company membership.</p>
      </div>
    );
  }

  if (!canManage) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Breadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'Appointments', href: '/appointments' },
            { label: 'Edit' },
          ]}
        />
        <p className="text-sm text-[var(--muted)]">
          You do not have permission to edit appointments.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'Appointments', href: '/appointments' },
            { label: 'Edit' },
          ]}
        />
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
          Edit appointment
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Update timing, location, or crew for this visit.
        </p>
      </header>

      {loading ? <p className="text-sm text-[var(--muted)]">Loading appointment…</p> : null}
      {error ? (
        <div
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          {error}
        </div>
      ) : null}
      {!loading && !error && appointment ? (
        <AppointmentForm
          mode="edit"
          initial={{
            _id: appointment._id,
            maidIds: (appointment.maidIds || []).map(String),
            teamGroupIds: appointment.teamGroupId ? [String(appointment.teamGroupId)] : [],
            clientId: String(appointment.clientId || ''),
            localityId: String(appointment.localityId || ''),
            scheduledStart: toLocalInputValue(appointment.scheduledStart),
            scheduledEnd: toLocalInputValue(appointment.scheduledEnd),
            workDayStart: appointment.workDayStart || undefined,
            workDayEnd: appointment.workDayEnd || undefined,
            notes: appointment.notes || '',
            status: appointment.status,
          }}
        />
      ) : null}
      {!loading && !error && !appointment ? (
        <p className="text-sm text-[var(--muted)]">Appointment not found.</p>
      ) : null}
    </div>
  );
}
