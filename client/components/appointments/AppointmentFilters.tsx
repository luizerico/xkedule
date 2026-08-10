"use client";

import { APPOINTMENT_STATUS_OPTIONS } from './types';
import { getAppointmentStatusTone } from './AppointmentStatusBadge';

interface Option {
  _id: string;
  label: string;
}

interface AppointmentFiltersProps {
  statusFilter: string;
  onStatusChange: (value: string) => void;
  maidFilter: string;
  onMaidChange: (value: string) => void;
  clientFilter: string;
  onClientChange: (value: string) => void;
  localityFilter: string;
  onLocalityChange: (value: string) => void;
  maids: Option[];
  clients: Option[];
  localities: Option[];
  showEntityFilters?: boolean;
}

export default function AppointmentFilters({
  statusFilter,
  onStatusChange,
  maidFilter,
  onMaidChange,
  clientFilter,
  onClientChange,
  localityFilter,
  onLocalityChange,
  maids,
  clients,
  localities,
  showEntityFilters = true,
}: AppointmentFiltersProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={statusFilter}
        onChange={(e) => onStatusChange(e.target.value)}
        className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm"
        aria-label="Filter by status"
      >
        <option value="">All statuses</option>
        {APPOINTMENT_STATUS_OPTIONS.map((status) => {
          const tone = getAppointmentStatusTone(status);
          return (
            <option key={status} value={status}>
              {tone.label}
            </option>
          );
        })}
      </select>
      {showEntityFilters ? (
        <>
          <select
            value={maidFilter}
            onChange={(e) => onMaidChange(e.target.value)}
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm"
            aria-label="Filter by maid"
          >
            <option value="">All maids</option>
            {maids.map((m) => (
              <option key={m._id} value={m._id}>
                {m.label}
              </option>
            ))}
          </select>
          <select
            value={clientFilter}
            onChange={(e) => onClientChange(e.target.value)}
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm"
            aria-label="Filter by client"
          >
            <option value="">All clients</option>
            {clients.map((c) => (
              <option key={c._id} value={c._id}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            value={localityFilter}
            onChange={(e) => onLocalityChange(e.target.value)}
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm"
            aria-label="Filter by locality"
          >
            <option value="">All localities</option>
            {localities.map((l) => (
              <option key={l._id} value={l._id}>
                {l.label}
              </option>
            ))}
          </select>
        </>
      ) : null}
    </div>
  );
}
