/**
 * @jest-environment node
 */

process.env.JWT_SECRET = 'test-jwt-secret';
process.env.NODE_ENV = 'test';
process.env.EMAIL_PROVIDER = 'memory';

const request = require('supertest');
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
const bcrypt = require('bcryptjs');

const STAFF_ACTIONS = ['VIEW', 'MANAGE', 'SCHEDULE', 'ASSOCIATE', 'REPORT', 'CHECK_IN'];
const PROFILE_MODEL = { STAFF: Staff, MAID: Maid, CLIENT: Client };

async function login(app, username, password) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token;
}

function auditFields(userId) {
  return { ownerId: userId, createdBy: userId, updatedBy: userId };
}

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

async function seedPortalFixture() {
  const staffSeed = await User.create({
    username: 'portal_owner',
    email: 'portal_owner@example.com',
    password: await bcrypt.hash('Password123!', 10),
    isVerified: true,
  });
  const company = await Company.create({
    name: 'Portal Co',
    status: 'ACTIVE',
    timezone: 'UTC',
    ...auditFields(staffSeed._id),
  });

  const staff = await seedCompanyUser({
    username: 'portal_staff',
    email: 'portal_staff@example.com',
    role: 'STAFF',
    company,
  });
  const maidUser = await seedCompanyUser({
    username: 'portal_maid',
    email: 'portal_maid@example.com',
    role: 'MAID',
    company,
    displayName: 'Maria',
  });
  const clientUser = await seedCompanyUser({
    username: 'portal_client',
    email: 'portal_client@example.com',
    role: 'CLIENT',
    company,
    displayName: 'Acme Home',
  });
  const otherClient = await seedCompanyUser({
    username: 'other_client',
    email: 'other_client@example.com',
    role: 'CLIENT',
    company,
    displayName: 'Other Home',
  });

  const maid = maidUser.profile;
  const client = clientUser.profile;
  const otherClientProfile = otherClient.profile;

  const locality = await Locality.create({
    companyId: company._id,
    clientId: client._id,
    name: 'Main',
    address: '1 Main St',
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
    hourlyRate: 30,
    currency: 'USD',
    effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
    effectiveTo: null,
  });

  return {
    company,
    staff,
    maidUser,
    clientUser,
    otherClient,
    maid,
    client,
    locality,
  };
}

describe('Portals + hours report', () => {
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

  it('lets clients list only their own localities', async () => {
    const fx = await seedPortalFixture();
    const token = await login(app, fx.clientUser.user.username, fx.clientUser.password);

    const res = await request(app)
      .get('/api/localities')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].label).toBe('Main');
  });

  it('scopes maid to an empty locality list (no view/manage permission)', async () => {
    const fx = await seedPortalFixture();
    const token = await login(app, fx.maidUser.user.username, fx.maidUser.password);

    const res = await request(app)
      .get('/api/localities')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(0);
  });

  it('aggregates hours × rate for staff and denies others', async () => {
    const fx = await seedPortalFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    await Appointment.create({
      companyId: fx.company._id,
      maidIds: [fx.maid._id],
      clientId: fx.client._id,
      localityId: fx.locality._id,
      scheduledStart: new Date('2026-08-10T10:00:00.000Z'),
      scheduledEnd: new Date('2026-08-10T12:00:00.000Z'),
      actualStart: new Date('2026-08-10T10:00:00.000Z'),
      actualEnd: new Date('2026-08-10T12:00:00.000Z'),
      status: 'COMPLETED',
      ...auditFields(fx.staff.user._id),
    });

    const ok = await request(app)
      .get('/api/reports/hours')
      .query({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-31T23:59:59.999Z',
        groupBy: 'maid',
      })
      .set('Authorization', `Bearer ${staffToken}`);

    expect(ok.status).toBe(200);
    expect(ok.body.totals.appointmentCount).toBe(1);
    expect(ok.body.totals.hours).toBe(2);
    expect(ok.body.totals.cost).toBe(60);
    expect(ok.body.rows).toHaveLength(1);
    expect(ok.body.rows[0].maidName).toBe('Maria');

    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);
    const denied = await request(app)
      .get('/api/reports/hours')
      .query({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-31T23:59:59.999Z',
      })
      .set('Authorization', `Bearer ${maidToken}`);
    expect(denied.status).toBe(403);

    const { user, password } = await seedUnprivilegedUser();
    const noCompany = await login(app, user.username, password);
    const noCo = await request(app)
      .get('/api/reports/hours')
      .query({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-31T23:59:59.999Z',
      })
      .set('Authorization', `Bearer ${noCompany}`);
    expect(noCo.status).toBe(403);
  });

  it('requires from/to for hours report', async () => {
    const fx = await seedPortalFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const res = await request(app)
      .get('/api/reports/hours')
      .set('Authorization', `Bearer ${staffToken}`);

    expect(res.status).toBe(400);
  });

  it('groups hours by maid and client', async () => {
    const fx = await seedPortalFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    await Appointment.create({
      companyId: fx.company._id,
      maidIds: [fx.maid._id],
      clientId: fx.client._id,
      localityId: fx.locality._id,
      scheduledStart: new Date('2026-08-11T09:00:00.000Z'),
      scheduledEnd: new Date('2026-08-11T10:00:00.000Z'),
      actualStart: new Date('2026-08-11T09:00:00.000Z'),
      actualEnd: new Date('2026-08-11T10:00:00.000Z'),
      status: 'COMPLETED',
      ...auditFields(fx.staff.user._id),
    });

    const res = await request(app)
      .get('/api/reports/hours')
      .query({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-31T23:59:59.999Z',
        groupBy: 'maid,client',
      })
      .set('Authorization', `Bearer ${staffToken}`);

    expect(res.status).toBe(200);
    expect(res.body.rows[0].maidName).toBe('Maria');
    expect(res.body.rows[0].clientName).toBe('Acme Home');
    expect(res.body.rows[0].cost).toBe(30);
  });
});
