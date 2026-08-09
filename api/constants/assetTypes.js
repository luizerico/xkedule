/**
 * RBAC asset kinds — each maps to its own MongoDB collection.
 * Domain entities (Company, Client, Staff, Maid, Locality) are Asset subclasses.
 */

const ASSET_KINDS = ['COMPANY', 'CLIENT', 'STAFF', 'MAID', 'LOCALITY'];

/** Human-readable type labels stored on documents as assetType. */
const ASSET_TYPE_LABELS = {
  COMPANY: 'Company',
  CLIENT: 'Client',
  STAFF: 'Staff',
  MAID: 'Maid',
  LOCALITY: 'Locality',
};

/** @deprecated Use ASSET_TYPE_LABELS — kept as alias for older imports. */
const ASSET_DISCRIMINATORS = ASSET_TYPE_LABELS;

function kindToDiscriminator(kind) {
  return ASSET_TYPE_LABELS[String(kind || '').toUpperCase()] || null;
}

module.exports = {
  ASSET_KINDS,
  ASSET_TYPE_LABELS,
  ASSET_DISCRIMINATORS,
  kindToDiscriminator,
};
