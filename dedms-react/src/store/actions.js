/* Every write to the data goes through here, and each one leaves an audit entry.
   In the real system these become API calls. */
import { mutate } from './store';
import { pad } from '../lib/format';

function audit(d, userId, action, target = '', detail = '') {
  d.audit.unshift({ t: new Date(), user: userId, action, target, detail, ip: d.ips[userId] || '' });
}

/** Record something that changes no data: a view, a download, a print, an export. */
export function logEvent(userId, action, target, detail) {
  mutate((d) => audit(d, userId, action, target, detail));
}

/** A successful sign-in: stamp the account and record how it was verified. */
export function recordSignIn(userId, method) {
  mutate((d) => {
    const account = d.users.find((u) => u.id === userId);
    if (account) account.lastLogin = new Date();
    audit(d, userId, 'Sign in', '', method);
  });
}

/** Run an admin change (masters, users, permissions, settings) and record it. */
export function adminChange(userId, action, detail, change) {
  mutate((d) => { change(d); audit(d, userId, action, '', detail); });
}

export function approveDocs(ids, userId) {
  const wanted = new Set(ids);
  mutate((d) => {
    d.docs.forEach((doc) => {
      if (!wanted.has(doc.id) || doc.status !== 'Pending') return;
      doc.status = 'Approved'; doc.approvedBy = userId; doc.approvedAt = new Date(); doc.rejectReason = '';
      audit(d, userId, 'Approve', doc.id);
    });
  });
}

export function rejectDoc(id, userId, reason) {
  mutate((d) => {
    const doc = d.docs.find((x) => x.id === id);
    doc.status = 'Rejected'; doc.rejectReason = reason; doc.approvedBy = userId;
    audit(d, userId, 'Reject', id, reason);
  });
}

/** Archive, restore or delete: `action` is the audit label, `status` the new document status. */
export function setDocStatus(id, userId, status, action, detail) {
  mutate((d) => {
    d.docs.find((x) => x.id === id).status = status;
    audit(d, userId, action, id, detail);
  });
}

export function updateDocMeta(id, userId, values) {
  mutate((d) => {
    const doc = d.docs.find((x) => x.id === id);
    d.metaFields.forEach((m) => {
      if (!(m.key in values)) return;
      let v = values[m.key];
      if (m.type === 'number') v = Number(v) || '';
      if (m.key === 'usn') v = v.toUpperCase();
      if (m.core) doc[m.key] = v; else doc.extra[m.key] = v;
    });
    audit(d, userId, 'Edit metadata', id);
  });
}

/** Add uploaded documents as Pending. Each entry is a document without an id, plus `fileName`. */
export function addDocs(newDocs, userId) {
  mutate((d) => {
    newDocs.forEach(({ fileName, ...doc }) => {
      doc.id = 'DOC-' + pad(d.docs.length + 1, 6);
      d.docs.push(doc);
      audit(d, userId, 'Upload', doc.id, doc.fmt + ', ' + fileName);
    });
  });
}
