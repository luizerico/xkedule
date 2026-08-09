const mongoose = require('mongoose');
const { COMPANY_ROLES } = require('../constants/companyRoles');
const Schema = mongoose.Schema;

/**
 * Links a User to a Company with a tenant role.
 * v1: one membership per user (unique userId).
 */
const membershipSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: COMPANY_ROLES,
      required: true,
    },
  },
  { timestamps: true }
);

membershipSchema.index({ companyId: 1, role: 1 });

module.exports = mongoose.model('Membership', membershipSchema);
