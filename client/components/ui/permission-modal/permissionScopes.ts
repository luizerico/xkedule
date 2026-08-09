import type { PermissionLevel } from './types';

/** Domain actions, most-privileged first. ADMIN implies all others. */
export const PERMISSION_LEVELS: PermissionLevel[] = [
  'ADMIN',
  'VIEW',
  'MANAGE',
  'SCHEDULE',
  'ASSOCIATE',
  'REPORT',
  'CHECK_IN',
];

export const PERMISSION_LABELS: Record<PermissionLevel, string> = {
  ADMIN: 'Full control',
  VIEW: 'View',
  MANAGE: 'Manage',
  SCHEDULE: 'Schedule',
  ASSOCIATE: 'Associate',
  REPORT: 'Reports',
  CHECK_IN: 'Check-in / out',
};

export const emptyScopes = (): Record<PermissionLevel, boolean> => ({
  ADMIN: false,
  VIEW: false,
  MANAGE: false,
  SCHEDULE: false,
  ASSOCIATE: false,
  REPORT: false,
  CHECK_IN: false,
});

export function scopesToMap(scopes: string[]): Record<PermissionLevel, boolean> {
  const next = emptyScopes();
  for (const scope of scopes) {
    if (scope in next) next[scope as PermissionLevel] = true;
  }
  return next;
}

export function mapToScopes(map: Record<PermissionLevel, boolean>): PermissionLevel[] {
  return PERMISSION_LEVELS.filter((level) => map[level]);
}
