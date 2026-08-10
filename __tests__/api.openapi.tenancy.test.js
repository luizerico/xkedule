/**
 * @jest-environment node
 *
 * Keeps OpenAPI domain paths and Jest allow/deny + tenant isolation coverage
 * aligned with the maid SaaS API surface (domain-asset RBAC).
 */

process.env.JWT_SECRET = 'test-jwt-secret';
process.env.NODE_ENV = 'test';
process.env.EMAIL_PROVIDER = 'memory';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const {
  connectTestDatabase,
  disconnectTestDatabase,
  clearDatabase,
  createTestApp,
  seedUnprivilegedUser,
} = require('./helpers/apiTestUtils');
const Company = require('../api/models/assets/Company');
const Staff = require('../api/models/assets/Staff');
const Maid = require('../api/models/assets/Maid');
const Client = require('../api/models/assets/Client');
const Locality = require('../api/models/assets/Locality');
const RatePeriod = require('../api/models/RatePeriod');
const Appointment = require('../api/models/Appointment');
const Permission = require('../api/models/Permission');
const User = require('../api/models/User');

/** Domain paths that must remain documented in docs/openapi.yaml */
const OPENAPI_DOMAIN_PATHS = [
  '/api/companies:',
  '/api/companies/{id}:',
  '/api/companies/{id}/members:',
  '/api/companies/{id}/members/{membershipId}:',
  '/api/maids:',
  '/api/maids/{id}:',
  '/api/maids/{id}/rates:',
  '/api/maids/{id}/rates/{rateId}:',
  '/api/clients:',
  '/api/clients/{id}:',
  '/api/localities:',
  '/api/localities/{id}:',
  '/api/appointments:',
  '/api/appointments/{id}:',
  '/api/appointments/{id}/check-in:',
  '/api/appointments/{id}/check-out:',
  '/api/appointments/{id}/cancel:',
  '/api/notifications:',
  '/api/notifications/unread-count:',
  '/api/notifications/read-all:',
  '/api/notifications/{id}/read:',
  '/api/reports/hours:',
];

const OPENAPI_DOMAIN_SCHEMAS = [
  'CompanyRole:',
  'CompanyStatus:',
  'AppointmentStatus:',
  'Company:',
  'Membership:',
  'MembershipSummary:',
  'CompanySummary:',
  'MeResponse:',
  'MaidProfile:',
  'ClientProfile:',
  'Locality:',
  'RatePeriod:',
  'Appointment:',
  'AppointmentConflictError:',
  'Notification:',
  'HoursReportResponse:',
];

async function login(app, username, password) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token;
}

function auditFields(userId) {
  return { ownerId: userId, createdBy: userId, updatedBy: userId };
}

const STAFF_ACTIONS = ['VIEW', 'MANAGE', 'SCHEDULE', 'ASSOCIATE', 'REPORT', 'CHECK_IN'];
const PROFILE_MODEL = { STAFF: Staff, MAID: Maid, CLIENT: Client };

async function grantCompanyPermissions(userId, companyId) {
  for (const permission of STAFF_ACTIONS) {
    await Permission.create({
      principalType: 'USER',
      principalId: userId,
      resourceType: 'COMPANY',
      resourceId: companyId,
      target: String(companyId),
      permission,
    });
  }
}

async function seedCompanyUser({
  username,
  email,
  password = 'Password123!',
  role,
  company,
  displayName,
}) {
  const hashed = await bcrypt.hash(password, 10);
  const user = await User.create({
    username,
    email,
    password: hashed,
    isVerified: true,
    displayName: displayName || username,
  });
  const Model = PROFILE_MODEL[role] || Staff;
  const profile = await Model.create({
    companyId: company._id,
    userId: user._id,
    name: displayName || username,
    active: true,
    ...auditFields(user._id),
  });
  if (role === 'STAFF') {
    await grantCompanyPermissions(user._id, company._id);
  }
  return { user, profile, password };
}

async function seedMatrixFixture() {
  const bootstrapUser = await User.create({
    username: 'mx_bootstrap',
    email: 'mx_bootstrap@example.com',
    password: await bcrypt.hash('Password123!', 10),
    isVerified: true,
  });
  const company = await Company.create({
    name: 'Matrix Co',
    status: 'ACTIVE',
    timezone: 'UTC',
    ...auditFields(bootstrapUser._id),
  });
  const otherCompany = await Company.create({
    name: 'Other Matrix Co',
    status: 'ACTIVE',
    timezone: 'UTC',
    ...auditFields(bootstrapUser._id),
  });

  const staff = await seedCompanyUser({
    username: 'mx_staff',
    email: 'mx_staff@example.com',
    role: 'STAFF',
    company,
  });
  const maidUser = await seedCompanyUser({
    username: 'mx_maid',
    email: 'mx_maid@example.com',
    role: 'MAID',
    company,
    displayName: 'Matrix Maid',
  });
  const clientUser = await seedCompanyUser({
    username: 'mx_client',
    email: 'mx_client@example.com',
    role: 'CLIENT',
    company,
    displayName: 'Matrix Client',
  });
  const otherStaff = await seedCompanyUser({
    username: 'mx_other_staff',
    email: 'mx_other_staff@example.com',
    role: 'STAFF',
    company: otherCompany,
  });
  const otherClient = await seedCompanyUser({
    username: 'mx_other_client',
    email: 'mx_other_client@example.com',
    role: 'CLIENT',
    company,
    displayName: 'Other Client',
  });

  const maid = maidUser.profile;
  const client = clientUser.profile;
  const otherClientProfile = otherClient.profile;

  const locality = await Locality.create({
    companyId: company._id,
    clientId: client._id,
    name: 'Main',
    address: '1 Matrix St',
    ...auditFields(staff.user._id),
  });
  await Locality.create({
    companyId: company._id,
    clientId: otherClientProfile._id,
    name: 'Other Site',
    address: '9 Other St',
    ...auditFields(staff.user._id),
  });
  await RatePeriod.create({
    companyId: company._id,
    maidId: maid._id,
    hourlyRate: 25,
    currency: 'USD',
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    effectiveTo: null,
  });

  const foreignClient = await Client.create({
    companyId: otherCompany._id,
    name: 'Foreign Client',
    active: true,
    ...auditFields(otherStaff.user._id),
  });
  const foreignMaid = await Maid.create({
    companyId: otherCompany._id,
    name: 'Foreign Maid',
    active: true,
    ...auditFields(otherStaff.user._id),
  });
  const foreignLocality = await Locality.create({
    companyId: otherCompany._id,
    clientId: foreignClient._id,
    name: 'Foreign Site',
    address: '2 Elsewhere',
    ...auditFields(otherStaff.user._id),
  });

  const appointment = await Appointment.create({
    companyId: company._id,
    maidIds: [maid._id],
    clientId: client._id,
    localityId: locality._id,
    scheduledStart: new Date('2026-08-20T10:00:00.000Z'),
    scheduledEnd: new Date('2026-08-20T12:00:00.000Z'),
    status: 'CONFIRMED',
  });

  const completedVisit = await Appointment.create({
    companyId: company._id,
    maidIds: [maid._id],
    clientId: client._id,
    localityId: locality._id,
    scheduledStart: new Date('2026-08-05T10:00:00.000Z'),
    scheduledEnd: new Date('2026-08-05T11:00:00.000Z'),
    actualStart: new Date('2026-08-05T10:00:00.000Z'),
    actualEnd: new Date('2026-08-05T11:00:00.000Z'),
    status: 'COMPLETED',
  });

  return {
    company,
    otherCompany,
    staff,
    maidUser,
    clientUser,
    otherStaff,
    otherClient,
    maid,
    client,
    locality,
    foreignMaid,
    foreignClient,
    foreignLocality,
    appointment,
    completedVisit,
  };
}

describe('OpenAPI domain sync', () => {
  let openapi;

  beforeAll(() => {
    openapi = fs.readFileSync(path.join(__dirname, '..', 'docs', 'openapi.yaml'), 'utf8');
  });

  it('documents all maid SaaS domain paths', () => {
    for (const route of OPENAPI_DOMAIN_PATHS) {
      expect(openapi).toContain(route);
    }
  });

  it('documents domain component schemas used by the contract', () => {
    for (const schema of OPENAPI_DOMAIN_SCHEMAS) {
      expect(openapi).toContain(schema);
    }
  });

  it('documents MeResponse profileKind/membership/company enrichment', () => {
    expect(openapi).toContain('MeResponse:');
    expect(openapi).toContain("$ref: '#/components/schemas/MeResponse'");
    expect(openapi).toMatch(/NO_COMPANY/);
    expect(openapi).toMatch(/profileKind/);
  });

  it('does not document removed survey paths', () => {
    expect(openapi).not.toContain('/api/surveys');
  });

  it('documents appointment conflict responses and User.isLocked', () => {
    expect(openapi).toMatch(/maidIds/);
    expect(openapi).toMatch(/conflicts/);
    expect(openapi).toMatch(/isLocked/);
  });
});

describe('Company role allow/deny + tenant isolation matrix', () => {
  let app;

  beforeAll(async () => {
    await connectTestDatabase();
    app = createTestApp();
  }, 120000);

  afterAll(async () => {
    await disconnectTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  it('gates hours report to COMPANY:REPORT while master-data GET stays company-wide', async () => {
    const fx = await seedMatrixFixture();
    const tokens = {
      STAFF: await login(app, fx.staff.user.username, fx.staff.password),
      MAID: await login(app, fx.maidUser.user.username, fx.maidUser.password),
      CLIENT: await login(app, fx.clientUser.user.username, fx.clientUser.password),
    };

    const reportUrl =
      '/api/reports/hours?from=2026-08-01T00:00:00.000Z&to=2026-08-31T23:59:59.999Z';

    const staffReport = await request(app)
      .get(reportUrl)
      .set('Authorization', `Bearer ${tokens.STAFF}`);
    expect(staffReport.status).toBe(200);

    for (const role of ['MAID', 'CLIENT']) {
      const res = await request(app).get(reportUrl).set('Authorization', `Bearer ${tokens[role]}`);
      expect(res.status).toBe(403);
    }

    // Maid/client-linked GETs on master data remain viewable (no write access) within the tenant.
    for (const role of ['STAFF', 'MAID', 'CLIENT']) {
      const maids = await request(app)
        .get('/api/maids')
        .set('Authorization', `Bearer ${tokens[role]}`);
      expect(maids.status).toBe(200);

      const clients = await request(app)
        .get('/api/clients')
        .set('Authorization', `Bearer ${tokens[role]}`);
      expect(clients.status).toBe(200);
    }

    for (const role of ['MAID', 'CLIENT']) {
      const createMaid = await request(app)
        .post('/api/maids')
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send({ displayName: 'Rogue' });
      expect(createMaid.status).toBe(403);
    }
  });

  it('allows CLIENT locality list (own only) and denies CLIENT locality write', async () => {
    const fx = await seedMatrixFixture();
    const clientToken = await login(app, fx.clientUser.user.username, fx.clientUser.password);

    const list = await request(app)
      .get('/api/localities')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].label).toBe('Main');

    const create = await request(app)
      .post('/api/localities')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ clientId: fx.client._id, label: 'Hack' });
    expect(create.status).toBe(403);

    const patch = await request(app)
      .patch(`/api/localities/${fx.locality._id}`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ label: 'Renamed' });
    expect(patch.status).toBe(403);
  });

  it('scopes appointments by role and isolates tenants', async () => {
    const fx = await seedMatrixFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);
    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);
    const clientToken = await login(app, fx.clientUser.user.username, fx.clientUser.password);
    const otherClientToken = await login(
      app,
      fx.otherClient.user.username,
      fx.otherClient.password
    );
    const otherStaffToken = await login(app, fx.otherStaff.user.username, fx.otherStaff.password);

    const staffList = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`);
    expect(staffList.status).toBe(200);
    expect(staffList.body.items.length).toBeGreaterThanOrEqual(2);

    const maidList = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${maidToken}`);
    expect(maidList.status).toBe(200);
    expect(
      maidList.body.items.every((v) => (v.maidIds || []).includes(String(fx.maid._id)))
    ).toBe(true);

    const clientList = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(clientList.status).toBe(200);
    expect(clientList.body.items.every((v) => String(v.clientId) === String(fx.client._id))).toBe(
      true
    );
    expect(clientList.body.items.length).toBeGreaterThanOrEqual(1);

    const otherClientList = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${otherClientToken}`);
    expect(otherClientList.status).toBe(200);
    expect(otherClientList.body.items).toHaveLength(0);

    const outsiderList = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${otherStaffToken}`);
    expect(outsiderList.status).toBe(200);
    expect(outsiderList.body.items).toHaveLength(0);

    const outsiderGet = await request(app)
      .get(`/api/appointments/${fx.appointment._id}`)
      .set('Authorization', `Bearer ${otherStaffToken}`);
    expect(outsiderGet.status).toBe(404);
  });

  it('denies CLIENT create/check-in and rejects cross-tenant appointment refs', async () => {
    const fx = await seedMatrixFixture();
    const clientToken = await login(app, fx.clientUser.user.username, fx.clientUser.password);
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const clientCreate = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${clientToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-21T10:00:00.000Z',
        scheduledEnd: '2026-08-21T12:00:00.000Z',
      });
    expect(clientCreate.status).toBe(403);

    const clientCheckIn = await request(app)
      .post(`/api/appointments/${fx.appointment._id}/check-in`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({});
    expect(clientCheckIn.status).toBe(403);

    const crossTenant = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.foreignMaid._id,
        clientId: fx.foreignClient._id,
        localityId: fx.foreignLocality._id,
        scheduledStart: '2026-08-22T10:00:00.000Z',
        scheduledEnd: '2026-08-22T12:00:00.000Z',
      });
    expect(crossTenant.status).toBe(400);
  });

  it('isolates company get/patch and hours report by tenant', async () => {
    const fx = await seedMatrixFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);
    const otherStaffToken = await login(app, fx.otherStaff.user.username, fx.otherStaff.password);

    const forbiddenGet = await request(app)
      .get(`/api/companies/${fx.company._id}`)
      .set('Authorization', `Bearer ${otherStaffToken}`);
    expect(forbiddenGet.status).toBe(403);

    const forbiddenPatch = await request(app)
      .patch(`/api/companies/${fx.company._id}`)
      .set('Authorization', `Bearer ${otherStaffToken}`)
      .send({ name: 'Hijacked' });
    expect(forbiddenPatch.status).toBe(403);

    const ownReport = await request(app)
      .get('/api/reports/hours')
      .query({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-31T23:59:59.999Z',
      })
      .set('Authorization', `Bearer ${staffToken}`);
    expect(ownReport.status).toBe(200);
    expect(ownReport.body.totals.appointmentCount).toBe(1);
    expect(ownReport.body.totals.hours).toBe(1);
    expect(ownReport.body.totals.cost).toBe(25);

    const otherReport = await request(app)
      .get('/api/reports/hours')
      .query({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-31T23:59:59.999Z',
      })
      .set('Authorization', `Bearer ${otherStaffToken}`);
    expect(otherReport.status).toBe(200);
    expect(otherReport.body.totals.appointmentCount).toBe(0);
    expect(otherReport.body.totals.hours).toBe(0);
  });

  it('scopes notifications to the recipient and denies marking others read', async () => {
    const fx = await seedMatrixFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);
    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);
    const clientToken = await login(app, fx.clientUser.user.username, fx.clientUser.password);

    await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-23T10:00:00.000Z',
        scheduledEnd: '2026-08-23T12:00:00.000Z',
      });

    const maidNotes = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${maidToken}`);
    expect(maidNotes.status).toBe(200);
    expect(maidNotes.body.items.length).toBeGreaterThanOrEqual(1);
    const maidNoteId = maidNotes.body.items[0]._id;

    const clientNotes = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(clientNotes.status).toBe(200);
    expect(clientNotes.body.items.length).toBeGreaterThanOrEqual(1);

    const steal = await request(app)
      .patch(`/api/notifications/${maidNoteId}/read`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(steal.status).toBe(404);

    const { user, password } = await seedUnprivilegedUser({
      username: 'mx_nobody',
      email: 'mx_nobody@example.com',
    });
    const noCompanyToken = await login(app, user.username, password);
    const noCompany = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${noCompanyToken}`);
    expect(noCompany.status).toBe(403);
    expect(noCompany.body.code).toBe('NO_COMPANY');
  });

  it('denies MAID from creating companies or maids', async () => {
    const fx = await seedMatrixFixture();
    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);

    const createCompany = await request(app)
      .post('/api/companies')
      .set('Authorization', `Bearer ${maidToken}`)
      .send({ name: 'Should Fail' });
    expect(createCompany.status).toBe(403);

    const createMaid = await request(app)
      .post('/api/maids')
      .set('Authorization', `Bearer ${maidToken}`)
      .send({ displayName: 'Rogue' });
    expect(createMaid.status).toBe(403);
  });
});
