const mongoose = require('mongoose');
const Schema = mongoose.Schema;

/**
 * Groups serve two roles:
 * - Global RBAC principals (e.g. admin) — companyId null, members are users
 * - Company maid teams — companyId set, maidIds list the crew for scheduling
 */
const groupSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, default: '' },
    members: [
      {
        type: Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      default: null,
      index: true,
    },
    maidIds: [
      {
        type: Schema.Types.ObjectId,
        ref: 'Maid',
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('Group', groupSchema);
