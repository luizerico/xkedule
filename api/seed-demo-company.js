/**
 * Seed 3 demo companies with staff, maids, a client, a locality, a team group,
 * and a week of sample appointments. Idempotent by company name / username.
 *
 * Usage: node api/seed-demo-company.js
 * Requires MONGODB_URI/MONGO_URI. Skips entirely when SEED_DEMO=0.
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');
const { resolveMongoUri } = require('./config/mongoUri');
const User = require('./models/User');
const Group = require('./models/Group');
const Permission = require('./models/Permission');
const Company = require('./models/assets/Company');
const Staff = require('./models/assets/Staff');
const Maid = require('./models/assets/Maid');
const Client = require('./models/assets/Client');
const Locality = require('./models/assets/Locality');
const Appointment = require('./models/Appointment');

dotenv.config();

const STAFF_ACTIONS = ['VIEW', 'MANAGE', 'SCHEDULE', 'ASSOCIATE', 'REPORT', 'CHECK_IN'];

const COMPANIES = [
  {
    name: 'Sparkle Clean Co',
    timezone: 'America/New_York',
    staff: { username: 'sparkle.staff', email: 'staff@sparkleclean.demo', displayName: 'Jamie Rivera' },
    maids: [
      { username: 'sparkle.maid1', email: 'maid1@sparkleclean.demo', displayName: 'Maria Santos' },
      { username: 'sparkle.maid2', email: 'maid2@sparkleclean.demo', displayName: 'Ana Costa' },
      { username: 'sparkle.maid3', email: 'maid3@sparkleclean.demo', displayName: 'Lucia Ferreira' },
    ],
    client: { username: 'sparkle.client1', email: 'client1@sparkleclean.demo', displayName: 'Acme Residence' },
    locality: { name: 'Main residence', address: '123 Oak Street, Springfield' },
  },
  {
    name: 'Bright Homes Cleaning',
    timezone: 'America/Chicago',
    staff: { username: 'bright.staff', email: 'staff@brighthomes.demo', displayName: 'Taylor Brooks' },
    maids: [
      { username: 'bright.maid1', email: 'maid1@brighthomes.demo', displayName: 'Carla Nunes' },
      { username: 'bright.maid2', email: 'maid2@brighthomes.demo', displayName: 'Sofia Alves' },
      { username: 'bright.maid3', email: 'maid3@brighthomes.demo', displayName: 'Beatriz Rocha' },
    ],
    client: { username: 'bright.client1', email: 'client1@brighthomes.demo', displayName: 'Willow Park Condos' },
    locality: { name: 'Unit 4B', address: '77 Willow Park Dr, Lakeview' },
  },
  {
    name: 'TidyUp Services',
    timezone: 'America/Los_Angeles',
    staff: { username: 'tidyup.staff', email: 'staff@tidyup.demo', displayName: 'Morgan Lee' },
    maids: [
      { username: 'tidyup.maid1', email: 'maid1@tidyup.demo', displayName: 'Renata Souza' },
      { username: 'tidyup.maid2', email: 'maid2@tidyup.demo', displayName: 'Patricia Lima' },
      { username: 'tidyup.maid3', email: 'maid3@tidyup.demo', displayName: 'Juliana Pires' },
    ],
    client: { username: 'tidyup.client1', email: 'client1@tidyup.demo', displayName: 'Harbor View Offices' },
    locality: { name: 'Suite 200', address: '900 Harbor View Blvd, Bayport' },
  },
];

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'DemoPassword123!';

async function ensureUser({ username, email, displayName }) {
  let user = await User.findOne({ $or: [{ username }, { email }] });
  if (user) {
    if (displayName && !user.displayName) {
      user.displayName = displayName;
      await user.save();
    }
    return user;
  }
  const hashed = await bcrypt.hash(DEMO_PASSWORD, 10);
  return User.create({
    username,
    email,
    password: hashed,
    displayName: displayName || '',
    isVerified: true,
  });
}

function auditFields(userId) {
  return { ownerId: userId, createdBy: userId, updatedBy: userId };
}

async function ensureCompany(spec) {
  let company = await Company.findOne({ name: spec.name });
  if (company) return company;

  // Audit fields reference the staff user created below; create staff user first.
  const staffUser = await ensureUser(spec.staff);
  company = await Company.create({
    name: spec.name,
    status: 'ACTIVE',
    timezone: spec.timezone,
    ...auditFields(staffUser._id),
  });
  return company;
}

async function ensureStaff(company, spec, ownerUserId) {
  const staffUser = await ensureUser(spec.staff);
  let staff = await Staff.findOne({ companyId: company._id, userId: staffUser._id });
  if (!staff) {
    staff = await Staff.create({
      companyId: company._id,
      userId: staffUser._id,
      name: spec.staff.displayName || staffUser.username,
      active: true,
      ...auditFields(ownerUserId),
    });
  }
  await grantStaffPermissions(staffUser._id, company._id);
  return { staffUser, staff };
}

async function grantStaffPermissions(userId, companyId) {
  for (const permission of STAFF_ACTIONS) {
    await Permission.updateOne(
      {
        principalType: 'USER',
        principalId: userId,
        resourceType: 'COMPANY',
        resourceId: companyId,
        permission,
      },
      {
        $set: {
          principalType: 'USER',
          principalId: userId,
          resourceType: 'COMPANY',
          resourceId: companyId,
          target: String(companyId),
          permission,
        },
      },
      { upsert: true }
    );
  }
}

async function ensureMaids(company, spec, ownerUserId) {
  const maids = [];
  for (const maidSpec of spec.maids) {
    const maidUser = await ensureUser(maidSpec);
    let maid = await Maid.findOne({ companyId: company._id, userId: maidUser._id });
    if (!maid) {
      maid = await Maid.create({
        companyId: company._id,
        userId: maidUser._id,
        name: maidSpec.displayName || maidUser.username,
        active: true,
        ...auditFields(ownerUserId),
      });
    }
    maids.push(maid);
  }
  return maids;
}

async function ensureClient(company, spec, ownerUserId) {
  const clientUser = await ensureUser(spec.client);
  let client = await Client.findOne({ companyId: company._id, userId: clientUser._id });
  if (!client) {
    client = await Client.create({
      companyId: company._id,
      userId: clientUser._id,
      name: spec.client.displayName || clientUser.username,
      active: true,
      ...auditFields(ownerUserId),
    });
  }
  return client;
}

async function ensureLocality(company, client, spec, ownerUserId) {
  let locality = await Locality.findOne({ companyId: company._id, clientId: client._id });
  if (!locality) {
    locality = await Locality.create({
      companyId: company._id,
      clientId: client._id,
      name: spec.locality.name,
      address: spec.locality.address,
      notes: '',
      ...auditFields(ownerUserId),
    });
  }
  return locality;
}

async function ensureTeamGroup(company, maids) {
  const groupName = `${company.name} — Team`;
  let group = await Group.findOne({ name: groupName });
  const maidIds = maids.map((m) => m._id);
  if (!group) {
    group = await Group.create({
      name: groupName,
      description: `Maid team for ${company.name}`,
      companyId: company._id,
      maidIds,
      members: [],
    });
  } else {
    group.companyId = company._id;
    group.maidIds = maidIds;
    await group.save();
  }
  return group;
}

function atHour(date, hour, minute = 0) {
  const d = new Date(date);
  d.setHours(hour, minute, 0, 0);
  return d;
}

async function ensureAppointments(company, maids, client, locality, group) {
  const existing = await Appointment.countDocuments({ companyId: company._id });
  if (existing > 0) return 0;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const appointmentsToCreate = [];
  for (let dayOffset = 1; dayOffset <= 7; dayOffset += 1) {
    const day = new Date(today);
    day.setDate(day.getDate() + dayOffset);

    if (dayOffset % 2 === 1) {
      // Single-maid appointment, rotating through the team.
      const maid = maids[dayOffset % maids.length];
      appointmentsToCreate.push({
        companyId: company._id,
        maidIds: [maid._id],
        teamGroupId: null,
        clientId: client._id,
        localityId: locality._id,
        scheduledStart: atHour(day, 9),
        scheduledEnd: atHour(day, 11),
        status: 'SCHEDULED',
        notes: 'Routine clean',
      });
    } else {
      // Team appointment covering the whole crew.
      appointmentsToCreate.push({
        companyId: company._id,
        maidIds: maids.map((m) => m._id),
        teamGroupId: group._id,
        clientId: client._id,
        localityId: locality._id,
        scheduledStart: atHour(day, 13),
        scheduledEnd: atHour(day, 16),
        status: 'SCHEDULED',
        notes: 'Deep clean — full team',
      });
    }
  }

  await Appointment.insertMany(appointmentsToCreate);
  return appointmentsToCreate.length;
}

async function seedCompany(spec) {
  const company = await ensureCompany(spec);
  const { staffUser, staff } = await ensureStaff(company, spec, company.ownerId);
  const maids = await ensureMaids(company, spec, staffUser._id);
  const client = await ensureClient(company, spec, staffUser._id);
  const locality = await ensureLocality(company, client, spec, staffUser._id);
  const group = await ensureTeamGroup(company, maids);
  const appointmentsCreated = await ensureAppointments(company, maids, client, locality, group);

  console.log(`\nCompany: ${company.name} (${company._id})`);
  console.log(`  Staff login:  ${spec.staff.username} / ${DEMO_PASSWORD}`);
  for (const maidSpec of spec.maids) {
    console.log(`  Maid login:   ${maidSpec.username} / ${DEMO_PASSWORD}`);
  }
  console.log(`  Client login: ${spec.client.username} / ${DEMO_PASSWORD}`);
  console.log(`  Team group:   ${group.name} (${maids.length} maids)`);
  console.log(`  Appointments:       ${appointmentsCreated} created (or already present)`);

  return { company, staff, maids, client, locality, group };
}

async function seedDemoCompanies() {
  if (process.env.SEED_DEMO === '0') {
    console.log('SEED_DEMO=0 — skipping demo company seed.');
    return;
  }

  const mongoUri = resolveMongoUri();
  const shouldManageConnection = mongoose.connection.readyState === 0;

  if (shouldManageConnection) {
    if (!process.env.MONGODB_URI && !process.env.MONGO_URI) {
      console.error('Seed failed: MONGODB_URI (or MONGO_URI) is required.');
      throw new Error('MONGODB_URI is required.');
    }
    await mongoose.connect(mongoUri);
    console.log('Connected to MongoDB');
  }

  for (const spec of COMPANIES) {
    await seedCompany(spec);
  }

  console.log('\nDemo companies seed complete.');

  if (shouldManageConnection) {
    await mongoose.connection.close();
  }
}

if (require.main === module) {
  seedDemoCompanies().catch((error) => {
    console.error('Seed failed:', error.message);
    process.exit(1);
  });
}

module.exports = { seedDemoCompanies };
