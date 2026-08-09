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
const { ACTIONS, RESOURCE_TYPES } = require('../api/constants/rbac');
const Permission = require('../api/models/Permission');
const Group = require('../api/models/Group');
const {
  principalQueryForUser,
  migratePermissionPrincipals,
  userHasPermission,
} = require('../api/services/rbacService');

describe('RBAC admin full access', () => {
  let app;
  let adminToken;
  let adminUser;
  let viewerToken;
  let viewerUser;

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

    const adminLogin = await request(app).post('/api/auth/login').send({
      username: 'admin',
      password: 'AdminPassword123!',
    });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.token;

    const viewer = await seedUnprivilegedUser();
    viewerUser = viewer.user;
    const viewerLogin = await request(app).post('/api/auth/login').send({
      username: viewer.user.username,
      password: viewer.password,
    });
    expect(viewerLogin.status).toBe(200);
    viewerToken = viewerLogin.body.token;
  });

  it('seeds full admin permissions for asset subclasses only', async () => {
    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe('admin');
    expect(me.body.permissions.length).toBe(RESOURCE_TYPES.length * ACTIONS.length);

    for (const resourceType of RESOURCE_TYPES) {
      for (const permission of ACTIONS) {
        expect(me.body.permissions).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              resourceType,
              permission,
              target: '*',
            }),
          ])
        );
      }
    }
  });

  it('lists all permissions for management views', async () => {
      const res = await request(app)
        .get('/api/permissions')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThan(0);
      expect(res.body[0]).toEqual(
        expect.objectContaining({
          groupName: expect.any(String),
          resourceType: expect.any(String),
          target: expect.any(String),
          permission: expect.any(String),
        })
      );
    });

    it('allows admin full access across users, groups, and assets', async () => {
    const auth = { Authorization: `Bearer ${adminToken}` };

    const createUser = await request(app)
      .post('/api/users')
      .set(auth)
      .send({
        username: 'managed-user',
        email: 'managed@example.com',
        password: 'Password123!',
      });
    expect(createUser.status).toBe(201);

    const listUsers = await request(app).get('/api/users').set(auth);
    expect(listUsers.status).toBe(200);
    expect(listUsers.body.items.some((user) => user.username === 'managed-user')).toBe(true);

    const createGroup = await request(app)
      .post('/api/groups')
      .set(auth)
      .send({ name: 'ops', description: 'Operations' });
    expect(createGroup.status).toBe(201);
    const groupId = createGroup.body._id;

    const addMember = await request(app)
      .post(`/api/groups/${groupId}/members`)
      .set(auth)
      .send({ targetUserId: createUser.body._id });
    expect(addMember.status).toBe(200);

    const setPermissions = await request(app)
      .post(`/api/groups/${groupId}/permissions`)
      .set(auth)
      .send({
        scopes: ['VIEW', 'MANAGE'],
        resourceType: 'COMPANY',
        allObjects: true,
      });
    expect(setPermissions.status).toBe(200);

    const createAsset = await request(app)
      .post('/api/companies')
      .set(auth)
      .send({ name: 'Policy Co' });
    expect(createAsset.status).toBe(201);
    expect(createAsset.body.company.name).toBe('Policy Co');
    const assetId = createAsset.body.company._id;

    const listAssets = await request(app).get('/api/assets').set(auth);
    expect(listAssets.status).toBe(200);
    expect(listAssets.body.some((row) => String(row._id) === String(assetId))).toBe(true);

    const updateAsset = await request(app)
      .put(`/api/assets/${assetId}`)
      .set(auth)
      .send({ description: 'Updated by admin' });
    expect(updateAsset.status).toBe(200);

    const deleteAsset = await request(app)
      .delete(`/api/assets/${assetId}`)
      .set(auth);
    expect(deleteAsset.status).toBe(200);

    const deleteGroup = await request(app).delete(`/api/groups/${groupId}`).set(auth);
    expect(deleteGroup.status).toBe(200);

    const deleteUser = await request(app)
      .delete(`/api/users/${createUser.body._id}`)
      .set(auth);
    expect(deleteUser.status).toBe(200);
  });

  it('denies unprivileged users access to protected admin resources', async () => {
    const auth = { Authorization: `Bearer ${viewerToken}` };

    const users = await request(app).get('/api/users').set(auth);
    expect(users.status).toBe(403);
    expect(users.body).toMatchObject({
      message: 'Forbidden: Insufficient permissions for USER:READ.',
      code: 'FORBIDDEN',
      details: {
        username: viewerUser.username,
        hint: expect.any(String),
      },
    });
    expect(users.body.error).toBeUndefined();
    expect(users.body.username).toBeUndefined();
    expect(users.body.hint).toBeUndefined();

    const groups = await request(app).get('/api/groups').set(auth);
    expect(groups.status).toBe(403);
    expect(groups.body.code).toBe('FORBIDDEN');

    const logs = await request(app).get('/api/logs').set(auth);
    expect(logs.status).toBe(403);
    expect(logs.body.code).toBe('FORBIDDEN');

    const assets = await request(app).get('/api/assets').set(auth);
    expect(assets.status).toBe(403);
    expect(assets.body.code).toBe('FORBIDDEN');

    const createAsset = await request(app)
      .post('/api/assets')
      .set(auth)
      .send({ name: 'Blocked', kind: 'COMPANY' });
    expect(createAsset.status).toBe(403);
    expect(createAsset.body).toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringContaining('Forbidden'),
    });
    expect(createAsset.body.error).toBeUndefined();
  });

  it('limits a group to COMPANY:VIEW without MANAGE access', async () => {
    const Company = require('../api/models/assets/Company');
    const { replaceGroupPermissions } = require('../api/services/rbacService');

    const scopedGroup = await Group.create({
      name: 'company-viewers',
      description: 'Can view companies only',
      members: [viewerUser._id],
    });

    const targetCompany = await Company.create({
      name: 'Scoped Co',
      status: 'ACTIVE',
      timezone: 'UTC',
      ownerId: adminUser._id,
      createdBy: adminUser._id,
      updatedBy: adminUser._id,
    });

    await replaceGroupPermissions(scopedGroup._id, [
      {
        groupId: scopedGroup._id,
        resourceType: 'COMPANY',
        target: '*',
        resourceId: null,
        permission: 'VIEW',
      },
    ]);

    const login = await request(app).post('/api/auth/login').send({
      username: 'viewer',
      password: 'Password123!',
    });
    const auth = { Authorization: `Bearer ${login.body.token}` };

    const assets = await request(app).get('/api/assets').set(auth);
    expect(assets.status).toBe(200);
    expect(assets.body.some((row) => String(row._id) === String(targetCompany._id))).toBe(true);
    // May see the companies they can view, but not other asset kinds they were never granted.
    expect(assets.body.every((row) => row.kind === 'COMPANY')).toBe(true);

    const updateDenied = await request(app)
      .put(`/api/assets/${targetCompany._id}`)
      .set(auth)
      .send({ description: 'Nope' });
    expect(updateDenied.status).toBe(403);
  });

  it('keeps full permissions after re-running admin bootstrap', async () => {
    await seedAdminUser({
      username: 'admin',
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(me.status).toBe(200);
    expect(me.body.permissions.length).toBe(RESOURCE_TYPES.length * ACTIONS.length);

    const listUsers = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listUsers.status).toBe(200);
  });
  it('builds hot-path queries without legacy groupId $or clauses', () => {
    const userOnly = principalQueryForUser('user-1', []);
    expect(userOnly).toEqual({ principalType: 'USER', principalId: 'user-1' });
    expect(JSON.stringify(userOnly)).not.toMatch(/"groupId"/);

    const withGroups = principalQueryForUser('user-1', ['g1', 'g2']);
    expect(withGroups).toEqual({
      $or: [
        { principalType: 'USER', principalId: 'user-1' },
        { principalType: 'GROUP', principalId: { $in: ['g1', 'g2'] } },
      ],
    });
    expect(JSON.stringify(withGroups)).not.toMatch(/"groupId"/);
  });

  it('backfills legacy groupId-only rows so authz works without legacy filters', async () => {
    const group = await Group.create({ name: 'legacy-survey-readers', description: 'legacy' });
    await Group.updateOne({ _id: group._id }, { $addToSet: { members: viewerUser._id } });

    await Permission.collection.insertOne({
      groupId: group._id,
      resourceType: 'COMPANY',
      target: '*',
      resourceId: null,
      permission: 'VIEW',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const before = await userHasPermission(viewerUser, 'COMPANY:VIEW');
    expect(before).toBe(false);

    const result = await migratePermissionPrincipals();
    expect(result.updated).toBeGreaterThanOrEqual(1);

    const normalized = await Permission.findOne({
      principalType: 'GROUP',
      principalId: group._id,
      resourceType: 'COMPANY',
      permission: 'VIEW',
    });
    expect(normalized).toBeTruthy();

    const after = await userHasPermission(viewerUser, 'COMPANY:VIEW');
    expect(after).toBe(true);
  });

  it('deletes irreparable legacy rows with no groupId to promote', async () => {
    const insert = await Permission.collection.insertOne({
      resourceType: 'COMPANY',
      target: '*',
      resourceId: null,
      permission: 'VIEW',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await migratePermissionPrincipals();
    expect(result.deleted).toBeGreaterThanOrEqual(1);

    const gone = await Permission.collection.findOne({ _id: insert.insertedId });
    expect(gone).toBeNull();
  });

});
