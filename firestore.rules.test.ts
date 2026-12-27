/**
 * Verification matrix for Firestore Security Rules ("Dirty Dozen" adversarial payloads).
 * Designed for execution against the Firebase Firestore Rules Emulator when running security audits.
 */

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Identity Spoofing on create', path: '/checklists/chk_spoof', expect: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email write', path: '/checklists/chk_unverified', expect: 'PERMISSION_DENIED' },
  { id: 3, name: 'Shadow field injection (isAdmin: true)', path: '/checklists/chk_shadow', expect: 'PERMISSION_DENIED' },
  { id: 4, name: 'Client-forged createdAt timestamp', path: '/checklists/chk_time', expect: 'PERMISSION_DENIED' },
  { id: 5, name: 'Oversized / poisoned document ID', path: `/checklists/${'a'.repeat(160)}`, expect: 'PERMISSION_DENIED' },
  { id: 6, name: 'Invalid fileName pattern', path: '/checklists/chk_badfile', expect: 'PERMISSION_DENIED' },
  { id: 7, name: 'Unbounded array (>5 productionDates / >200 rows)', path: '/checklists/chk_array', expect: 'PERMISSION_DENIED' },
  { id: 8, name: 'Cross-user single-document read', path: '/checklists/chk_other_user', expect: 'PERMISSION_DENIED' },
  { id: 9, name: 'Blanket list query without ownerId filter', path: '/checklists', expect: 'PERMISSION_DENIED' },
  { id: 10, name: 'Orphan chunk creation without parent doc', path: '/checklists/missing_parent/chunks/chunk_0', expect: 'PERMISSION_DENIED' },
  { id: 11, name: 'Value poisoning / immutable field update', path: '/checklists/chk_poison', expect: 'PERMISSION_DENIED' },
  { id: 12, name: 'Cross-user delete attempt', path: '/checklists/chk_other_user', expect: 'PERMISSION_DENIED' },
] as const;
