const mongoose = require('mongoose');
const { APPOINTMENT_STATUSES } = require('../constants/appointmentStatuses');
const Schema = mongoose.Schema;

const dailyLogSchema = new Schema(
  {
    date: { type: String, required: true, trim: true }, // YYYY-MM-DD
    /** When set, times apply to this maid; omit only for legacy appointment-level logs. */
    maidId: { type: Schema.Types.ObjectId, ref: 'Maid', default: null },
    actualStart: { type: Date, default: null },
    actualEnd: { type: Date, default: null },
    noShow: { type: Boolean, default: false },
  },
  { _id: false }
);

const appointmentSchema = new Schema(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    maidIds: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: 'Maid',
        },
      ],
      validate: {
        validator(v) {
          return Array.isArray(v) && v.length > 0;
        },
        message: 'At least one maid is required.',
      },
    },
    teamGroupId: {
      type: Schema.Types.ObjectId,
      ref: 'Group',
      default: null,
    },
    clientId: {
      type: Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    localityId: {
      type: Schema.Types.ObjectId,
      ref: 'Locality',
      required: true,
      index: true,
    },
    scheduledStart: { type: Date, required: true },
    scheduledEnd: { type: Date, required: true },
    /** Optional override of company work-day hours (HH:mm). */
    workDayStart: { type: String, default: null, trim: true, maxlength: 5 },
    workDayEnd: { type: String, default: null, trim: true, maxlength: 5 },
    /** Per covered calendar day check-in/out. */
    dailyLogs: { type: [dailyLogSchema], default: [] },
    /** Derived: earliest daily check-in / latest daily check-out. */
    actualStart: { type: Date, default: null },
    actualEnd: { type: Date, default: null },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      default: 'SCHEDULED',
      index: true,
    },
    notes: { type: String, default: '', trim: true, maxlength: 4000 },
  },
  { timestamps: true, collection: 'appointments' }
);

appointmentSchema.index({ companyId: 1, scheduledStart: 1 });
appointmentSchema.index({ companyId: 1, maidIds: 1, scheduledStart: 1 });
appointmentSchema.index({ companyId: 1, clientId: 1, scheduledStart: 1 });
appointmentSchema.index({ companyId: 1, status: 1, scheduledStart: 1 });

module.exports = mongoose.model('Appointment', appointmentSchema);
