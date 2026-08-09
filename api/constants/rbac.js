const { ASSET_KINDS } = require('./assetTypes');

/** Not permission targets — used only for admin route guards via admin-group membership. */
const IDENTITY_RESOURCE_TYPES = ['USER', 'GROUP', 'LOG'];
const PRINCIPAL_TYPES = ['USER', 'GROUP'];

/**
 * Permissions apply only to Asset subclasses.
 * USER and GROUP are not assets and are not stored as permission resource types.
 */
const RESOURCE_TYPES = [...ASSET_KINDS];
const PERMISSION_RESOURCE_TYPES = [...ASSET_KINDS];

/** Domain actions (not CRUD). ADMIN implies all. */
const ACTIONS = ['VIEW', 'MANAGE', 'SCHEDULE', 'ASSOCIATE', 'REPORT', 'CHECK_IN', 'ADMIN'];

const RESOURCE_TYPE_LABELS = {
  COMPANY: 'Companies',
  CLIENT: 'Clients',
  STAFF: 'Staff',
  MAID: 'Maids',
  LOCALITY: 'Localities',
};

const ACTION_LABELS = {
  ADMIN: 'Full control',
  VIEW: 'View',
  MANAGE: 'Manage',
  SCHEDULE: 'Schedule',
  ASSOCIATE: 'Associate',
  REPORT: 'Reports',
  CHECK_IN: 'Check-in / out',
};

function buildFullAdminPermissions(groupId) {
  if (!groupId) {
    throw new Error('groupId is required to build admin permissions.');
  }

  const permissions = [];
  for (const resourceType of RESOURCE_TYPES) {
    for (const permission of ACTIONS) {
      permissions.push({
        principalType: 'GROUP',
        principalId: groupId,
        groupId,
        resourceType,
        target: '*',
        resourceId: null,
        permission,
      });
    }
  }
  return permissions;
}

function parsePermissionString(permission) {
  if (typeof permission !== 'string' || !permission.includes(':')) {
    return null;
  }

  const [resourceTypeRaw, actionRaw] = permission.split(':');
  const resourceType = String(resourceTypeRaw || '').toUpperCase();
  const action = String(actionRaw || '').toUpperCase();

  if (!action) {
    return null;
  }

  // Identity route guards (USER:*, GROUP:*, LOG:*) — not asset permission rows.
  // Access is solely gated by admin-group membership, so any action label is
  // accepted here (routes still use legacy CRUD-style labels for readability).
  if (IDENTITY_RESOURCE_TYPES.includes(resourceType)) {
    return { resourceType, action, identity: true };
  }

  if (!ACTIONS.includes(action)) {
    return null;
  }

  if (!RESOURCE_TYPES.includes(resourceType)) {
    return null;
  }

  return { resourceType, action, identity: false };
}

function actionIsAllowed(requiredAction, grantedActions) {
  if (grantedActions.has('ADMIN') || grantedActions.has(requiredAction)) {
    return true;
  }
  return false;
}

module.exports = {
  IDENTITY_RESOURCE_TYPES,
  PRINCIPAL_TYPES,
  RESOURCE_TYPES,
  PERMISSION_RESOURCE_TYPES,
  ACTIONS,
  RESOURCE_TYPE_LABELS,
  ACTION_LABELS,
  ASSET_KINDS,
  buildFullAdminPermissions,
  parsePermissionString,
  actionIsAllowed,
};
