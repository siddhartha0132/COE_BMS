/* Roles, navigation, permissions, and small lookups over the master data. */
import { db } from '../store/store';

export const ROLES = ['super', 'admin', 'viewer'];
export const ROLE = { super: 'Super Administrator', admin: 'Administrator / Uploader', viewer: 'Viewer', system: 'System' };

// A menu item shows only if the role holds `perm`. Order here is the order in the menu.
export const NAV = [
  { to: 'dashboard', label: 'Dashboard', perm: 'reports' },
  { to: 'search', label: 'Search', perm: 'search' },
  { to: 'assistant', label: 'Assistant', perm: 'search' },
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
  ['override', 'Accept documents that fail the cross-check'],
  ['wide', 'Make a circular visible to the whole college'],
  ['reports', 'Dashboard and reports'],
  ['masters', 'Manage departments, programs, document types and metadata fields'],
  ['users', 'Manage users and permissions'],
  ['audit', 'View audit logs'],
  ['delete', 'Archive or delete documents'],
  ['storage', 'Storage, backup and security settings'],
];

/** Values of a document's cross-check that a second person has to settle, as in the server's routes/documents.js. The last one needs the override permission. */
export const MARKED = ['Compare with the scan', 'Failed a check'];
export const isOn = (x) => x.active;
export const deptOf = (code) => db.departments.find((d) => d.code === code);
export const progOf = (code) => db.programs.find((p) => p.code === code);
export const progShort = (code) => (progOf(code) ? progOf(code).short : code || '');
export const typeByCode = (code) => db.docTypes.find((t) => t.code === code);
/** Has to be opened and decided by itself, never together with others. */
export const alone = (doc) => MARKED.includes(doc.xcheck) || Boolean(doc.replaces) || Boolean(typeOf(doc).twoPeople);
export const typeOf = (doc) => typeByCode(doc.type) || { code: doc.type, name: doc.type, link: 'student' };
/* ── Metadata fields ──
   Which fields a document carries depends on what its type is linked to:
   one student, a department and batch, or the whole college. */
export const getv = (doc, m) => (m.core ? doc[m.key] : (doc.extra || {})[m.key]);
export function applies(m, type) {
  if (m.scope === 'student') return !type || type.link === 'student';
  if (m.scope === 'general') return Boolean(type) && type.link !== 'student';
  return !type || type.link !== 'wide' || ['ay', 'dept'].includes(m.key);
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
export const WIDE = '*';                               // the department of a document for the whole college, as the server expects it
/** The choices for a list field of a document of this type. `mayWiden`: this person may choose the whole college. */
export const fieldOpts = (m, type, mayWiden) => [...(m.key === 'dept' && type && type.link === 'wide' && mayWiden ? [[WIDE, 'Whole college']] : []), ...listOpts(m.source)];
/** As many semesters as the longest program has. */
export const semesters = () => Array.from({ length: Math.max(8, ...db.programs.map((p) => p.sems)) }, (_, i) => i + 1);
export const typeOpts = () => db.docTypes.filter(isOn).map((t) => [t.code, t.name]);
