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
const Appointment = require('../api/models/Appointment');
const Notification = require('../api/models/Notification');
const Permission = require('../api/models/Permission');
const Group = require('../api/models/Group');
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
    name: 'Appointment Co',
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

describe('Appointments + notifications', () => {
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

  it('allows staff to create a appointment and notifies maid + client', async () => {
    const fx = await seedVisitFixture();
    const token = await login(app, fx.staff.user.username, fx.staff.password);

    const start = new Date('2026-08-10T14:00:00.000Z');
    const end = new Date('2026-08-10T16:00:00.000Z');

    const res = await request(app)
      .post('/api/appointments')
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
    expect(res.body.appointment.status).toBe('SCHEDULED');
    expect(res.body.appointment.maid.name).toBe('Maria');

    const notifications = await Notification.find({}).lean();
    expect(notifications.length).toBe(2);
    const userIds = notifications.map((n) => String(n.userId)).sort();
    expect(userIds).toEqual(
      [String(fx.maidUser.user._id), String(fx.clientUser.user._id)].sort()
    );
    expect(notifications.every((n) => n.type === 'APPOINTMENT_CREATED')).toBe(true);
    expect(mailer.messages.length).toBe(2);
  });

  it('paginates appointment list without a date range', async () => {
    const fx = await seedVisitFixture();
    const token = await login(app, fx.staff.user.username, fx.staff.password);

    for (let i = 0; i < 3; i += 1) {
      const start = new Date(`2026-09-0${i + 1}T14:00:00.000Z`);
      const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
      const created = await request(app)
        .post('/api/appointments')
        .set('Authorization', `Bearer ${token}`)
        .send({
          maidId: fx.maid._id,
          clientId: fx.client._id,
          localityId: fx.locality._id,
          scheduledStart: start.toISOString(),
          scheduledEnd: end.toISOString(),
        });
      expect(created.status).toBe(201);
    }

    const page1 = await request(app)
      .get('/api/appointments?page=1&limit=2&sort=scheduledStart&order=desc')
      .set('Authorization', `Bearer ${token}`);
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.pagination.total).toBeGreaterThanOrEqual(3);
    expect(page1.body.pagination.totalPages).toBeGreaterThanOrEqual(2);
    expect(page1.body.pagination.hasNext).toBe(true);

    const page2 = await request(app)
      .get('/api/appointments?page=2&limit=2&sort=scheduledStart&order=desc')
      .set('Authorization', `Bearer ${token}`);
    expect(page2.status).toBe(200);
    expect(page2.body.items.length).toBeGreaterThanOrEqual(1);
    expect(page2.body.pagination.page).toBe(2);
  });

  it('denies unprivileged (no company) from listing appointments', async () => {
    const { user, password } = await seedUnprivilegedUser();
    const token = await login(app, user.username, password);

    const res = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('scopes maid list to own appointments and isolates tenants', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const start = new Date('2026-08-11T10:00:00.000Z');
    const end = new Date('2026-08-11T12:00:00.000Z');
    const createRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: start.toISOString(),
        scheduledEnd: end.toISOString(),
      });
    expect(createRes.status).toBe(201);
    const appointmentId = createRes.body.appointment._id;

    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);
    const maidList = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${maidToken}`);
    expect(maidList.status).toBe(200);
    expect(maidList.body.items).toHaveLength(1);
    expect(maidList.body.items[0]._id).toBe(appointmentId);

    const outsiderToken = await login(app, fx.outsider.user.username, fx.outsider.password);
    const outsiderList = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderList.status).toBe(200);
    expect(outsiderList.body.items).toHaveLength(0);

    const outsiderGet = await request(app)
      .get(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect(outsiderGet.status).toBe(404);
  });

  it('supports status workflow check-in/out and notifies staff + client', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const start = new Date('2026-08-12T09:00:00.000Z');
    const end = new Date('2026-08-12T11:00:00.000Z');
    const createRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: start.toISOString(),
        scheduledEnd: end.toISOString(),
      });
    const appointmentId = createRes.body.appointment._id;
    mailer.clear();
    await Notification.deleteMany({});

    const confirmRes = await request(app)
      .patch(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'CONFIRMED' });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.appointment.status).toBe('CONFIRMED');

    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);
    const checkIn = await request(app)
      .post(`/api/appointments/${appointmentId}/check-in`)
      .set('Authorization', `Bearer ${maidToken}`)
      .send({ date: '2026-08-12', actualStart: '2026-08-12T09:15:00.000Z' });
    expect(checkIn.status).toBe(200);
    expect(checkIn.body.appointment.status).toBe('IN_PROGRESS');
    expect(checkIn.body.appointment.actualStart).toBeTruthy();
    expect(checkIn.body.appointment.dailyLogs).toHaveLength(1);
    expect(checkIn.body.appointment.dailyLogs[0].date).toBe('2026-08-12');

    const startedNotes = await Notification.find({ type: 'APPOINTMENT_STARTED' }).lean();
    const startedUserIds = startedNotes.map((n) => String(n.userId));
    expect(startedUserIds).toContain(String(fx.clientUser.user._id));
    expect(startedUserIds).toContain(String(fx.staff.user._id));

    const checkOut = await request(app)
      .post(`/api/appointments/${appointmentId}/check-out`)
      .set('Authorization', `Bearer ${maidToken}`)
      .send({ date: '2026-08-12', actualEnd: '2026-08-12T11:10:00.000Z' });
    expect(checkOut.status).toBe(200);
    expect(checkOut.body.appointment.status).toBe('COMPLETED');
    expect(checkOut.body.appointment.actualEnd).toBeTruthy();

    const customIn = '2026-08-12T14:30:00.000Z';
    const customOut = '2026-08-12T17:45:00.000Z';
    const timesRes = await request(app)
      .patch(`/api/appointments/${appointmentId}/actual-times`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ date: '2026-08-12', actualStart: customIn, actualEnd: customOut });
    expect(timesRes.status).toBe(200);
    expect(new Date(timesRes.body.appointment.actualStart).toISOString()).toBe(customIn);
    expect(new Date(timesRes.body.appointment.actualEnd).toISOString()).toBe(customOut);
    expect(createRes.body.appointment.dailyLogs[0].date).toBe('2026-08-12');
  });

  it('defaults appointment work day hours from the locality', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    await request(app)
      .patch(`/api/localities/${fx.locality._id}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ workDayStart: '07:30', workDayEnd: '15:30' })
      .expect(200);

    const createRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-14T12:00:00.000Z',
        scheduledEnd: '2026-08-14T20:00:00.000Z',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.appointment.workDayStart).toBe('07:30');
    expect(createRes.body.appointment.workDayEnd).toBe('15:30');
  });

  it('supports per-day check-in/out for multi-day appointments', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const createRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-20T12:00:00.000Z',
        scheduledEnd: '2026-08-22T20:00:00.000Z',
        workDayStart: '08:00',
        workDayEnd: '16:00',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.appointment.workDayStart).toBe('08:00');
    const days = [
      ...new Set((createRes.body.appointment.dailyLogs || []).map((d) => d.date)),
    ];
    expect(days.length).toBeGreaterThanOrEqual(2);
    const appointmentId = createRes.body.appointment._id;

    for (let i = 0; i < days.length; i += 1) {
      const date = days[i];
      const cin = await request(app)
        .post(`/api/appointments/${appointmentId}/check-in`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ date, actualStart: `${date}T12:00:00.000Z` });
      expect(cin.status).toBe(200);
      expect(cin.body.appointment.status).toBe('IN_PROGRESS');

      const cout = await request(app)
        .post(`/api/appointments/${appointmentId}/check-out`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ date, actualEnd: `${date}T20:00:00.000Z` });
      expect(cout.status).toBe(200);
      if (i === days.length - 1) {
        expect(cout.body.appointment.status).toBe('COMPLETED');
      } else {
        expect(cout.body.appointment.status).toBe('IN_PROGRESS');
      }
    }
  });

  it('cancels a appointment and notifies maid + client', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const start = new Date('2026-08-13T09:00:00.000Z');
    const end = new Date('2026-08-13T11:00:00.000Z');
    const createRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: start.toISOString(),
        scheduledEnd: end.toISOString(),
      });
    const appointmentId = createRes.body.appointment._id;
    await Notification.deleteMany({});
    mailer.clear();

    const cancelRes = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ notes: 'Client request' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.appointment.status).toBe('CANCELLED');

    const notes = await Notification.find({ type: 'APPOINTMENT_CANCELLED' }).lean();
    expect(notes).toHaveLength(2);
  });

  it('lists and marks notifications read', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    await request(app)
      .post('/api/appointments')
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
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-15T10:00:00.000Z',
        scheduledEnd: '2026-08-15T12:00:00.000Z',
      });
    const appointmentId = createRes.body.appointment._id;

    const bad = await request(app)
      .patch(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'COMPLETED' });
    expect(bad.status).toBe(400);

    await Appointment.findByIdAndUpdate(appointmentId, { status: 'CANCELLED' });
    const cancelAgain = await request(app)
      .post(`/api/appointments/${appointmentId}/cancel`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({});
    expect(cancelAgain.status).toBe(400);

    const uncancel = await request(app)
      .patch(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'SCHEDULED' });
    expect(uncancel.status).toBe(200);
    expect(uncancel.body.appointment.status).toBe('SCHEDULED');
  });

  it('allows staff to edit a completed appointment', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const createRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-18T10:00:00.000Z',
        scheduledEnd: '2026-08-18T12:00:00.000Z',
      });
    const appointmentId = createRes.body.appointment._id;

    await request(app)
      .post(`/api/appointments/${appointmentId}/check-in`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ date: '2026-08-18', actualStart: '2026-08-18T10:00:00.000Z' });
    await request(app)
      .post(`/api/appointments/${appointmentId}/check-out`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ date: '2026-08-18', actualEnd: '2026-08-18T12:00:00.000Z' });

    const updated = await request(app)
      .patch(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ notes: 'Adjusted after completion' });
    expect(updated.status).toBe(200);
    expect(updated.body.appointment.status).toBe('COMPLETED');
    expect(updated.body.appointment.notes).toBe('Adjusted after completion');
  });

  it('allows staff to uncomplete a completed appointment', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const createRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-19T10:00:00.000Z',
        scheduledEnd: '2026-08-19T12:00:00.000Z',
      });
    const appointmentId = createRes.body.appointment._id;

    await request(app)
      .post(`/api/appointments/${appointmentId}/check-in`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ date: '2026-08-19' });
    await request(app)
      .post(`/api/appointments/${appointmentId}/check-out`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ date: '2026-08-19' });

    const uncomplete = await request(app)
      .patch(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'IN_PROGRESS' });
    expect(uncomplete.status).toBe(200);
    expect(uncomplete.body.appointment.status).toBe('IN_PROGRESS');
  });

  it('tracks per-maid check-in/out and no-show', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);
    const maidB = await Maid.create({
      companyId: fx.company._id,
      name: 'Ana',
      active: true,
      ownerId: fx.staff.user._id,
      createdBy: fx.staff.user._id,
      updatedBy: fx.staff.user._id,
    });

    const createRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidIds: [fx.maid._id, maidB._id],
        clientId: fx.client._id,
        localityId: fx.locality._id,
        scheduledStart: '2026-08-21T10:00:00.000Z',
        scheduledEnd: '2026-08-21T18:00:00.000Z',
      });
    expect(createRes.status).toBe(201);
    const appointmentId = createRes.body.appointment._id;
    const logs = createRes.body.appointment.dailyLogs || [];
    expect(logs).toHaveLength(2);
    expect(logs.every((log) => log.maidId)).toBe(true);

    const missingMaid = await request(app)
      .post(`/api/appointments/${appointmentId}/check-in`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ date: '2026-08-21' });
    expect(missingMaid.status).toBe(400);

    const cinA = await request(app)
      .post(`/api/appointments/${appointmentId}/check-in`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        date: '2026-08-21',
        actualStart: '2026-08-21T10:00:00.000Z',
      });
    expect(cinA.status).toBe(200);
    expect(cinA.body.appointment.status).toBe('IN_PROGRESS');

    const noShowB = await request(app)
      .post(`/api/appointments/${appointmentId}/maid-no-show`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ maidId: maidB._id, date: '2026-08-21' });
    expect(noShowB.status).toBe(200);
    const bLog = (noShowB.body.appointment.dailyLogs || []).find(
      (log) => String(log.maidId) === String(maidB._id)
    );
    expect(bLog?.noShow).toBe(true);
    expect(noShowB.body.appointment.status).toBe('IN_PROGRESS');

    const coutA = await request(app)
      .post(`/api/appointments/${appointmentId}/check-out`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        maidId: fx.maid._id,
        date: '2026-08-21',
        actualEnd: '2026-08-21T18:00:00.000Z',
      });
    expect(coutA.status).toBe(200);
    expect(coutA.body.appointment.status).toBe('COMPLETED');
  });

  it('denies maid from creating appointments', async () => {
    const fx = await seedVisitFixture();
    const maidToken = await login(app, fx.maidUser.user.username, fx.maidUser.password);

    const res = await request(app)
      .post('/api/appointments')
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

  it('rejects overlapping appointments for the same maid with a 409 conflict', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    const first = await request(app)
      .post('/api/appointments')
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
      .post('/api/appointments')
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
    expect(overlapping.body.conflicts[0]._id).toBe(first.body.appointment._id);

    const nonOverlapping = await request(app)
      .post('/api/appointments')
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

  it('lists company team groups with maid members for scheduling', async () => {
    const fx = await seedVisitFixture();
    const staffToken = await login(app, fx.staff.user.username, fx.staff.password);

    await Group.create({
      name: `Team ${Date.now()}`,
      description: 'Crew',
      companyId: fx.company._id,
      maidIds: [fx.maid._id],
      members: [],
    });

    // RBAC-only group (no company / maids) must not appear.
    await Group.create({
      name: `RBAC ${Date.now()}`,
      description: 'Permissions only',
      members: [],
    });

    const res = await request(app)
      .get('/api/team-groups')
      .set('Authorization', `Bearer ${staffToken}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.items.length).toBeGreaterThanOrEqual(1);
    expect(res.body.items.every((g) => (g.maidIds || []).length > 0)).toBe(true);
    expect(res.body.items.some((g) => g.name.startsWith('RBAC'))).toBe(false);

    const created = await request(app)
      .post('/api/team-groups')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        name: `Crew ${Date.now()}`,
        maidIds: [fx.maid._id],
      });
    expect(created.status).toBe(201);
    expect(created.body.group.maidCount).toBe(1);

    const updated = await request(app)
      .put(`/api/team-groups/${created.body.group._id}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        name: `${created.body.group.name} Updated`,
        maidIds: [fx.maid._id],
      });
    expect(updated.status).toBe(200);
    expect(updated.body.group.name).toContain('Updated');

    const deleted = await request(app)
      .delete(`/api/team-groups/${created.body.group._id}`)
      .set('Authorization', `Bearer ${staffToken}`);
    expect(deleted.status).toBe(200);

    const afterDelete = await request(app)
      .get('/api/team-groups')
      .set('Authorization', `Bearer ${staffToken}`);
    expect(afterDelete.body.items.some((g) => g._id === created.body.group._id)).toBe(false);
  });
});
