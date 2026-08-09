const mongoose = require('mongoose');
const { VISIT_STATUSES } = require('../constants/visitStatuses');
const Schema = mongoose.Schema;

const visitSchema = new Schema(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    maidId: {
      type: Schema.Types.ObjectId,
      ref: 'MaidProfile',
      required: true,
      index: true,
    },
    clientId: {
      type: Schema.Types.ObjectId,
      ref: 'ClientProfile',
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
    actualStart: { type: Date, default: null },
    actualEnd: { type: Date, default: null },
    status: {
      type: String,
      enum: VISIT_STATUSES,
      default: 'SCHEDULED',
      index: true,
    },
    notes: { type: String, default: '', trim: true, maxlength: 4000 },
  },
  { timestamps: true }
);

visitSchema.index({ companyId: 1, scheduledStart: 1 });
visitSchema.index({ companyId: 1, maidId: 1, scheduledStart: 1 });
visitSchema.index({ companyId: 1, clientId: 1, scheduledStart: 1 });
visitSchema.index({ companyId: 1, status: 1, scheduledStart: 1 });

module.exports = mongoose.model('Visit', visitSchema);
