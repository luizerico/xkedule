'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useAccess } from '@/components/AccessProvider';
import Breadcrumbs from '@/components/ui/Breadcrumbs';
import AppointmentForm from '@/components/appointments/AppointmentForm';

function NewAppointmentContent() {
  const searchParams = useSearchParams();
  const { companyRole, isCompanyStaff } = useAccess();
  const canManage = Boolean(isCompanyStaff);

  const start = searchParams.get('start') || undefined;
  const end = searchParams.get('end') || undefined;

  if (!companyRole) {
    return (
      <p className="text-sm text-[var(--muted)]">Appointments require a company membership.</p>
    );
  }

  if (!canManage) {
    return (
      <p className="text-sm text-[var(--muted)]">
        You do not have permission to schedule appointments.
      </p>
    );
  }

  return (
    <AppointmentForm
      mode="create"
      initial={{
        scheduledStart: start,
        scheduledEnd: end,
      }}
    />
  );
}

export default function NewAppointmentPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="border-b border-[var(--border)] pb-6">
        <Breadcrumbs
          items={[
            { label: 'Home', href: '/' },
            { label: 'Appointments', href: '/appointments' },
            { label: 'Schedule' },
          ]}
        />
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
          Schedule appointment
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Set the time, client, location, and crew in one place.
        </p>
      </header>

      <Suspense fallback={<p className="text-sm text-[var(--muted)]">Loading…</p>}>
        <NewAppointmentContent />
      </Suspense>
    </div>
  );
}
