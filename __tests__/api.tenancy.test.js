/**
 * @jest-environment node
 */

process.env.JWT_SECRET = 'test-jwt-secret';
process.env.NODE_ENV = 'test';

const request = require('supertest');
const {
  connectTestDatabase,
  disconnectTestDatabase,
  clearDatabase,
  createTestApp,
  seedAdminUser,
  seedUnprivilegedUser,
} = require('./helpers/apiTestUtils');
const Company = require('../api/models/assets/Company');
const Staff = require('../api/models/assets/Staff');
const Maid = require('../api/models/assets/Maid');
const Client = require('../api/models/assets/Client');
const Locality = require('../api/models/assets/Locality');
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

async function grantCompanyPermissions(userId, companyId, actions = STAFF_ACTIONS) {
  for (const permission of actions) {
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

async function seedStaffUser({
  username = 'staff1',
  email = 'staff1@example.com',
  password = 'Password123!',
  companyName = 'Alpha Cleaners',
  role = 'STAFF',
} = {}) {
  const hashed = await bcrypt.hash(password, 10);
  const user = await User.create({
    username,
    email,
    password: hashed,
    isVerified: true,
    displayName: username,
  });
  const company = await Company.create({
    name: companyName,
    status: 'ACTIVE',
    timezone: 'UTC',
    ...auditFields(user._id),
  });
  const Model = PROFILE_MODEL[role] || Staff;
  const profile = await Model.create({
    companyId: company._id,
    userId: user._id,
    name: username,
    active: true,
    ...auditFields(user._id),
  });
  if (role === 'STAFF') {
    await grantCompanyPermissions(user._id, company._id);
  }
  return { user, company, profile, password };
}

describe('Company tenancy + master data', () => {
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

  it('enriches /auth/me with profile and company', async () => {
    const { user, company, password } = await seedStaffUser({ role: 'STAFF' });
    const token = await login(app, user.username, password);

    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.profileKind).toBe('STAFF');
    expect(res.body.membership).toMatchObject({
      role: 'STAFF',
      companyId: String(company._id),
    });
    expect(res.body.company).toMatchObject({
      id: String(company._id),
      name: company.name,
      status: 'ACTIVE',
    });
  });

  it('allows platform admin to create a company', async () => {
    const { password } = await seedAdminUser();
    const token = await login(app, 'admin', password);

    const res = await request(app)
      .post('/api/companies')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'New Co', timezone: 'America/New_York' });

    expect(res.status).toBe(201);
    expect(res.body.company.name).toBe('New Co');
    expect(res.body.company.timezone).toBe('America/New_York');
  });

  it('denies non-admin from creating companies', async () => {
    const { user, password } = await seedStaffUser({ role: 'STAFF' });
    const token = await login(app, user.username, password);

    const res = await request(app)
      .post('/api/companies')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Should Fail' });

    expect(res.status).toBe(403);
  });

  it('isolates maids/clients/localities by companyId', async () => {
    const alpha = await seedStaffUser({
      username: 'alpha_staff',
      email: 'alpha@example.com',
      companyName: 'Alpha Co',
      role: 'STAFF',
    });
    const beta = await seedStaffUser({
      username: 'beta_staff',
      email: 'beta@example.com',
      companyName: 'Beta Co',
      role: 'STAFF',
    });

    const alphaToken = await login(app, alpha.user.username, alpha.password);
    const betaToken = await login(app, beta.user.username, beta.password);

    const maidRes = await request(app)
      .post('/api/maids')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({ displayName: 'Alpha Maid' });
    expect(maidRes.status).toBe(201);
    const maidId = maidRes.body.maid._id;

    const clientRes = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({ displayName: 'Alpha Client' });
    expect(clientRes.status).toBe(201);
    const clientId = clientRes.body.client._id;

    const localityRes = await request(app)
      .post('/api/localities')
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({ clientId, label: 'Alpha Site', address: '1 Main St' });
    expect(localityRes.status).toBe(201);
    expect(localityRes.body.locality.workDayStart).toBe('09:00');
    expect(localityRes.body.locality.workDayEnd).toBe('17:00');

    const rateRes = await request(app)
      .post(`/api/maids/${maidId}/rates`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .send({ hourlyRate: 30, currency: 'USD', effectiveFrom: '2026-01-01' });
    expect(rateRes.status).toBe(201);

    const betaMaids = await request(app)
      .get('/api/maids')
      .set('Authorization', `Bearer ${betaToken}`);
    expect(betaMaids.status).toBe(200);
    expect(betaMaids.body.items).toHaveLength(0);

    const betaClients = await request(app)
      .get('/api/clients')
      .set('Authorization', `Bearer ${betaToken}`);
    expect(betaClients.status).toBe(200);
    expect(betaClients.body.items).toHaveLength(0);

    const betaGetMaid = await request(app)
      .get(`/api/maids/${maidId}`)
      .set('Authorization', `Bearer ${betaToken}`);
    expect(betaGetMaid.status).toBe(404);

    const betaGetClient = await request(app)
      .get(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${betaToken}`);
    expect(betaGetClient.status).toBe(404);

    const alphaMaids = await request(app)
      .get('/api/maids')
      .set('Authorization', `Bearer ${alphaToken}`);
    expect(alphaMaids.body.items).toHaveLength(1);
    expect(alphaMaids.body.items[0].displayName).toBe('Alpha Maid');
  });

  it('denies maid profiles from managing staff-only resources', async () => {
    const owner = await seedStaffUser({
      username: 'owner1',
      email: 'owner1@example.com',
      role: 'STAFF',
    });

    const hashed = await bcrypt.hash('Password123!', 10);
    const maidUser = await User.create({
      username: 'maid_user',
      email: 'maid_user@example.com',
      password: hashed,
      isVerified: true,
    });
    await Maid.create({
      companyId: owner.company._id,
      userId: maidUser._id,
      name: 'maid_user',
      active: true,
      ...auditFields(owner.user._id),
    });

    const token = await login(app, 'maid_user', 'Password123!');
    const res = await request(app)
      .post('/api/maids')
      .set('Authorization', `Bearer ${token}`)
      .send({ displayName: 'Rogue maid' });
    expect(res.status).toBe(403);
  });

  it('denies users without a linked profile from domain routes', async () => {
    const { user, password } = await seedUnprivilegedUser();
    const token = await login(app, user.username, password);

    const res = await request(app)
      .get('/api/clients')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('NO_COMPANY');
  });

  it('allows staff to add members by email and supports multi-company staff', async () => {
    const owner = await seedStaffUser({
      username: 'owner2',
      email: 'owner2@example.com',
      role: 'STAFF',
      companyName: 'Gamma Co',
    });
    const other = await seedStaffUser({
      username: 'taken',
      email: 'taken@example.com',
      role: 'STAFF',
      companyName: 'Other Co',
    });
    const free = await seedUnprivilegedUser({
      username: 'freeuser',
      email: 'free@example.com',
      password: 'Password123!',
    });

    const token = await login(app, owner.user.username, owner.password);

    const ok = await request(app)
      .post(`/api/companies/${owner.company._id}/members`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: free.user.email });
    expect(ok.status).toBe(201);
    expect(ok.body.staff.kind).toBe('STAFF');

    const multi = await request(app)
      .post(`/api/companies/${owner.company._id}/members`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: other.user.email });
    expect(multi.status).toBe(201);
    expect(multi.body.staff.kind).toBe('STAFF');

    const duplicate = await request(app)
      .post(`/api/companies/${owner.company._id}/members`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: free.user.email });
    expect(duplicate.status).toBe(409);
  });

  it('prevents cross-tenant locality client references', async () => {
    const alpha = await seedStaffUser({
      username: 'a1',
      email: 'a1@example.com',
      companyName: 'A1 Co',
    });
    const beta = await seedStaffUser({
      username: 'b1',
      email: 'b1@example.com',
      companyName: 'B1 Co',
    });

    const alphaClient = await Client.create({
      companyId: alpha.company._id,
      name: 'Secret Client',
      active: true,
      ...auditFields(alpha.user._id),
    });

    const betaToken = await login(app, beta.user.username, beta.password);
    const res = await request(app)
      .post('/api/localities')
      .set('Authorization', `Bearer ${betaToken}`)
      .send({ clientId: alphaClient._id, label: 'Hack site' });

    expect(res.status).toBe(400);
  });

  it('cascades locality delete when client is deleted', async () => {
    const { user, company, password } = await seedStaffUser({ role: 'STAFF' });
    const token = await login(app, user.username, password);

    const client = await Client.create({
      companyId: company._id,
      name: 'To Delete',
      active: true,
      ...auditFields(user._id),
    });
    await Locality.create({
      companyId: company._id,
      clientId: client._id,
      name: 'Site',
      address: 'x',
      ...auditFields(user._id),
    });

    const res = await request(app)
      .delete(`/api/clients/${client._id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);

    const left = await Locality.countDocuments({ clientId: client._id });
    expect(left).toBe(0);
  });

  it('scopes company list to own company for staff', async () => {
    const alpha = await seedStaffUser({
      username: 'list_a',
      email: 'list_a@example.com',
      companyName: 'List A',
    });
    await seedStaffUser({
      username: 'list_b',
      email: 'list_b@example.com',
      companyName: 'List B',
    });

    const token = await login(app, alpha.user.username, alpha.password);
    const res = await request(app).get('/api/companies').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].name).toBe('List A');
  });
});
