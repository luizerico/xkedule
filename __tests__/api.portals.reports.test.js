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
const Company = require('../api/models/Company');
const Membership = require('../api/models/Membership');
const MaidProfile = require('../api/models/MaidProfile');
const ClientProfile = require('../api/models/ClientProfile');
const Locality = require('../api/models/Locality');
const RatePeriod = require('../api/models/RatePeriod');
const Visit = require('../api/models/Visit');
const User = require('../api/models/User');
const bcrypt = require('bcryptjs');

async function login(app, username, password) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token;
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
  const membership = await Membership.create({
    userId: user._id,
    companyId: company._id,
    role,
  });
  return { user, membership, password };
}

async function seedPortalFixture() {
  const company = await Company.create({
    name: 'Portal Co',
    status: 'ACTIVE',
    timezone: 'UTC',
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
  });
  const clientUser = await seedCompanyUser({
    username: 'portal_client',
    email: 'portal_client@example.com',
    role: 'CLIENT',
    company,
  });
  const otherClient = await seedCompanyUser({
    username: 'other_client',
    email: 'other_client@example.com',
    role: 'CLIENT',
    company,
  });

  const maid = await MaidProfile.create({
    companyId: company._id,
    userId: maidUser.user._id,
    displayName: 'Maria',
    active: true,
  });
  const client = await ClientProfile.create({
    companyId: company._id,
    userId: clientUser.user._id,
    displayName: 'Acme Home',
    active: true,
  });
  const otherClientProfile = await ClientProfile.create({
    companyId: company._id,
    userId: otherClient.user._id,
    displayName: 'Other Home',
    active: true,
  });
  const locality = await Locality.create({
    companyId: company._id,
    clientId: client._id,
    label: 'Main',
    address: '1 Main St',
  });
  await Locality.create({
    companyId: company._id,
    clientId: otherClientProfile._id,
    label: 'Other Site',
    address: '9 Other St',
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

  it('denies maid from listing localities', async () => {
    const fx = await seedPortalFixture();
    const token = await login(app, fx.maidUser.user.username, fx.maidUser.password);

    const res = await request(app)
      .get('/api/localities')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('aggregates hours × rate for staff and denies others', async () => {
    const fx = await seedPortalFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    await Visit.create({
      companyId: fx.company._id,
      maidId: fx.maid._id,
      clientId: fx.client._id,
      localityId: fx.locality._id,
      scheduledStart: new Date('2026-08-10T10:00:00.000Z'),
      scheduledEnd: new Date('2026-08-10T12:00:00.000Z'),
      actualStart: new Date('2026-08-10T10:00:00.000Z'),
      actualEnd: new Date('2026-08-10T12:00:00.000Z'),
      status: 'COMPLETED',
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
    expect(ok.body.totals.visitCount).toBe(1);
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

    await Visit.create({
      companyId: fx.company._id,
      maidId: fx.maid._id,
      clientId: fx.client._id,
      localityId: fx.locality._id,
      scheduledStart: new Date('2026-08-11T09:00:00.000Z'),
      scheduledEnd: new Date('2026-08-11T10:00:00.000Z'),
      actualStart: new Date('2026-08-11T09:00:00.000Z'),
      actualEnd: new Date('2026-08-11T10:00:00.000Z'),
      status: 'COMPLETED',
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
