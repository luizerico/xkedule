/**
 * Client-side access helpers mirroring API RBAC rules.
 * Identity resources (USER/GROUP/LOG) use isAdmin; assets use permission rows.
 */

export type AccessAction =
  | 'VIEW'
  | 'MANAGE'
  | 'SCHEDULE'
  | 'ASSOCIATE'
  | 'REPORT'
  | 'CHECK_IN'
  | 'ADMIN';

export interface AccessGrant {
  resourceType: string;
  permission: string;
  target?: string;
  resourceId?: string | null;
}

export interface AccessUser {
  id: string;
  username: string;
  email: string;
  displayName?: string;
  roleId?: string | null;
  isVerified?: boolean;
  isLocked?: boolean;
  lastLoginAt?: string | null;
  googleId?: string | null;
  groups?: Array<{ _id: string; name: string }>;
}

export type ProfileKind = 'STAFF' | 'MAID' | 'CLIENT';

/** @deprecated Use ProfileKind — kept for older UI that still says "role". */
export type CompanyRole = ProfileKind | 'OWNER';

export interface AccessMembership {
  id: string;
  role: CompanyRole;
  companyId: string;
}

export interface AccessCompany {
  id: string;
  name: string;
  status: string;
  timezone?: string;
  profileKind?: ProfileKind | null;
  profileId?: string | null;
}

export interface AccessSnapshot {
  user: AccessUser;
  permissions: AccessGrant[];
  isAdmin: boolean;
  fetchedAt: number;
  sessionId: string | null;
  membership?: AccessMembership | null;
  company?: AccessCompany | null;
  companies?: AccessCompany[];
  profileKind?: ProfileKind | null;
}

export interface CanOptions {
  resourceId?: string | null;
  /** Match list endpoints: any instance grant counts when no resourceId. */
  allowAnyInstance?: boolean;
  /** Match MANAGE class-wide grants (target * / no resourceId). */
  classWideOnly?: boolean;
}

const IDENTITY_TYPES = new Set(['USER', 'GROUP', 'LOG']);
const STAFF_KINDS = new Set(['STAFF', 'OWNER']);

/** True when the user has a staff profile or company schedule/manage grants. */
export function isCompanyStaff(snapshot: AccessSnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  const kind = snapshot.profileKind || snapshot.membership?.role;
  if (kind && STAFF_KINDS.has(kind)) return true;
  return (
    canAccess(snapshot, 'COMPANY:SCHEDULE', { allowAnyInstance: true }) ||
    canAccess(snapshot, 'COMPANY:MANAGE', { allowAnyInstance: true })
  );
}

/** True when the user has the given profile kind (or any of the listed). */
export function hasCompanyRole(
  snapshot: AccessSnapshot | null | undefined,
  ...roles: CompanyRole[]
): boolean {
  const kind = (snapshot?.profileKind || snapshot?.membership?.role) as CompanyRole | null | undefined;
  if (!kind) return false;
  if (roles.includes(kind)) return true;
  // OWNER was legacy; treat STAFF as matching OWNER checks that meant "staff ops".
  if (kind === 'STAFF' && roles.includes('OWNER')) return true;
  return false;
}

function isClassWide(grant: AccessGrant): boolean {
  return !grant.resourceId && (grant.target === '*' || grant.target === '' || !grant.target);
}

function collectGrantedActions(
  permissions: AccessGrant[],
  resourceType: string,
  options: CanOptions = {}
): Set<string> {
  const granted = new Set<string>();
  const { resourceId, allowAnyInstance = false, classWideOnly = false } = options;

  for (const policy of permissions) {
    if (String(policy.resourceType).toUpperCase() !== resourceType) continue;

    if (isClassWide(policy)) {
      granted.add(String(policy.permission).toUpperCase());
      continue;
    }

    if (classWideOnly) continue;

    if (resourceId && policy.resourceId && String(policy.resourceId) === String(resourceId)) {
      granted.add(String(policy.permission).toUpperCase());
      continue;
    }

    if (!resourceId && allowAnyInstance && policy.resourceId) {
      granted.add(String(policy.permission).toUpperCase());
    }
  }

  return granted;
}

function actionIsAllowed(requiredAction: string, granted: Set<string>): boolean {
  if (granted.has('ADMIN') || granted.has(requiredAction)) return true;
  return false;
}

export function parsePermissionString(
  permission: string
): { resourceType: string; action: string; identity: boolean } | null {
  if (!permission.includes(':')) return null;
  const [resourceTypeRaw, actionRaw] = permission.split(':');
  const resourceType = String(resourceTypeRaw || '').toUpperCase();
  const action = String(actionRaw || '').toUpperCase();
  if (!resourceType || !action) return null;
  if (IDENTITY_TYPES.has(resourceType)) {
    return { resourceType, action, identity: true };
  }
  return { resourceType, action, identity: false };
}

/** Evaluate a permission string against a cached access snapshot. */
export function canAccess(
  snapshot: AccessSnapshot | null | undefined,
  permission: string,
  options: CanOptions = {}
): boolean {
  if (!snapshot) return false;
  const parsed = parsePermissionString(permission);
  if (!parsed) return false;

  if (parsed.identity) {
    return Boolean(snapshot.isAdmin);
  }

  const checkOptions: CanOptions = { ...options };
  if (options.classWideOnly) {
    checkOptions.resourceId = undefined;
    checkOptions.allowAnyInstance = false;
  }

  return actionIsAllowed(
    parsed.action,
    collectGrantedActions(snapshot.permissions || [], parsed.resourceType, checkOptions)
  );
}
