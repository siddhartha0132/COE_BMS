/* Roles, navigation, permissions, and small lookups over the master data. */
import { db } from '../store/store';

export const ROLES = ['super', 'admin', 'viewer'];
export const ROLE = { super: 'Super Administrator', admin: 'Administrator / Uploader', viewer: 'Viewer', system: 'System' };

// A menu item shows only if the role holds `perm`. Order here is the order in the menu.
export const NAV = [
  { to: 'dashboard', label: 'Dashboard', perm: 'reports' },
  { to: 'search', label: 'Search', perm: 'search' },
  { to: 'upload', label: 'Upload', perm: 'upload' },
  { to: 'approvals', label: 'Approvals', perm: 'approve' },
  { to: 'reports', label: 'Reports', perm: 'reports' },
  { to: 'masters', label: 'Masters', perm: 'masters' },
  { to: 'users', label: 'Users', perm: 'users' },
  { to: 'audit', label: 'Audit Log', perm: 'audit' },
  { to: 'settings', label: 'Settings', perm: 'storage' },
];

export const PERMS = [
  ['search', 'Search and view documents'],
  ['download', 'Download documents'],
  ['print', 'Print documents'],
  ['upload', 'Upload documents and run OCR'],
  ['editmeta', 'Edit document metadata'],
  ['approve', 'Approve or reject uploads'],
  ['reports', 'Dashboard and reports'],
  ['masters', 'Manage departments, programs, document types and metadata fields'],
  ['users', 'Manage users and permissions'],
  ['audit', 'View audit logs'],
  ['delete', 'Archive or delete documents'],
  ['storage', 'Storage, backup and security settings'],
];

export const isOn = (x) => x.active;
export const deptOf = (code) => db.departments.find((d) => d.code === code);
export const progOf = (code) => db.programs.find((p) => p.code === code);
export const progShort = (code) => (progOf(code) ? progOf(code).short : code || '');
export const typeByCode = (code) => db.docTypes.find((t) => t.code === code);
export const typeOf = (doc) => typeByCode(doc.type) || { code: doc.type, name: doc.type, link: 'student' };
export const userOf = (id) =>
  id === 'system' ? { name: 'System', role: 'system' } : db.users.find((u) => u.id === id) || { name: 'Unknown', role: '' };
export const userByEmail = (email) => {
  const wanted = String(email || '').trim().toLowerCase();
  return db.users.find((u) => u.email.toLowerCase() === wanted);
};
/** True if this account must also enter the one-time code emailed at sign-in (its own switch, or the policy in Settings). */
export function needsEmailCode(user) {
  const policy = db.settings.security.mfa;
  return Boolean(user.mfa) || policy === 'all' || (policy === 'staff' && user.role !== 'viewer') || (policy === 'super' && user.role === 'super');
}
export const studentByUsn = (usn) => {
  const wanted = String(usn || '').trim().toUpperCase();
  return db.students.find((s) => s.usn === wanted);
};
export const docById = (id) => db.docs.find((d) => d.id === id && d.status !== 'Deleted');

/* ── Metadata fields ──
   Which fields a document carries depends on what its type is linked to:
   one student, a department and batch, or the whole college. */
export const getv = (doc, m) => (m.core ? doc[m.key] : (doc.extra || {})[m.key]);
export function applies(m, type) {
  if (m.scope === 'student') return !type || type.link === 'student';
  if (m.scope === 'general') return Boolean(type) && type.link !== 'student';
  return !type || type.link !== 'wide' || m.key === 'ay';
}
export const fieldsFor = (typeCode) => {
  const type = typeByCode(typeCode);
  return db.metaFields.filter((m) => m.active && applies(m, type));
};
export function listOpts(source) {
  if (source === 'departments') return db.departments.filter(isOn).map((d) => [d.code, d.name]);
  if (source === 'programs') return db.programs.filter(isOn).map((p) => [p.code, p.name]);
  return [];
}
export const typeOpts = () => db.docTypes.filter(isOn).map((t) => [t.code, t.name]);
