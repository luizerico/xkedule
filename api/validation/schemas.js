const {
  requireFields,
  nonEmptyString,
  objectId,
  password,
  emailString,
  parsePagination,
  oneOf,
  booleanFlag,
  ValidationError,
  isBlank,
} = require('./index');
const { PERMISSION_RESOURCE_TYPES } = require('../constants/rbac');
const { COMPANY_STATUSES } = require('../constants/companyStatuses');
const { APPOINTMENT_STATUSES } = require('../constants/appointmentStatuses');

const { ACTIONS, ASSET_KINDS: DOMAIN_ASSET_KINDS } = require('../constants/rbac');
const {
  DEFAULT_WORK_DAY_START,
  DEFAULT_WORK_DAY_END,
  isValidWorkDayTime,
  assertWorkDayOrder,
  toDateKey,
} = require('../utils/workDay');
const PERMISSION_SCOPES = [...ACTIONS];
const ASSET_KINDS = [...DOMAIN_ASSET_KINDS];

function workDayTime(value, label, { allowNull = false, defaultValue } = {}) {
  if (value == null || value === '') {
    if (allowNull) return null;
    if (defaultValue !== undefined) return defaultValue;
    throw new ValidationError(`${label} is required.`);
  }
  const trimmed = String(value).trim();
  if (!isValidWorkDayTime(trimmed)) {
    throw new ValidationError(`${label} must be HH:mm (24h).`);
  }
  return trimmed;
}

function optionalWorkDayPair(body, { startKey = 'workDayStart', endKey = 'workDayEnd' } = {}) {
  const hasStart = Object.prototype.hasOwnProperty.call(body || {}, startKey);
  const hasEnd = Object.prototype.hasOwnProperty.call(body || {}, endKey);
  if (!hasStart && !hasEnd) return {};
  const result = {};
  if (hasStart) {
    result[startKey] = workDayTime(body[startKey], startKey, { allowNull: true });
  }
  if (hasEnd) {
    result[endKey] = workDayTime(body[endKey], endKey, { allowNull: true });
  }
  const start = hasStart ? result[startKey] : undefined;
  const end = hasEnd ? result[endKey] : undefined;
  if (start && end) {
    try {
      assertWorkDayOrder(start, end);
    } catch (err) {
      throw new ValidationError(err.message);
    }
  }
  return result;
}

/** Auth: POST /api/auth/register */
function registerBody(req) {
  requireFields(req.body, ['username', 'email', 'password'], {
    message: 'Please include all fields.',
  });
  return {
    username: nonEmptyString(req.body.username, 'Username', { maxLength: 64 }),
    email: emailString(req.body.email),
    password: password(req.body.password, { label: 'Password', minLength: 8 }),
  };
}

/** Auth: POST /api/auth/login */
function loginBody(req) {
  const loginId = req.body?.username || req.body?.email;
  if (!loginId || isBlankLocal(req.body?.password)) {
    throw new ValidationError('Please provide username and password.');
  }
  return {
    loginId: String(loginId).trim(),
    password: String(req.body.password),
  };
}

function isBlankLocal(value) {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

/** Auth: POST /api/auth/change-password */
function changePasswordBody(req) {
  requireFields(req.body, ['currentPassword', 'newPassword'], {
    message: 'Current password and new password are required.',
  });
  return {
    currentPassword: String(req.body.currentPassword),
    newPassword: password(req.body.newPassword, { label: 'New password', minLength: 8 }),
  };
}

/** Auth: POST /api/auth/reset-password/:token */
function resetPasswordBody(req) {
  requireFields(req.body, ['newPassword'], {
    message: 'New password is required.',
  });
  return {
    token: nonEmptyString(req.params.token, 'Reset token'),
    newPassword: password(req.body.newPassword, { label: 'New password', minLength: 8 }),
  };
}

/** Auth: GET /api/auth/forgot-password?email= */
function forgotPasswordQuery(req) {
  return {
    email: emailString(req.query.email, 'Email'),
  };
}

/** Users: POST /api/users */
function createUserBody(req) {
  requireFields(req.body, ['username', 'email', 'password'], {
    message: 'Username, email, and password are required.',
  });
  return {
    username: nonEmptyString(req.body.username, 'Username', { maxLength: 64 }),
    email: emailString(req.body.email),
    password: password(req.body.password, { label: 'Password', minLength: 8 }),
  };
}

/** Users: POST /api/users/:id/password */
function adminPasswordBody(req) {
  return {
    id: objectId(req.params.id, 'User id'),
    newPassword: password(req.body?.newPassword, { label: 'New password', minLength: 8 }),
  };
}

/** Groups: POST /api/groups */
function createGroupBody(req) {
  return {
    name: nonEmptyString(req.body?.name, 'Group name', { maxLength: 128 }),
    description:
      req.body?.description === undefined || req.body?.description === null
        ? ''
        : String(req.body.description),
  };
}

/** Groups: add/remove member */
function groupMemberBody(req) {
  return {
    groupId: objectId(req.params.groupId, 'Group id'),
    targetUserId: objectId(req.body?.targetUserId, 'Target User ID'),
  };
}

/** Groups: update group permissions (deprecated ACL path) */
function groupPermissionsBody(req) {
  const scopes = req.body?.scopes;
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new ValidationError('At least one permission scope is required.');
  }

  const resourceType = oneOf(req.body?.resourceType, PERMISSION_RESOURCE_TYPES, 'resource type', {
    normalize: (v) => String(v || '').toUpperCase(),
  });

  const invalidScopes = scopes.filter((scope) => !PERMISSION_SCOPES.includes(scope));
  if (invalidScopes.length > 0) {
    throw new ValidationError(`Invalid scopes: ${invalidScopes.join(', ')}`);
  }

  const allObjects = booleanFlag(req.body?.allObjects, { defaultValue: false });
  const objects = Array.isArray(req.body?.objects) ? req.body.objects : [];
  const selectedObjects = objects.filter((o) => o && (o.id || o.resourceId));

  if (!allObjects && selectedObjects.length === 0) {
    throw new ValidationError(
      'Select all objects of this class, or one or more existing database objects.'
    );
  }

  return {
    groupId: objectId(req.params.groupId, 'Group id'),
    scopes,
    resourceType,
    allObjects,
    objects: selectedObjects,
  };
}

/** Assets: POST /api/assets — prefer dedicated /companies /maids /clients /staff /localities APIs. */
function createAssetBody(req) {
  const name = nonEmptyString(req.body?.name, 'Asset name', { maxLength: 200 });
  const kind = String(req.body?.kind || '').toUpperCase();
  if (!ASSET_KINDS.includes(kind)) {
    throw new ValidationError(
      `Invalid asset kind. Use dedicated APIs for ${ASSET_KINDS.join(', ')}.`
    );
  }
  return {
    name,
    description: req.body?.description == null ? '' : String(req.body.description),
    kind,
  };
}

/** Action logs list query */
function actionLogQuery(req) {
  return {
    pagination: parsePagination(req.query, { defaultLimit: 25, maxLimit: 100 }),
  };
}

/** Param id helpers */
function paramObjectId(paramName = 'id', label) {
  return (req) => ({ [paramName]: objectId(req.params[paramName], label || paramName) });
}

function optionalString(value, label, { maxLength = 500, defaultValue = '' } = {}) {
  if (value === undefined || value === null) return defaultValue;
  const str = String(value).trim();
  if (str.length > maxLength) {
    throw new ValidationError(`${label} must be at most ${maxLength} characters.`);
  }
  return str;
}

function optionalObjectId(value, label) {
  if (value === undefined || value === null || value === '') return null;
  return objectId(value, label);
}

function parseDate(value, label, { required = true } = {}) {
  if (isBlank(value)) {
    if (required) throw new ValidationError(`${label} is required.`);
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError(`${label} must be a valid date.`);
  }
  return date;
}

/** Companies: POST /api/companies */
function createCompanyBody(req) {
  requireFields(req.body, ['name'], { message: 'Company name is required.' });
  const body = {
    name: nonEmptyString(req.body.name, 'Company name', { maxLength: 200 }),
    timezone: optionalString(req.body.timezone, 'Timezone', { maxLength: 64, defaultValue: 'UTC' }) || 'UTC',
  };
  if (!isBlank(req.body.ownerUserId)) {
    body.ownerUserId = objectId(req.body.ownerUserId, 'Owner user id');
  }
  if (!isBlank(req.body.status)) {
    body.status = oneOf(req.body.status, COMPANY_STATUSES, 'status', {
      normalize: (v) => String(v || '').toUpperCase(),
    });
  }
  return body;
}

/** Companies: PATCH /api/companies/:id */
function updateCompanyBody(req) {
  const updates = {};
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'name')) {
    updates.name = nonEmptyString(req.body.name, 'Company name', { maxLength: 200 });
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'timezone')) {
    updates.timezone =
      optionalString(req.body.timezone, 'Timezone', { maxLength: 64, defaultValue: 'UTC' }) || 'UTC';
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'status')) {
    updates.status = oneOf(req.body.status, COMPANY_STATUSES, 'status', {
      normalize: (v) => String(v || '').toUpperCase(),
    });
  }
  if (Object.keys(updates).length === 0) {
    throw new ValidationError('No valid fields to update.');
  }
  return { id: objectId(req.params.id, 'Company id'), ...updates };
}

/** Companies: POST /api/companies/:id/members (links a user as Staff). */
function addCompanyMemberBody(req) {
  let userId = null;
  if (!isBlank(req.body?.userId)) {
    userId = objectId(req.body.userId, 'User id');
  }

  let email = null;
  if (!isBlank(req.body?.email)) {
    email = emailString(req.body.email);
  }

  if (!userId && !email) {
    throw new ValidationError('Provide userId or email to link a staff member.');
  }

  const name = isBlank(req.body?.name)
    ? null
    : nonEmptyString(req.body.name, 'Name', { maxLength: 200 });

  return {
    companyId: objectId(req.params.id, 'Company id'),
    userId,
    email,
    name,
  };
}

/** Reads name from body.name, falling back to legacy body.displayName. */
function nameOrDisplayName(body, { required = true } = {}) {
  const raw = isBlank(body?.name) ? body?.displayName : body?.name;
  if (isBlank(raw)) {
    if (required) throw new ValidationError('name is required.');
    return undefined;
  }
  return nonEmptyString(raw, 'Name', { maxLength: 200 });
}

/** Maids: POST /api/maids */
function createMaidBody(req) {
  return {
    name: nameOrDisplayName(req.body),
    userId: optionalObjectId(req.body.userId, 'User id'),
    active: booleanFlag(req.body.active, { defaultValue: true }),
  };
}

/** Maids: PATCH /api/maids/:id */
function updateMaidBody(req) {
  const updates = { id: objectId(req.params.id, 'Maid id') };
  if (
    Object.prototype.hasOwnProperty.call(req.body || {}, 'name') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'displayName')
  ) {
    updates.name = nameOrDisplayName(req.body);
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'active')) {
    updates.active = booleanFlag(req.body.active);
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'userId')) {
    updates.userId = optionalObjectId(req.body.userId, 'User id');
  }
  if (!('name' in updates) && !('active' in updates) && !('userId' in updates)) {
    throw new ValidationError('No valid fields to update.');
  }
  return updates;
}

/** Clients: POST /api/clients */
function createClientBody(req) {
  return {
    name: nameOrDisplayName(req.body),
    userId: optionalObjectId(req.body.userId, 'User id'),
    active: booleanFlag(req.body.active, { defaultValue: true }),
  };
}

/** Clients: PATCH /api/clients/:id */
function updateClientBody(req) {
  const updates = { id: objectId(req.params.id, 'Client id') };
  if (
    Object.prototype.hasOwnProperty.call(req.body || {}, 'name') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'displayName')
  ) {
    updates.name = nameOrDisplayName(req.body);
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'active')) {
    updates.active = booleanFlag(req.body.active);
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'userId')) {
    updates.userId = optionalObjectId(req.body.userId, 'User id');
  }
  if (!('name' in updates) && !('active' in updates) && !('userId' in updates)) {
    throw new ValidationError('No valid fields to update.');
  }
  return updates;
}

/** Staff: POST /api/staff */
function createStaffBody(req) {
  return {
    name: nameOrDisplayName(req.body),
    userId: optionalObjectId(req.body.userId, 'User id'),
    active: booleanFlag(req.body.active, { defaultValue: true }),
  };
}

/** Staff: PATCH /api/staff/:id */
function updateStaffBody(req) {
  const updates = { id: objectId(req.params.id, 'Staff id') };
  if (
    Object.prototype.hasOwnProperty.call(req.body || {}, 'name') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'displayName')
  ) {
    updates.name = nameOrDisplayName(req.body);
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'active')) {
    updates.active = booleanFlag(req.body.active);
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'userId')) {
    updates.userId = optionalObjectId(req.body.userId, 'User id');
  }
  if (!('name' in updates) && !('active' in updates) && !('userId' in updates)) {
    throw new ValidationError('No valid fields to update.');
  }
  return updates;
}

/** Localities: POST /api/localities */
function createLocalityBody(req) {
  requireFields(req.body, ['clientId'], { message: 'clientId is required.' });
  const nameRaw = isBlank(req.body?.name) ? req.body?.label : req.body?.name;
  const workDayStart = Object.prototype.hasOwnProperty.call(req.body || {}, 'workDayStart')
    ? workDayTime(req.body.workDayStart, 'workDayStart', { defaultValue: DEFAULT_WORK_DAY_START })
    : DEFAULT_WORK_DAY_START;
  const workDayEnd = Object.prototype.hasOwnProperty.call(req.body || {}, 'workDayEnd')
    ? workDayTime(req.body.workDayEnd, 'workDayEnd', { defaultValue: DEFAULT_WORK_DAY_END })
    : DEFAULT_WORK_DAY_END;
  try {
    assertWorkDayOrder(workDayStart, workDayEnd);
  } catch (err) {
    throw new ValidationError(err.message);
  }
  return {
    clientId: objectId(req.body.clientId, 'Client id'),
    name: nonEmptyString(nameRaw, 'Name', { maxLength: 200 }),
    address: optionalString(req.body.address, 'Address', { maxLength: 500 }),
    notes: optionalString(req.body.notes, 'Notes', { maxLength: 2000 }),
    workDayStart,
    workDayEnd,
  };
}

/** Localities: PATCH /api/localities/:id */
function updateLocalityBody(req) {
  const updates = { id: objectId(req.params.id, 'Locality id') };
  if (
    Object.prototype.hasOwnProperty.call(req.body || {}, 'name') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'label')
  ) {
    const nameRaw = isBlank(req.body?.name) ? req.body?.label : req.body?.name;
    updates.name = nonEmptyString(nameRaw, 'Name', { maxLength: 200 });
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'address')) {
    updates.address = optionalString(req.body.address, 'Address', { maxLength: 500 });
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'notes')) {
    updates.notes = optionalString(req.body.notes, 'Notes', { maxLength: 2000 });
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'clientId')) {
    updates.clientId = objectId(req.body.clientId, 'Client id');
  }
  Object.assign(updates, optionalWorkDayPair(req.body));
  if (updates.workDayStart && updates.workDayEnd) {
    try {
      assertWorkDayOrder(updates.workDayStart, updates.workDayEnd);
    } catch (err) {
      throw new ValidationError(err.message);
    }
  }
  if (
    !('name' in updates) &&
    !('address' in updates) &&
    !('notes' in updates) &&
    !('clientId' in updates) &&
    !('workDayStart' in updates) &&
    !('workDayEnd' in updates)
  ) {
    throw new ValidationError('No valid fields to update.');
  }
  return updates;
}

/** Rates: POST /api/maids/:id/rates */
function createRateBody(req) {
  requireFields(req.body, ['hourlyRate', 'effectiveFrom'], {
    message: 'hourlyRate and effectiveFrom are required.',
  });
  const hourlyRate = Number(req.body.hourlyRate);
  if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
    throw new ValidationError('hourlyRate must be a non-negative number.');
  }
  const currency = optionalString(req.body.currency, 'Currency', {
    maxLength: 3,
    defaultValue: 'USD',
  });
  if (currency && !/^[A-Za-z]{3}$/.test(currency)) {
    throw new ValidationError('currency must be a 3-letter ISO code.');
  }
  return {
    maidId: objectId(req.params.id, 'Maid id'),
    hourlyRate,
    currency: (currency || 'USD').toUpperCase(),
    effectiveFrom: parseDate(req.body.effectiveFrom, 'effectiveFrom'),
    effectiveTo: parseDate(req.body.effectiveTo, 'effectiveTo', { required: false }),
  };
}

/** Rates: PATCH /api/maids/:maidId/rates/:rateId */
function updateRateBody(req) {
  const updates = {
    maidId: objectId(req.params.id, 'Maid id'),
    rateId: objectId(req.params.rateId, 'Rate id'),
  };
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'hourlyRate')) {
    const hourlyRate = Number(req.body.hourlyRate);
    if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
      throw new ValidationError('hourlyRate must be a non-negative number.');
    }
    updates.hourlyRate = hourlyRate;
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'currency')) {
    const currency = optionalString(req.body.currency, 'Currency', { maxLength: 3 });
    if (currency && !/^[A-Za-z]{3}$/.test(currency)) {
      throw new ValidationError('currency must be a 3-letter ISO code.');
    }
    updates.currency = (currency || 'USD').toUpperCase();
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'effectiveFrom')) {
    updates.effectiveFrom = parseDate(req.body.effectiveFrom, 'effectiveFrom');
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'effectiveTo')) {
    updates.effectiveTo = parseDate(req.body.effectiveTo, 'effectiveTo', { required: false });
  }
  if (
    !('hourlyRate' in updates) &&
    !('currency' in updates) &&
    !('effectiveFrom' in updates) &&
    !('effectiveTo' in updates)
  ) {
    throw new ValidationError('No valid fields to update.');
  }
  return updates;
}

function parseMaidIds(body) {
  const ids = [];
  if (Array.isArray(body?.maidIds)) {
    for (const raw of body.maidIds) {
      ids.push(objectId(raw, 'Maid id'));
    }
  }
  if (!isBlank(body?.maidId)) {
    ids.push(objectId(body.maidId, 'Maid id'));
  }
  return [...new Set(ids.map(String))];
}

function parseTeamGroupIds(body) {
  const ids = [];
  if (Array.isArray(body?.teamGroupIds)) {
    for (const raw of body.teamGroupIds) {
      if (!isBlank(raw)) ids.push(objectId(raw, 'Team group id'));
    }
  }
  if (!isBlank(body?.teamGroupId)) {
    ids.push(objectId(body.teamGroupId, 'Team group id'));
  }
  return [...new Set(ids.map(String))];
}

/** Appointments: POST /api/appointments */
function createAppointmentBody(req) {
  requireFields(req.body, ['clientId', 'localityId', 'scheduledStart', 'scheduledEnd'], {
    message: 'clientId, localityId, scheduledStart, and scheduledEnd are required.',
  });
  const maidIds = parseMaidIds(req.body);
  const teamGroupIds = parseTeamGroupIds(req.body);
  if (!maidIds.length && !teamGroupIds.length) {
    throw new ValidationError('Provide maidId, maidIds, teamGroupId, and/or teamGroupIds.');
  }
  const body = {
    maidIds,
    maidId: maidIds[0] || undefined,
    teamGroupIds,
    teamGroupId: teamGroupIds.length === 1 ? teamGroupIds[0] : teamGroupIds[0] || null,
    clientId: objectId(req.body.clientId, 'Client id'),
    localityId: objectId(req.body.localityId, 'Locality id'),
    scheduledStart: parseDate(req.body.scheduledStart, 'scheduledStart'),
    scheduledEnd: parseDate(req.body.scheduledEnd, 'scheduledEnd'),
    notes: optionalString(req.body.notes, 'Notes', { maxLength: 2000 }),
    ...optionalWorkDayPair(req.body),
  };
  if (!isBlank(req.body?.status)) {
    body.status = oneOf(req.body.status, ['SCHEDULED', 'CONFIRMED'], 'status', {
      normalize: (v) => String(v || '').toUpperCase(),
    });
  }
  return body;
}

/** Appointments: PATCH /api/appointments/:id */
function updateAppointmentBody(req) {
  const updates = { id: objectId(req.params.id, 'Appointment id') };
  if (
    Object.prototype.hasOwnProperty.call(req.body || {}, 'maidId') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'maidIds')
  ) {
    updates.maidIds = parseMaidIds(req.body);
    updates.maidId = updates.maidIds[0];
  }
  if (
    Object.prototype.hasOwnProperty.call(req.body || {}, 'teamGroupId') ||
    Object.prototype.hasOwnProperty.call(req.body || {}, 'teamGroupIds')
  ) {
    const teamGroupIds = parseTeamGroupIds(req.body);
    updates.teamGroupIds = teamGroupIds;
    updates.teamGroupId = teamGroupIds.length === 1 ? teamGroupIds[0] : teamGroupIds[0] || null;
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'clientId')) {
    updates.clientId = objectId(req.body.clientId, 'Client id');
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'localityId')) {
    updates.localityId = objectId(req.body.localityId, 'Locality id');
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'scheduledStart')) {
    updates.scheduledStart = parseDate(req.body.scheduledStart, 'scheduledStart');
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'scheduledEnd')) {
    updates.scheduledEnd = parseDate(req.body.scheduledEnd, 'scheduledEnd');
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'notes')) {
    updates.notes = optionalString(req.body.notes, 'Notes', { maxLength: 2000 });
  }
  Object.assign(updates, optionalWorkDayPair(req.body));
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'status')) {
    updates.status = oneOf(req.body.status, APPOINTMENT_STATUSES, 'status', {
      normalize: (v) => String(v || '').toUpperCase(),
    });
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'actualStart')) {
    updates.actualStart = isBlank(req.body.actualStart)
      ? null
      : parseDate(req.body.actualStart, 'actualStart');
  }
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'actualEnd')) {
    updates.actualEnd = isBlank(req.body.actualEnd)
      ? null
      : parseDate(req.body.actualEnd, 'actualEnd');
  }
  if (
    !('maidId' in updates) &&
    !('maidIds' in updates) &&
    !('teamGroupId' in updates) &&
    !('teamGroupIds' in updates) &&
    !('clientId' in updates) &&
    !('localityId' in updates) &&
    !('scheduledStart' in updates) &&
    !('scheduledEnd' in updates) &&
    !('notes' in updates) &&
    !('status' in updates) &&
    !('workDayStart' in updates) &&
    !('workDayEnd' in updates) &&
    !('actualStart' in updates) &&
    !('actualEnd' in updates)
  ) {
    throw new ValidationError('No valid fields to update.');
  }
  return updates;
}

/** Appointments: POST /api/appointments/:id/check-in */
function checkInAppointmentBody(req) {
  const body = { id: objectId(req.params.id, 'Appointment id') };
  if (!isBlank(req.body?.actualStart)) {
    body.actualStart = parseDate(req.body.actualStart, 'actualStart');
  }
  if (!isBlank(req.body?.date)) {
    const dateKey = String(req.body.date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new ValidationError('date must be YYYY-MM-DD.');
    }
    body.date = dateKey;
  }
  if (!isBlank(req.body?.maidId)) {
    body.maidId = objectId(req.body.maidId, 'Maid id');
  }
  return body;
}

/** Appointments: POST /api/appointments/:id/check-out */
function checkOutAppointmentBody(req) {
  const body = { id: objectId(req.params.id, 'Appointment id') };
  if (!isBlank(req.body?.actualEnd)) {
    body.actualEnd = parseDate(req.body.actualEnd, 'actualEnd');
  }
  if (!isBlank(req.body?.actualStart)) {
    body.actualStart = parseDate(req.body.actualStart, 'actualStart');
  }
  if (!isBlank(req.body?.date)) {
    const dateKey = String(req.body.date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new ValidationError('date must be YYYY-MM-DD.');
    }
    body.date = dateKey;
  }
  if (!isBlank(req.body?.maidId)) {
    body.maidId = objectId(req.body.maidId, 'Maid id');
  }
  return body;
}

/** Appointments: PATCH /api/appointments/:id/actual-times */
function updateActualTimesBody(req) {
  const body = { id: objectId(req.params.id, 'Appointment id') };
  const hasStart = Object.prototype.hasOwnProperty.call(req.body || {}, 'actualStart');
  const hasEnd = Object.prototype.hasOwnProperty.call(req.body || {}, 'actualEnd');
  if (!hasStart && !hasEnd) {
    throw new ValidationError('Provide actualStart and/or actualEnd.');
  }
  if (hasStart) {
    body.actualStart = isBlank(req.body.actualStart)
      ? null
      : parseDate(req.body.actualStart, 'actualStart');
  }
  if (hasEnd) {
    body.actualEnd = isBlank(req.body.actualEnd)
      ? null
      : parseDate(req.body.actualEnd, 'actualEnd');
  }
  if (!isBlank(req.body?.date)) {
    const dateKey = String(req.body.date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new ValidationError('date must be YYYY-MM-DD.');
    }
    body.date = dateKey;
  } else if (body.actualStart) {
    body.date = toDateKey(body.actualStart);
  } else if (body.actualEnd) {
    body.date = toDateKey(body.actualEnd);
  }
  if (!isBlank(req.body?.maidId)) {
    body.maidId = objectId(req.body.maidId, 'Maid id');
  }
  return body;
}

/** Appointments: POST /api/appointments/:id/maid-no-show */
function markMaidNoShowBody(req) {
  const body = { id: objectId(req.params.id, 'Appointment id') };
  if (!isBlank(req.body?.maidId)) {
    body.maidId = objectId(req.body.maidId, 'Maid id');
  }
  if (!isBlank(req.body?.date)) {
    const dateKey = String(req.body.date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new ValidationError('date must be YYYY-MM-DD.');
    }
    body.date = dateKey;
  }
  return body;
}

/** Appointments: POST /api/appointments/:id/cancel */
function cancelAppointmentBody(req) {
  const body = { id: objectId(req.params.id, 'Appointment id') };
  if (Object.prototype.hasOwnProperty.call(req.body || {}, 'notes')) {
    body.notes = optionalString(req.body.notes, 'Notes', { maxLength: 2000 });
  }
  return body;
}

module.exports = {
  PERMISSION_SCOPES,
  ASSET_KINDS,
  registerBody,
  loginBody,
  changePasswordBody,
  resetPasswordBody,
  forgotPasswordQuery,
  createUserBody,
  adminPasswordBody,
  createGroupBody,
  groupMemberBody,
  groupPermissionsBody,
  createAssetBody,
  actionLogQuery,
  paramObjectId,
  createCompanyBody,
  updateCompanyBody,
  addCompanyMemberBody,
  createMaidBody,
  updateMaidBody,
  createClientBody,
  updateClientBody,
  createStaffBody,
  updateStaffBody,
  createLocalityBody,
  updateLocalityBody,
  createRateBody,
  updateRateBody,
  createAppointmentBody,
  updateAppointmentBody,
  checkInAppointmentBody,
  checkOutAppointmentBody,
  updateActualTimesBody,
  markMaidNoShowBody,
  cancelAppointmentBody,
};
