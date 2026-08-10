/**
 * One-time migration: visits → appointments collection + notification type/payload rename.
 * Safe to re-run (no-op when already migrated).
 *
 * Usage: node api/migrate-visits-to-appointments.js
 */
require('dotenv').config();
const mongoose = require('mongoose');

const TYPE_MAP = {
  VISIT_CREATED: 'APPOINTMENT_CREATED',
  VISIT_UPDATED: 'APPOINTMENT_UPDATED',
  VISIT_STARTED: 'APPOINTMENT_STARTED',
  VISIT_COMPLETED: 'APPOINTMENT_COMPLETED',
  VISIT_CANCELLED: 'APPOINTMENT_CANCELLED',
  VISIT_NO_SHOW: 'APPOINTMENT_NO_SHOW',
  VISIT_CONFIRMED: 'APPOINTMENT_CONFIRMED',
};

async function migrate() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGO_URI is required.');
    process.exit(1);
  }

  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const collections = await db.listCollections().toArray();
  const names = new Set(collections.map((c) => c.name));

  if (names.has('visits') && !names.has('appointments')) {
    await db.renameCollection('visits', 'appointments');
    console.log('Renamed collection visits → appointments.');
  } else if (names.has('visits') && names.has('appointments')) {
    const visitCount = await db.collection('visits').countDocuments();
    if (visitCount > 0) {
      const docs = await db.collection('visits').find({}).toArray();
      if (docs.length) {
        await db.collection('appointments').insertMany(docs, { ordered: false }).catch(() => {});
        await db.collection('visits').drop();
        console.log(`Merged ${docs.length} visit docs into appointments and dropped visits.`);
      }
    } else {
      await db.collection('visits').drop().catch(() => {});
      console.log('Dropped empty visits collection (appointments already exists).');
    }
  } else {
    console.log('No visits collection to rename (already migrated or empty DB).');
  }

  const notifications = db.collection('notifications');
  let typeUpdates = 0;
  for (const [from, to] of Object.entries(TYPE_MAP)) {
    const result = await notifications.updateMany({ type: from }, { $set: { type: to } });
    typeUpdates += result.modifiedCount || 0;
  }
  console.log(`Updated ${typeUpdates} notification type(s).`);

  const withVisitId = await notifications
    .find({ 'payload.visitId': { $exists: true } })
    .toArray();
  let payloadUpdates = 0;
  for (const doc of withVisitId) {
    const payload = { ...(doc.payload || {}) };
    if (payload.visitId != null && payload.appointmentId == null) {
      payload.appointmentId = payload.visitId;
    }
    delete payload.visitId;
    await notifications.updateOne({ _id: doc._id }, { $set: { payload } });
    payloadUpdates += 1;
  }
  console.log(`Updated ${payloadUpdates} notification payload(s).`);

  await mongoose.disconnect();
  console.log('Migration complete.');
}

migrate().catch((err) => {
  console.error(err);
  process.exit(1);
});
