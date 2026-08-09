/**
 * @jest-environment node
 *
 * High-risk authorization allow/deny coverage for:
 * - permissions ACL read/write
 * - identity admin routes (users / groups / admin password reset)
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

async function login(app, username, password) {
  const res = await request(app).post('/api/auth/login').send({ username, password });
  expect(res.status).toBe(200);
  expect(res.body.token).toBeDefined();
  return res.body.token;
}

async function createCompany(app, token, name = 'ACL Co') {
  const res = await request(app)
    .post('/api/companies')
    .set('Authorization', `Bearer ${token}`)
    .send({ name });
  expect(res.status).toBe(201);
  return res.body.company;
}

describe('High-risk authz paths', () => {
  let app;
  let adminToken;
  let adminUser;
  let viewer;
  let viewerToken;

  beforeAll(async () => {
    await connectTestDatabase();
    app = createTestApp();
  }, 120000);

  afterAll(async () => {
    await disconnectTestDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();

    const seeded = await seedAdminUser({
      username: 'admin',
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });
    adminUser = seeded.adminUser;
    adminToken = await login(app, 'admin', 'AdminPassword123!');

    viewer = await seedUnprivilegedUser({
      username: 'viewer',
      email: 'viewer@example.com',
      password: 'Password123!',
    });
    viewerToken = await login(app, 'viewer', 'Password123!');
  });

  describe('Permissions ACL', () => {
    it('allows admin to read and apply ACL and denies unprivileged users', async () => {
      const company = await createCompany(app, adminToken, 'ACL Co');
      const adminAuth = { Authorization: `Bearer ${adminToken}` };
      const viewerAuth = { Authorization: `Bearer ${viewerToken}` };

      const getDenied = await request(app)
        .get('/api/permissions/acl')
        .query({ resourceType: 'COMPANY', resourceIds: company._id })
        .set(viewerAuth);
      expect(getDenied.status).toBe(403);

      const postDenied = await request(app)
        .post('/api/permissions/acl')
        .set(viewerAuth)
        .send({
          resourceType: 'COMPANY',
          allObjects: false,
          objects: [{ id: company._id, label: company.name }],
          entries: [
            {
              principalType: 'USER',
              principalId: String(viewer.user._id),
              scopes: ['VIEW'],
            },
          ],
        });
      expect(postDenied.status).toBe(403);

      const catalogDenied = await request(app)
        .get('/api/permissions/catalog')
        .set(viewerAuth);
      expect(catalogDenied.status).toBe(403);

      const listDenied = await request(app).get('/api/permissions').set(viewerAuth);
      expect(listDenied.status).toBe(403);

      const apply = await request(app)
        .post('/api/permissions/acl')
        .set(adminAuth)
        .send({
          resourceType: 'COMPANY',
          allObjects: false,
          objects: [{ id: company._id, label: company.name }],
          entries: [
            {
              principalType: 'USER',
              principalId: String(viewer.user._id),
              scopes: ['VIEW'],
            },
          ],
        });
      expect(apply.status).toBe(200);
      expect(apply.body.acl.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            principalType: 'USER',
            principalId: String(viewer.user._id),
            scopes: expect.arrayContaining(['VIEW']),
          }),
        ])
      );

      const getAllowed = await request(app)
        .get('/api/permissions/acl')
        .query({ resourceType: 'COMPANY', resourceIds: company._id })
        .set(adminAuth);
      expect(getAllowed.status).toBe(200);
      expect(getAllowed.body.entries.length).toBeGreaterThan(0);

      const catalog = await request(app).get('/api/permissions/catalog').set(adminAuth);
      expect(catalog.status).toBe(200);
      expect(catalog.body.resourceTypes).toEqual(expect.arrayContaining(['COMPANY']));
    });
  });

  describe('Identity admin routes', () => {
    it('denies unprivileged users and allows admin for users/groups', async () => {
      const viewerAuth = { Authorization: `Bearer ${viewerToken}` };
      const adminAuth = { Authorization: `Bearer ${adminToken}` };

      const denied = await Promise.all([
        request(app).get('/api/users').set(viewerAuth),
        request(app).get(`/api/users/${adminUser._id}`).set(viewerAuth),
        request(app)
          .post('/api/users')
          .set(viewerAuth)
          .send({
            username: 'blocked',
            email: 'blocked@example.com',
            password: 'Password123!',
          }),
        request(app)
          .put(`/api/users/${viewer.user._id}`)
          .set(viewerAuth)
          .send({ email: 'hacked@example.com' }),
        request(app).delete(`/api/users/${viewer.user._id}`).set(viewerAuth),
        request(app).get('/api/groups').set(viewerAuth),
        request(app)
          .post('/api/groups')
          .set(viewerAuth)
          .send({ name: 'rogue' }),
      ]);

      for (const res of denied) {
        expect(res.status).toBe(403);
      }

      const listUsers = await request(app).get('/api/users').set(adminAuth);
      expect(listUsers.status).toBe(200);
      expect(listUsers.body.items.some((u) => u.username === 'viewer')).toBe(true);

      const createGroup = await request(app)
        .post('/api/groups')
        .set(adminAuth)
        .send({ name: 'ops', description: 'Ops team' });
      expect(createGroup.status).toBe(201);

      const addMember = await request(app)
        .post(`/api/groups/${createGroup.body._id}/members`)
        .set(adminAuth)
        .send({ targetUserId: viewer.user._id });
      expect(addMember.status).toBe(200);

      const memberDenied = await request(app)
        .post(`/api/groups/${createGroup.body._id}/members`)
        .set(viewerAuth)
        .send({ targetUserId: adminUser._id });
      expect(memberDenied.status).toBe(403);
    });

    it('allows admin password reset and denies unprivileged callers', async () => {
      const denied = await request(app)
        .post(`/api/users/${viewer.user._id}/password`)
        .set('Authorization', `Bearer ${viewerToken}`)
        .send({ newPassword: 'HackedPass123!' });
      expect(denied.status).toBe(403);

      const allowed = await request(app)
        .post(`/api/users/${viewer.user._id}/password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newPassword: 'ViewerNewPass123!' });
      expect(allowed.status).toBe(200);

      const oldLogin = await request(app).post('/api/auth/login').send({
        username: 'viewer',
        password: 'Password123!',
      });
      expect(oldLogin.status).toBe(401);

      const newLogin = await request(app).post('/api/auth/login').send({
        username: 'viewer',
        password: 'ViewerNewPass123!',
      });
      expect(newLogin.status).toBe(200);
    });
  });
});
