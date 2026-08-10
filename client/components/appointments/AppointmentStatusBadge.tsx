"use client";

import type { ReactNode } from 'react';
import { APPOINTMENT_STATUS_OPTIONS } from './types';

export type AppointmentStatus = (typeof APPOINTMENT_STATUS_OPTIONS)[number] | string;

type StatusTone = {
  label: string;
  className: string;
  chipClassName: string;
  icon: (props: { className?: string }) => ReactNode;
};

function Icon({
  className = 'h-3.5 w-3.5',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

const STATUS_TONES: Record<string, StatusTone> = {
  SCHEDULED: {
    label: 'Scheduled',
    className: 'bg-slate-100 text-slate-700 ring-slate-200',
    chipClassName: 'border-slate-300 bg-slate-50 text-slate-800',
    icon: ({ className }) => (
      <Icon className={className}>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M3 10h18M8 3v4M16 3v4" />
      </Icon>
    ),
  },
  CONFIRMED: {
    label: 'Confirmed',
    className: 'bg-teal-100 text-teal-800 ring-teal-200',
    chipClassName: 'border-teal-300 bg-teal-50 text-teal-900',
    icon: ({ className }) => (
      <Icon className={className}>
        <path d="M20 6 9 17l-5-5" />
      </Icon>
    ),
  },
  IN_PROGRESS: {
    label: 'In progress',
    className: 'bg-amber-100 text-amber-900 ring-amber-200',
    chipClassName: 'border-amber-300 bg-amber-50 text-amber-950',
    icon: ({ className }) => (
      <Icon className={className}>
        <circle cx="12" cy="12" r="9" />
        <path d="M10 8.5v7l6-3.5-6-3.5z" />
      </Icon>
    ),
  },
  COMPLETED: {
    label: 'Completed',
    className: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
    chipClassName: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    icon: ({ className }) => (
      <Icon className={className}>
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 12.5 11 15l4.5-5" />
      </Icon>
    ),
  },
  CANCELLED: {
    label: 'Cancelled',
    className: 'bg-red-100 text-red-800 ring-red-200',
    chipClassName: 'border-red-300 bg-red-50 text-red-900',
    icon: ({ className }) => (
      <Icon className={className}>
        <circle cx="12" cy="12" r="9" />
        <path d="m9 9 6 6M15 9l-6 6" />
      </Icon>
    ),
  },
  NO_SHOW: {
    label: 'No show',
    className: 'bg-rose-100 text-rose-800 ring-rose-200',
    chipClassName: 'border-rose-300 bg-rose-50 text-rose-900',
    icon: ({ className }) => (
      <Icon className={className}>
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5.5 19a6.5 6.5 0 0 1 13 0" />
        <path d="m16.5 5.5 4 4M20.5 5.5l-4 4" />
      </Icon>
    ),
  },
};

const FALLBACK: StatusTone = {
  label: 'Unknown',
  className: 'bg-slate-100 text-slate-600 ring-slate-200',
  chipClassName: 'border-slate-300 bg-slate-50 text-slate-700',
  icon: ({ className }) => (
    <Icon className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4M12 16h.01" />
    </Icon>
  ),
};

export function getAppointmentStatusTone(status: AppointmentStatus): StatusTone {
  const key = String(status || '').toUpperCase();
  return STATUS_TONES[key] || { ...FALLBACK, label: key || FALLBACK.label };
}

interface AppointmentStatusBadgeProps {
  status: AppointmentStatus;
  /** Compact for calendar chips — icon + short tooltip via title. */
  compact?: boolean;
  className?: string;
}

export default function AppointmentStatusBadge({
  status,
  compact = false,
  className = '',
}: AppointmentStatusBadgeProps) {
  const tone = getAppointmentStatusTone(status);
  const IconNode = tone.icon;

  if (compact) {
    return (
      <span
        className={`inline-flex h-5 w-5 items-center justify-center rounded-full ring-1 ${tone.className} ${className}`}
        title={tone.label}
        aria-label={tone.label}
      >
        <IconNode className="h-3 w-3" />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${tone.className} ${className}`}
    >
      <IconNode className="h-3.5 w-3.5 shrink-0" />
      <span>{tone.label}</span>
    </span>
  );
}
