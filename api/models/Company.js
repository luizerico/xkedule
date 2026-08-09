const mongoose = require('mongoose');
const { COMPANY_STATUSES } = require('../constants/companyRoles');
const Schema = mongoose.Schema;

const companySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    status: {
      type: String,
      enum: COMPANY_STATUSES,
      default: 'ACTIVE',
    },
    timezone: {
      type: String,
      default: 'UTC',
      trim: true,
      maxlength: 64,
    },
  },
  { timestamps: true }
);

companySchema.index({ name: 1 });
companySchema.index({ status: 1 });

module.exports = mongoose.model('Company', companySchema);
