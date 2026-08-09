/**
 * Seed a demo company with OWNER staff, maid, client, locality, and rate.
 * Usage: node api/seed-demo-company.js
 * Requires MONGODB_URI/MONGO_URI. Creates users if missing.
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');
const { resolveMongoUri } = require('./config/mongoUri');
const User = require('./models/User');
const Company = require('./models/Company');
const Membership = require('./models/Membership');
const MaidProfile = require('./models/MaidProfile');
const ClientProfile = require('./models/ClientProfile');
const Locality = require('./models/Locality');
const RatePeriod = require('./models/RatePeriod');

dotenv.config();

const DEMO = {
  companyName: process.env.DEMO_COMPANY_NAME || 'Demo Cleaning Co',
  owner: {
    username: process.env.DEMO_OWNER_USERNAME || 'owner',
    email: process.env.DEMO_OWNER_EMAIL || 'owner@demo.local',
    password: process.env.DEMO_OWNER_PASSWORD || 'OwnerPassword123!',
  },
  staff: {
    username: process.env.DEMO_STAFF_USERNAME || 'staff',
    email: process.env.DEMO_STAFF_EMAIL || 'staff@demo.local',
    password: process.env.DEMO_STAFF_PASSWORD || 'StaffPassword123!',
  },
  maid: {
    username: process.env.DEMO_MAID_USERNAME || 'maid1',
    email: process.env.DEMO_MAID_EMAIL || 'maid1@demo.local',
    password: process.env.DEMO_MAID_PASSWORD || 'MaidPassword123!',
    displayName: 'Maria Santos',
  },
  client: {
    username: process.env.DEMO_CLIENT_USERNAME || 'client1',
    email: process.env.DEMO_CLIENT_EMAIL || 'client1@demo.local',
    password: process.env.DEMO_CLIENT_PASSWORD || 'ClientPassword123!',
    displayName: 'Acme Residence',
  },
};

async function ensureUser({ username, email, password, displayName }) {
  let user = await User.findOne({ $or: [{ username }, { email }] });
  if (user) {
    if (displayName && !user.displayName) {
      user.displayName = displayName;
      await user.save();
    }
    return user;
  }
  const hashed = await bcrypt.hash(password, 10);
  user = await User.create({
    username,
    email,
    password: hashed,
    displayName: displayName || '',
    isVerified: true,
  });
  return user;
}

async function seedDemoCompany() {
  const mongoUri = resolveMongoUri();
  if (!process.env.MONGODB_URI && !process.env.MONGO_URI) {
    console.error('Seed failed: MONGODB_URI (or MONGO_URI) is required.');
    process.exit(1);
  }

  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB');

  let company = await Company.findOne({ name: DEMO.companyName });
  if (!company) {
    company = await Company.create({
      name: DEMO.companyName,
      status: 'ACTIVE',
      timezone: 'America/New_York',
    });
    console.log(`Created company: ${company.name}`);
  } else {
    console.log(`Using existing company: ${company.name}`);
  }

  const owner = await ensureUser({ ...DEMO.owner, displayName: 'Demo Owner' });
  const staff = await ensureUser({ ...DEMO.staff, displayName: 'Demo Staff' });
  const maidUser = await ensureUser(DEMO.maid);
  const clientUser = await ensureUser(DEMO.client);

  async function ensureMembership(user, role) {
    let membership = await Membership.findOne({ userId: user._id });
    if (membership) {
      if (String(membership.companyId) !== String(company._id)) {
        console.warn(
          `Skip membership for ${user.username}: already in another company (${membership.companyId}).`
        );
        return membership;
      }
      if (membership.role !== role) {
        membership.role = role;
        await membership.save();
      }
      return membership;
    }
    return Membership.create({ userId: user._id, companyId: company._id, role });
  }

  await ensureMembership(owner, 'OWNER');
  await ensureMembership(staff, 'STAFF');
  await ensureMembership(maidUser, 'MAID');
  await ensureMembership(clientUser, 'CLIENT');

  let maid = await MaidProfile.findOne({ companyId: company._id, userId: maidUser._id });
  if (!maid) {
    maid = await MaidProfile.create({
      companyId: company._id,
      userId: maidUser._id,
      displayName: DEMO.maid.displayName,
      active: true,
    });
  }

  let client = await ClientProfile.findOne({ companyId: company._id, userId: clientUser._id });
  if (!client) {
    client = await ClientProfile.create({
      companyId: company._id,
      userId: clientUser._id,
      displayName: DEMO.client.displayName,
      active: true,
    });
  }

  let locality = await Locality.findOne({ companyId: company._id, clientId: client._id });
  if (!locality) {
    locality = await Locality.create({
      companyId: company._id,
      clientId: client._id,
      label: 'Main residence',
      address: '123 Oak Street, Demo City',
      notes: 'Gate code 1234',
    });
  }

  const rateCount = await RatePeriod.countDocuments({ maidId: maid._id, companyId: company._id });
  if (rateCount === 0) {
    await RatePeriod.create({
      maidId: maid._id,
      companyId: company._id,
      hourlyRate: 28.5,
      currency: 'USD',
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      effectiveTo: null,
    });
  }

  const Visit = require('./models/Visit');
  const visitCount = await Visit.countDocuments({ companyId: company._id });
  if (visitCount === 0) {
    const start = new Date();
    start.setDate(start.getDate() + ((1 + 7 - start.getDay()) % 7 || 7));
    start.setHours(10, 0, 0, 0);
    const end = new Date(start);
    end.setHours(12, 0, 0, 0);
    await Visit.create({
      companyId: company._id,
      maidId: maid._id,
      clientId: client._id,
      localityId: locality._id,
      scheduledStart: start,
      scheduledEnd: end,
      status: 'SCHEDULED',
      notes: 'Demo weekly clean',
    });
    console.log('Created demo visit for next Monday 10:00–12:00');
  }

  console.log('Demo company seed complete.');
  console.log(`Company id: ${company._id}`);
  console.log(`OWNER login: ${DEMO.owner.username} / ${DEMO.owner.password}`);
  console.log(`STAFF login: ${DEMO.staff.username} / ${DEMO.staff.password}`);
  console.log(`MAID login:  ${DEMO.maid.username} / ${DEMO.maid.password}`);
  console.log(`CLIENT login: ${DEMO.client.username} / ${DEMO.client.password}`);

  await mongoose.connection.close();
}

seedDemoCompany().catch((error) => {
  console.error('Seed failed:', error.message);
  process.exit(1);
});
