'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/apiUtils';
import { useToast } from '@/components/ToastProvider';
import { Modal } from '@/components/ui/Modal';
import { AccessPrimaryButton } from '@/components/ui/AccessControls';
import type { PaginatedList } from '@/lib/listTypes';
import AppointmentStatusBadge from './AppointmentStatusBadge';
import {
  type AppointmentRecord,
  durationLabel,
  formatRange,
  maidLabel,
  toLocalInputValue,
} from './types';

export interface MaidOption {
  _id: string;
  displayName: string;
  active: boolean;
}

export interface ClientOption {
  _id: string;
  displayName: string;
  active: boolean;
}

export interface LocalityOption {
  _id: string;
  label: string;
  clientId: string;
  workDayStart?: string;
  workDayEnd?: string;
}

export interface TeamGroupOption {
  _id: string;
  name: string;
  description?: string;
  maidIds: string[];
  maidCount: number;
}

export interface AppointmentFormInitial {
  _id?: string;
  maidIds?: string[];
  teamGroupIds?: string[];
  clientId?: string;
  localityId?: string;
  scheduledStart?: string;
  scheduledEnd?: string;
  workDayStart?: string | null;
  workDayEnd?: string | null;
  notes?: string;
  status?: string;
}

interface AppointmentFormProps {
  mode: 'create' | 'edit';
  initial?: AppointmentFormInitial;
  cancelHref?: string;
}

function defaultWindow(from?: string, to?: string) {
  if (from) {
    const start = new Date(from);
    if (!Number.isNaN(start.getTime())) {
      const end = to ? new Date(to) : new Date(start);
      if (!to || Number.isNaN(end.getTime()) || start >= end) {
        end.setTime(start.getTime());
        end.setHours(end.getHours() + 2);
      }
      return { start: toLocalInputValue(start), end: toLocalInputValue(end) };
    }
  }
  const start = new Date();
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 1);
  const end = new Date(start);
  end.setHours(end.getHours() + 2);
  return { start: toLocalInputValue(start), end: toLocalInputValue(end) };
}

export default function AppointmentForm({
  mode,
  initial,
  cancelHref = '/appointments',
}: AppointmentFormProps) {
  const router = useRouter();
  const { pushToast } = useToast();

  const defaults = defaultWindow(initial?.scheduledStart, initial?.scheduledEnd);

  const [maids, setMaids] = useState<MaidOption[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [localities, setLocalities] = useState<LocalityOption[]>([]);
  const [teamGroups, setTeamGroups] = useState<TeamGroupOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);

  const [selectedMaidIds, setSelectedMaidIds] = useState<string[]>(
    () => (initial?.maidIds || []).map(String)
  );
  const [selectedTeamGroupIds, setSelectedTeamGroupIds] = useState<string[]>(
    () => (initial?.teamGroupIds || []).map(String)
  );
  const [clientId, setClientId] = useState(initial?.clientId || '');
  const [localityId, setLocalityId] = useState(initial?.localityId || '');
  const [scheduledStart, setScheduledStart] = useState(defaults.start);
  const [scheduledEnd, setScheduledEnd] = useState(defaults.end);
  const [workDayStart, setWorkDayStart] = useState(initial?.workDayStart || '09:00');
  const [workDayEnd, setWorkDayEnd] = useState(initial?.workDayEnd || '17:00');
  const [notes, setNotes] = useState(initial?.notes || '');

  const [newTeamName, setNewTeamName] = useState('');
  const [savingTeam, setSavingTeam] = useState(false);
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<AppointmentRecord[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingOptions(true);
      try {
        const [maidRes, clientRes, localityRes, groupRes] = await Promise.all([
          apiGet<PaginatedList<MaidOption>>('/maids?limit=100&sort=displayName&order=asc&active=true'),
          apiGet<PaginatedList<ClientOption>>(
            '/clients?limit=100&sort=displayName&order=asc&active=true'
          ),
          apiGet<PaginatedList<LocalityOption>>('/localities?limit=200&sort=label&order=asc'),
          apiGet<{ items: TeamGroupOption[] }>('/team-groups'),
        ]);
        if (cancelled) return;
        setMaids(maidRes.items || []);
        setClients(clientRes.items || []);
        setLocalities(localityRes.items || []);
        setTeamGroups(groupRes.items || []);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load scheduling options.');
        }
      } finally {
        if (!cancelled) setLoadingOptions(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const formLocalities = useMemo(
    () => localities.filter((loc) => !clientId || loc.clientId === clientId),
    [localities, clientId]
  );

  const selectedLocality = useMemo(
    () => localities.find((loc) => loc._id === localityId) || null,
    [localities, localityId]
  );

  const localityWorkStart = selectedLocality?.workDayStart || '09:00';
  const localityWorkEnd = selectedLocality?.workDayEnd || '17:00';

  useEffect(() => {
    if (!localityId) return;
    if (initial?.localityId && localityId === initial.localityId) {
      if (initial.workDayStart) setWorkDayStart(initial.workDayStart);
      if (initial.workDayEnd) setWorkDayEnd(initial.workDayEnd);
      return;
    }
    const loc = localities.find((entry) => entry._id === localityId);
    if (!loc) return;
    setWorkDayStart(loc.workDayStart || '09:00');
    setWorkDayEnd(loc.workDayEnd || '17:00');
  }, [localityId, localities, initial?.localityId, initial?.workDayStart, initial?.workDayEnd]);

  const resolvedCrewCount = useMemo(() => {
    const ids = new Set(selectedMaidIds);
    for (const group of teamGroups) {
      if (!selectedTeamGroupIds.includes(group._id)) continue;
      for (const mid of group.maidIds || []) ids.add(String(mid));
    }
    return ids.size;
  }, [selectedMaidIds, selectedTeamGroupIds, teamGroups]);

  const duration = useMemo(() => {
    if (!scheduledStart || !scheduledEnd) return '';
    return durationLabel(
      new Date(scheduledStart).toISOString(),
      new Date(scheduledEnd).toISOString()
    );
  }, [scheduledStart, scheduledEnd]);

  const toggleMaid = (id: string) => {
    setSelectedMaidIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleTeamGroup = (id: string) => {
    const group = teamGroups.find((g) => g._id === id);
    const groupMaidIds = (group?.maidIds || []).map(String);
    const wasSelected = selectedTeamGroupIds.includes(id);

    if (wasSelected) {
      const nextGroups = selectedTeamGroupIds.filter((x) => x !== id);
      setSelectedTeamGroupIds(nextGroups);
      const stillCovered = new Set<string>();
      for (const g of teamGroups) {
        if (!nextGroups.includes(g._id)) continue;
        for (const mid of g.maidIds || []) stillCovered.add(String(mid));
      }
      setSelectedMaidIds((maidsSel) =>
        maidsSel.filter((mid) => !groupMaidIds.includes(mid) || stillCovered.has(mid))
      );
    } else {
      setSelectedTeamGroupIds((prev) => [...prev, id]);
      setSelectedMaidIds((maidsSel) => {
        const next = new Set(maidsSel);
        for (const mid of groupMaidIds) next.add(mid);
        return [...next];
      });
    }
  };

  const beginEditTeam = (group: TeamGroupOption) => {
    setEditingTeamId(group._id);
    setNewTeamName(group.name);
    setSelectedMaidIds((group.maidIds || []).map(String));
    setSelectedTeamGroupIds([group._id]);
    setError(null);
  };

  const cancelEditTeam = () => {
    setEditingTeamId(null);
    setNewTeamName('');
  };

  const onScheduledStartChange = (value: string) => {
    setScheduledStart(value);
    if (!value) return;
    const start = new Date(value);
    if (Number.isNaN(start.getTime())) return;
    const end = scheduledEnd ? new Date(scheduledEnd) : null;
    if (!end || Number.isNaN(end.getTime()) || start > end) {
      const nextEnd = new Date(start);
      nextEnd.setHours(nextEnd.getHours() + 2);
      setScheduledEnd(toLocalInputValue(nextEnd));
    }
  };

  const createTeamFromSelection = async () => {
    const name = newTeamName.trim();
    if (!name) {
      setError('Enter a name for the new team group.');
      return;
    }
    if (selectedMaidIds.length < 2) {
      setError('Select at least two maids before saving a team group.');
      return;
    }
    setSavingTeam(true);
    setError(null);
    try {
      const result = await apiPost<{ group: TeamGroupOption }>('/team-groups', {
        name,
        maidIds: selectedMaidIds,
      });
      if (result.group) {
        setTeamGroups((prev) =>
          [...prev, result.group].sort((a, b) => a.name.localeCompare(b.name))
        );
        setSelectedTeamGroupIds((prev) =>
          prev.includes(result.group._id) ? prev : [...prev, result.group._id]
        );
        setNewTeamName('');
        pushToast({ tone: 'success', title: 'Team group created' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create team group.');
    } finally {
      setSavingTeam(false);
    }
  };

  const updateTeamFromSelection = async () => {
    if (!editingTeamId) return;
    const name = newTeamName.trim();
    if (!name) {
      setError('Enter a name for the team group.');
      return;
    }
    if (!selectedMaidIds.length) {
      setError('Select at least one maid for the team group.');
      return;
    }
    setSavingTeam(true);
    setError(null);
    try {
      const result = await apiPut<{ group: TeamGroupOption }>(`/team-groups/${editingTeamId}`, {
        name,
        maidIds: selectedMaidIds,
      });
      if (result.group) {
        setTeamGroups((prev) =>
          prev
            .map((g) => (g._id === result.group._id ? result.group : g))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
        setSelectedTeamGroupIds([result.group._id]);
        setSelectedMaidIds((result.group.maidIds || []).map(String));
        setEditingTeamId(null);
        setNewTeamName('');
        pushToast({ tone: 'success', title: 'Team group updated' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update team group.');
    } finally {
      setSavingTeam(false);
    }
  };

  const removeTeamGroup = async (group: TeamGroupOption) => {
    if (!window.confirm(`Remove team group “${group.name}”?`)) return;
    setSavingTeam(true);
    setError(null);
    try {
      await apiDelete(`/team-groups/${group._id}`);
      setTeamGroups((prev) => prev.filter((g) => g._id !== group._id));
      setSelectedTeamGroupIds((prev) => prev.filter((id) => id !== group._id));
      if (editingTeamId === group._id) {
        setEditingTeamId(null);
        setNewTeamName('');
      }
      pushToast({ tone: 'success', title: 'Team group removed' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove team group.');
    } finally {
      setSavingTeam(false);
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedMaidIds.length && !selectedTeamGroupIds.length) {
      setError('Select at least one maid or team group.');
      return;
    }
    setSaving(true);
    setError(null);
    setConflicts(null);
    const payload = {
      maidIds: selectedMaidIds,
      teamGroupIds: selectedTeamGroupIds,
      clientId,
      localityId,
      scheduledStart: new Date(scheduledStart).toISOString(),
      scheduledEnd: new Date(scheduledEnd).toISOString(),
      workDayStart,
      workDayEnd,
      notes: notes.trim(),
    };
    try {
      if (mode === 'edit' && initial?._id) {
        await apiPatch(`/appointments/${initial._id}`, payload);
        pushToast({ tone: 'success', title: 'Appointment updated' });
      } else {
        await apiPost('/appointments', payload);
        pushToast({ tone: 'success', title: 'Appointment scheduled' });
      }
      router.push('/appointments');
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const body = err.details || {};
        const conflictsList = Array.isArray(body.conflicts)
          ? body.conflicts
          : Array.isArray((body as { details?: { conflicts?: unknown } }).details?.conflicts)
            ? (body as { details: { conflicts: AppointmentRecord[] } }).details.conflicts
            : null;
        if (conflictsList) {
          setConflicts(conflictsList as AppointmentRecord[]);
          return;
        }
      }
      setError(
        err instanceof Error
          ? err.message
          : mode === 'edit'
            ? 'Failed to update appointment.'
            : 'Failed to create appointment.'
      );
    } finally {
      setSaving(false);
    }
  };

  const fieldClass =
    'w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20';

  return (
    <>
      <form onSubmit={onSubmit} className="space-y-6">
        {error ? (
          <div
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            role="alert"
          >
            {error}
          </div>
        ) : null}

        {initial?.status ? (
          <div className="flex items-center gap-2 text-sm text-[var(--muted)]">
            <span>Current status</span>
            <AppointmentStatusBadge status={initial.status} />
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <section className="space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)]/40 p-5">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">
                When
              </h2>
              <p className="mt-1 text-sm text-[var(--muted)]">
                Pick the visit window. End auto-adjusts if start moves past it.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="appt-start">
                  Starts
                </label>
                <input
                  id="appt-start"
                  type="datetime-local"
                  required
                  value={scheduledStart}
                  onChange={(e) => onScheduledStartChange(e.target.value)}
                  className={fieldClass}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="appt-end">
                  Ends
                </label>
                <input
                  id="appt-end"
                  type="datetime-local"
                  required
                  value={scheduledEnd}
                  onChange={(e) => setScheduledEnd(e.target.value)}
                  className={fieldClass}
                />
              </div>
            </div>
            {duration ? (
              <p className="rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--foreground)]">
                Duration <span className="font-semibold">{duration}</span>
                {scheduledStart && scheduledEnd
                  ? ` · ${new Date(scheduledStart).toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    })}`
                  : null}
              </p>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="appt-client">
                  Client
                </label>
                <select
                  id="appt-client"
                  required
                  value={clientId}
                  disabled={loadingOptions}
                  onChange={(e) => {
                    setClientId(e.target.value);
                    setLocalityId('');
                  }}
                  className={fieldClass}
                >
                  <option value="">Select client</option>
                  {clients.map((client) => (
                    <option key={client._id} value={client._id}>
                      {client.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="appt-locality">
                  Location
                </label>
                <select
                  id="appt-locality"
                  required
                  value={localityId}
                  disabled={!clientId || loadingOptions}
                  onChange={(e) => setLocalityId(e.target.value)}
                  className={fieldClass}
                >
                  <option value="">Select locality</option>
                  {formLocalities.map((loc) => (
                    <option key={loc._id} value={loc._id}>
                      {loc.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="appt-work-start">
                  Work day start
                </label>
                <input
                  id="appt-work-start"
                  type="time"
                  required={Boolean(localityId)}
                  disabled={!localityId}
                  value={workDayStart}
                  onChange={(e) => setWorkDayStart(e.target.value)}
                  className={`${fieldClass} disabled:cursor-not-allowed disabled:opacity-60`}
                />
                <p className="mt-1 text-xs text-[var(--muted)]">
                  {localityId
                    ? `Default from locality (${localityWorkStart}). Used for daily check-in.`
                    : 'Select a location to set work day hours.'}
                </p>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium" htmlFor="appt-work-end">
                  Work day end
                </label>
                <input
                  id="appt-work-end"
                  type="time"
                  required={Boolean(localityId)}
                  disabled={!localityId}
                  value={workDayEnd}
                  onChange={(e) => setWorkDayEnd(e.target.value)}
                  className={`${fieldClass} disabled:cursor-not-allowed disabled:opacity-60`}
                />
                <p className="mt-1 text-xs text-[var(--muted)]">
                  {localityId
                    ? `Default from locality (${localityWorkEnd}). Used for daily check-out.`
                    : 'Select a location to set work day hours.'}
                </p>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium" htmlFor="appt-notes">
                Notes
              </label>
              <textarea
                id="appt-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={4}
                placeholder="Access instructions, special requests…"
                className={fieldClass}
              />
            </div>
          </section>

          <section className="space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--background)] p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Who
                </h2>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Assign maids and/or a saved team.
                </p>
              </div>
              <span className="text-xs text-[var(--muted)]">
                {resolvedCrewCount
                  ? `${resolvedCrewCount} in crew`
                  : 'No one selected'}
              </span>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium" id="appt-maids-label">
                Maids
              </label>
              <div
                role="group"
                aria-labelledby="appt-maids-label"
                className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-[var(--border)] p-2"
              >
                {loadingOptions ? (
                  <p className="px-1 py-2 text-sm text-[var(--muted)]">Loading…</p>
                ) : maids.length === 0 ? (
                  <p className="px-1 py-2 text-sm text-[var(--muted)]">No active maids.</p>
                ) : (
                  maids.map((maid) => (
                    <label
                      key={maid._id}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-[var(--surface)]"
                    >
                      <input
                        type="checkbox"
                        checked={selectedMaidIds.includes(maid._id)}
                        onChange={() => toggleMaid(maid._id)}
                        className="rounded border-[var(--border)]"
                      />
                      <span>{maid.displayName}</span>
                    </label>
                  ))
                )}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium" id="appt-groups-label">
                Teams
              </label>
              <div
                role="group"
                aria-labelledby="appt-groups-label"
                className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-[var(--border)] p-2"
              >
                {teamGroups.length === 0 ? (
                  <p className="px-1 py-2 text-sm text-[var(--muted)]">
                    No teams yet. Select two or more maids to save a team.
                  </p>
                ) : (
                  teamGroups.map((group) => (
                    <div
                      key={group._id}
                      className="flex items-start gap-2 rounded-md px-1 py-1 text-sm hover:bg-[var(--surface)]"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          checked={selectedTeamGroupIds.includes(group._id)}
                          onChange={() => toggleTeamGroup(group._id)}
                          className="mt-0.5 rounded border-[var(--border)]"
                        />
                        <span className="min-w-0">
                          <span className="font-medium">{group.name}</span>
                          <span className="block text-xs text-[var(--muted)]">
                            {group.maidCount} maid{group.maidCount === 1 ? '' : 's'}
                            {group.description ? ` · ${group.description}` : ''}
                          </span>
                        </span>
                      </label>
                      <div className="flex shrink-0 gap-1 pt-0.5">
                        <button
                          type="button"
                          disabled={savingTeam}
                          onClick={() => beginEditTeam(group)}
                          className="rounded px-1.5 py-0.5 text-xs text-[var(--muted)] hover:bg-[var(--border)] hover:text-[var(--foreground)] disabled:opacity-50"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={savingTeam}
                          onClick={() => void removeTeamGroup(group)}
                          className="rounded px-1.5 py-0.5 text-xs text-[var(--muted)] hover:bg-[var(--border)] hover:text-[var(--foreground)] disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
              {editingTeamId ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newTeamName}
                    onChange={(e) => setNewTeamName(e.target.value)}
                    placeholder="Team name"
                    className="min-w-[10rem] flex-1 rounded-md border border-[var(--border)] px-3 py-1.5 text-sm"
                    aria-label="Edit team group name"
                  />
                  <button
                    type="button"
                    disabled={savingTeam || !selectedMaidIds.length || !newTeamName.trim()}
                    onClick={() => void updateTeamFromSelection()}
                    className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)] disabled:opacity-50"
                  >
                    {savingTeam ? 'Saving…' : 'Update team'}
                  </button>
                  <button
                    type="button"
                    disabled={savingTeam}
                    onClick={cancelEditTeam}
                    className="rounded-md px-3 py-1.5 text-sm text-[var(--muted)] hover:bg-[var(--surface)] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              ) : selectedMaidIds.length > 1 ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newTeamName}
                    onChange={(e) => setNewTeamName(e.target.value)}
                    placeholder="New team name"
                    className="min-w-[10rem] flex-1 rounded-md border border-[var(--border)] px-3 py-1.5 text-sm"
                    aria-label="New team group name"
                  />
                  <button
                    type="button"
                    disabled={savingTeam || !newTeamName.trim()}
                    onClick={() => void createTeamFromSelection()}
                    className="rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:bg-[var(--surface)] disabled:opacity-50"
                  >
                    {savingTeam ? 'Saving…' : 'Save selected maids as team'}
                  </button>
                </div>
              ) : null}
            </div>
          </section>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--border)] pt-5">
          <button
            type="button"
            onClick={() => router.push(cancelHref)}
            className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--surface)]"
          >
            Cancel
          </button>
          <AccessPrimaryButton
            allowed
            type="submit"
            disabled={
              saving ||
              loadingOptions ||
              (!selectedMaidIds.length && !selectedTeamGroupIds.length)
            }
          >
            {saving
              ? 'Saving…'
              : mode === 'edit'
                ? 'Save changes'
                : 'Schedule appointment'}
          </AccessPrimaryButton>
        </div>
      </form>

      <Modal
        isOpen={Boolean(conflicts)}
        onClose={() => setConflicts(null)}
        title="Scheduling conflict"
        size="lg"
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--muted)]">
            One or more maids are already booked during this window. Choose a different time or
            crew.
          </p>
          <ul className="space-y-2">
            {(conflicts || []).map((item) => (
              <li
                key={item._id}
                className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
              >
                <p className="font-medium">{formatRange(item.scheduledStart, item.scheduledEnd)}</p>
                <p className="text-[var(--muted)]">
                  {maidLabel(item)} · {item.client?.displayName || item.client?.name || 'Client'}
                </p>
              </li>
            ))}
          </ul>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setConflicts(null)}
              className="rounded-md border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--surface)]"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
