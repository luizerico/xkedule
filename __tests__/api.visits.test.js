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
const Visit = require('../api/models/Visit');
const Notification = require('../api/models/Notification');
const Permission = require('../api/models/Permission');
const User = require('../api/models/User');
const bcrypt = require('bcryptjs');
const {
  createMemoryEmailSender,
  setEmailSender,
  resetEmailSender,
} = require('../api/services/emailService');

const STAFF_ACTIONS = ['VIEW', 'MANAGE', 'SCHEDULE', 'ASSOCIATE', 'REPORT', 'CHECK_IN'];

async function login(app, username, password) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  return res.body.token;
}

async function createUser({ username, email, password = 'Password123!', displayName }) {
  const hashed = await bcrypt.hash(password, 10);
  const user = await User.create({
    username,
    email,
    password: hashed,
    isVerified: true,
    displayName: displayName || username,
  });
  return { user, password };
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

function auditFields(userId) {
  return { ownerId: userId, createdBy: userId, updatedBy: userId };
}

async function seedVisitFixture() {
  const staff = await createUser({ username: 'visit_staff', email: 'visit_staff@example.com' });
  const maidUser = await createUser({
    username: 'visit_maid',
    email: 'visit_maid@example.com',
    displayName: 'Maid User',
  });
  const clientUser = await createUser({
    username: 'visit_client',
    email: 'visit_client@example.com',
    displayName: 'Client User',
  });
  const outsider = await createUser({ username: 'other_staff', email: 'other_staff@example.com' });

  const company = await Company.create({
    name: 'Visit Co',
    status: 'ACTIVE',
    timezone: 'UTC',
    ...auditFields(staff.user._id),
  });
  const otherCompany = await Company.create({
    name: 'Other Co',
    status: 'ACTIVE',
    timezone: 'UTC',
    ...auditFields(outsider.user._id),
  });

  await Staff.create({
    companyId: company._id,
    userId: staff.user._id,
    name: 'Staff User',
    active: true,
    ...auditFields(staff.user._id),
  });
  await grantCompanyPermissions(staff.user._id, company._id);

  await Staff.create({
    companyId: otherCompany._id,
    userId: outsider.user._id,
    name: 'Other Staff',
    active: true,
    ...auditFields(outsider.user._id),
  });
  await grantCompanyPermissions(outsider.user._id, otherCompany._id);

  const maid = await Maid.create({
    companyId: company._id,
    userId: maidUser.user._id,
    name: 'Maria',
    active: true,
    ...auditFields(staff.user._id),
  });
  const client = await Client.create({
    companyId: company._id,
    userId: clientUser.user._id,
    name: 'Acme Home',
    active: true,
    ...auditFields(staff.user._id),
  });
  const locality = await Locality.create({
    companyId: company._id,
    clientId: client._id,
    name: 'Main',
    address: '1 Main St',
    ...auditFields(staff.user._id),
  });

  return { company, otherCompany, staff, maidUser, clientUser, outsider, maid, client, locality };
}

describe('Visits + notifications', () => {
  let app;
  let mailer;

  beforeAll(async () => {
    await connectTestDatabase();
    app = createTestApp();
  }, 120000);

  afterAll(async () => {
    await disconnectTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    mailer = createMemoryEmailSender();
    setEmailSender(mailer);
  });

  afterEach(() => {
    resetEmailSender();
  });

  it('allows staff to create a visit and notifies maid + client', async () => {
    const fx = await seedVisitFixture();
    const token = await login(app, fx.staff.user.username, fx.staff.password);

    const start = new Date('2026-08-10T14:00:00.000Z');
    const end = new Date('2026-08-10T16:00:00.000Z');

    const res = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${token}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: start.toISOString(),
        scheduledEnd: end.toISOString(),
        notes: 'Deep clean',
      });

    expect(res.status).toBe(201);
    expect(res.body.visit.status).toBe('SCHEDULED');
    expect(res.body.visit.maid.name).toBe('Maria');

    const notifications = await Notification.find({}).lean();
    expect(notifications.length).toBe(2);
    const userIds = notifications.map((n) => String(n.userId)).sort();
    expect(userIds).toEqual(
      [String(fx.maidUser.user._id), String(fx.clientUser.user._id)].sort()
    );
    expect(notifications.every((n) => n.type === 'VISIT_CREATED')).toBe(true);
    expect(mailer.messages.length).toBe(2);
  });

  it('denies unprivileged (no company) from listing visits', async () => {
    const { user, password } = await seedUnprivilegedUser();
    const token = await login(app, user.username, password);

    const res = await request(app)
      .get('/api/visits')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('scopes maid list to own visits and isolates tenants', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const start = new Date('2026-08-11T10:00:00.000Z');
    const end = new Date('2026-08-11T12:00:00.000Z');
    const createRes = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: start.toISOString(),
        scheduledEnd: end.toISOString(),
      });
    expect(createRes.status).toBe(201);
    const visitId = createRes.body.visit._id;

    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);
    const maidList = await request(app)
      .get('/api/visits')
      .set('Authorization', `Bearer ${maidToken}`);
    expect(maidList.status).toBe(200);
    expect(maidList.body.items).toHaveLength(1);
    expect(maidList.body.items[0]._id).toBe(visitId);

    const outsiderToken = await login(app, fx.outsider.user.username, fx.outsider.password);
    const outsiderList = await request(app)
      .get('/api/visits')
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderList.status).toBe(200);
    expect(outsiderList.body.items).toHaveLength(0);

    const outsiderGet = await request(app)
      .get(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderGet.status).toBe(404);
  });

  it('supports status workflow check-in/out and notifies staff + client', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const start = new Date('2026-08-12T09:00:00.000Z');
    const end = new Date('2026-08-12T11:00:00.000Z');
    const createRes = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: start.toISOString(),
        scheduledEnd: end.toISOString(),
      });
    const visitId = createRes.body.visit._id;
    mailer.clear();
    await Notification.deleteMany({});

    const confirmRes = await request(app)
      .patch(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'CONFIRMED' });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.visit.status).toBe('CONFIRMED');

    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);
    const checkIn = await request(app)
      .post(`/api/visits/${visitId}/check-in`)
      .set('Authorization', `Bearer ${maidToken}`)
      .send({});
    expect(checkIn.status).toBe(200);
    expect(checkIn.body.visit.status).toBe('IN_PROGRESS');
    expect(checkIn.body.visit.actualStart).toBeTruthy();

    const startedNotes = await Notification.find({ type: 'VISIT_STARTED' }).lean();
    const startedUserIds = startedNotes.map((n) => String(n.userId));
    expect(startedUserIds).toContain(String(fx.clientUser.user._id));
    expect(startedUserIds).toContain(String(fx.staff.user._id));

    const checkOut = await request(app)
      .post(`/api/visits/${visitId}/check-out`)
      .set('Authorization', `Bearer ${maidToken}`)
      .send({});
    expect(checkOut.status).toBe(200);
    expect(checkOut.body.visit.status).toBe('COMPLETED');
    expect(checkOut.body.visit.actualEnd).toBeTruthy();
  });

  it('cancels a visit and notifies maid + client', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const start = new Date('2026-08-13T09:00:00.000Z');
    const end = new Date('2026-08-13T11:00:00.000Z');
    const createRes = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: start.toISOString(),
        scheduledEnd: end.toISOString(),
      });
    const visitId = createRes.body.visit._id;
    await Notification.deleteMany({});
    mailer.clear();

    const cancelRes = await request(app)
      .post(`/api/visits/${visitId}/cancel`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ notes: 'Client request' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.visit.status).toBe('CANCELLED');

    const notes = await Notification.find({ type: 'VISIT_CANCELLED' }).lean();
    expect(notes).toHaveLength(2);
  });

  it('lists and marks notifications read', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-14T10:00:00.000Z',
        scheduledEnd: '2026-08-14T12:00:00.000Z',
      });

    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);
    const listRes = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${maidToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items.length).toBeGreaterThanOrEqual(1);

    const countRes = await request(app)
      .get('/api/notifications/unread-count')
      .set('Authorization', `Bearer ${maidToken}`);
    expect(countRes.status).toBe(200);
    expect(countRes.body.count).toBeGreaterThanOrEqual(1);

    const notifId = listRes.body.items[0]._id;
    const readRes = await request(app)
      .patch(`/api/notifications/${notifId}/read`)
      .set('Authorization', `Bearer ${maidToken}`);
    expect(readRes.status).toBe(200);
    expect(readRes.body.notification.readAt).toBeTruthy();

    const allRead = await request(app)
      .post('/api/notifications/read-all')
      .set('Authorization', `Bearer ${maidToken}`);
    expect(allRead.status).toBe(200);
  });

  it('rejects invalid status transitions', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const createRes = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-15T10:00:00.000Z',
        scheduledEnd: '2026-08-15T12:00:00.000Z',
      });
    const visitId = createRes.body.visit._id;

    const bad = await request(app)
      .patch(`/api/visits/${visitId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'COMPLETED' });
    expect(bad.status).toBe(400);

    await Visit.findByIdAndUpdate(visitId, { status: 'CANCELLED' });
    const cancelAgain = await request(app)
      .post(`/api/visits/${visitId}/cancel`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({});
    expect(cancelAgain.status).toBe(400);
  });

  it('denies maid from creating visits', async () => {
    const fx = await seedVisitFixture();
    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);

    const res = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${maidToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-16T10:00:00.000Z',
        scheduledEnd: '2026-08-16T12:00:00.000Z',
      });
    expect(res.status).toBe(403);
  });

  it('rejects overlapping visits for the same maid with a 409 conflict', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const first = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-17T10:00:00.000Z',
        scheduledEnd: '2026-08-17T12:00:00.000Z',
      });
    expect(first.status).toBe(201);

    const overlapping = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-17T11:00:00.000Z',
        scheduledEnd: '2026-08-17T13:00:00.000Z',
      });
    expect(overlapping.status).toBe(409);
    expect(overlapping.body.code).toBe('SCHEDULE_CONFLICT');
    expect(Array.isArray(overlapping.body.conflicts)).toBe(true);
    expect(overlapping.body.conflicts).toHaveLength(1);
    expect(overlapping.body.conflicts[0]._id).toBe(first.body.visit._id);

    const nonOverlapping = await request(app)
      .post('/api/visits')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-17T12:00:00.000Z',
        scheduledEnd: '2026-08-17T13:00:00.000Z',
      });
    expect(nonOverlapping.status).toBe(201);
  });
});
