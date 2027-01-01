/* Masters: departments, programs, document types and metadata fields.
     GET   /api/masters               everything, for any signed-in user (the portal needs it to draw its forms)
     POST  /api/masters/:kind         add one            (needs the "masters" permission)
     PATCH /api/masters/:kind/:id     change one, or switch it on or off
   Nothing is ever deleted: documents already filed keep pointing at their department and type. */
import { Router } from 'express';
import { requirePerm, requireReady } from '../auth.js';
import { Invalid, audit, choice, code, flag, optionalText, text, whole } from '../util.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

/* One entry per kind: its table, its key column, and how a request body becomes column values.
   `isNew` is true when adding; the key (code) cannot be changed afterwards. */
const KINDS = {
  departments: {
    table: 'departments', key: 'code', label: 'department',
    read: (b, isNew) => ({ ...(isNew && { code: code(b.code, 'Code') }), short: text(b.short, 'Short name', { max: 20 }), name: text(b.name, 'Department name') }),
  },
  programs: {
    table: 'programs', key: 'code', label: 'program',
    read: (b, isNew) => {
      const c = isNew ? code(b.code, 'Code') : undefined;
      return { ...(isNew && { code: c }), short: optionalText(b.short, 'Short name', 20) || c || undefined, name: text(b.name, 'Program name'), sems: whole(b.sems ?? 0, 'Number of semesters', { max: 20 }) };
    },
  },
  'doc-types': {
    table: 'doc_types', key: 'code', label: 'document type',
    read: (b, isNew) => ({
      ...(isNew && { code: code(b.code, 'Code') }), name: text(b.name, 'Document type'),
      link: choice(b.link, 'Belongs to', ['student', 'group', 'wide']), notes: optionalText(b.notes, 'Recognition notes', 400),
      two_people: flag(b.twoPeople ?? b.two_people ?? false), keep_years: whole(b.keepYears ?? b.keep_years ?? 0, 'Years kept', { max: 100 }),
    }),
  },
  'meta-fields': {
    table: 'meta_fields', key: 'key', label: 'metadata field',
    read: (b, isNew) => {
      const label = text(b.label, 'Field name', { max: 80 });
      return {
        ...(isNew && { key: 'c_' + label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) }),
        label, type: choice(b.type, 'Type', ['text', 'number', 'date']), scope: choice(b.scope, 'Applies to', ['student', 'general', 'all']),
        required: flag(b.required), searchable: flag(b.searchable),
      };
    },
  },
};

const bool = (row, keys) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, keys.includes(k) ? v === 1 : v]));

export function allMasters(db) {
  return {
    departments: db.all('SELECT * FROM departments ORDER BY name').map((r) => bool(r, ['active'])),
    programs: db.all('SELECT * FROM programs ORDER BY sems DESC, name').map((r) => bool(r, ['active'])),
    docTypes: db.all('SELECT * FROM doc_types ORDER BY name').map(({ two_people: two, keep_years: keepYears, ...r }) => ({ ...bool(r, ['active']), twoPeople: two === 1, keepYears })),
    metaFields: db.all('SELECT * FROM meta_fields ORDER BY position, label').map((r) => bool(r, ['active', 'required', 'searchable', 'core'])),
  };
}

export function mastersRoutes({ db }) {
  const router = Router();
  const kindOf = (req) => KINDS[req.params.kind] || (() => { throw fail(404, 'Not found'); })();

  router.get('/masters', requireReady, (req, res) => res.json(allMasters(db)));

  router.post('/masters/:kind', requirePerm('masters'), (req, res) => {
    const kind = kindOf(req);
    const values = kind.read(req.body, true);
    Object.keys(values).forEach((k) => values[k] === undefined && delete values[k]);
    const id = values[kind.key];
    if (!id || id === 'c_') throw new Invalid('Give it a name with at least one letter or digit');
    if (db.get(`SELECT 1 AS x FROM ${kind.table} WHERE ${kind.key} = ?`, id)) throw fail(409, `${id} is already in use`);
    const cols = Object.keys(values);
    if (kind.table === 'meta_fields') { cols.push('position'); values.position = db.get('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM meta_fields').p; }
    db.run(`INSERT INTO ${kind.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => values[c]));
    audit(db, req, 'Master change', { target: `${req.params.kind}:${id}`, detail: `Added ${kind.label} "${values.name || values.label}"` });
    res.status(201).json(allMasters(db));
  });

  router.patch('/masters/:kind/:id', requirePerm('masters'), (req, res) => {
    const kind = kindOf(req);
    const id = req.params.id;
    const existing = db.get(`SELECT * FROM ${kind.table} WHERE ${kind.key} = ?`, id);
    if (!existing) throw fail(404, `No such ${kind.label}`);
    if (existing.core === 1) throw fail(403, 'Core fields are fixed and cannot be changed');

    let detail;
    if (Object.keys(req.body).length === 1 && 'active' in req.body) {
      db.run(`UPDATE ${kind.table} SET active = ? WHERE ${kind.key} = ?`, flag(req.body.active), id);
      detail = `${flag(req.body.active) ? 'Activated' : 'Deactivated'} ${kind.label} "${existing.name || existing.label}"`;
    } else {
      const values = kind.read({ ...existing, ...req.body }, false);
      Object.keys(values).forEach((k) => values[k] === undefined && delete values[k]);
      const cols = Object.keys(values);
      db.run(`UPDATE ${kind.table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${kind.key} = ?`, ...cols.map((c) => values[c]), id);
      detail = `Edited ${kind.label} "${values.name || values.label}"`;
    }
    audit(db, req, 'Master change', { target: `${req.params.kind}:${id}`, detail });
    res.json(allMasters(db));
  });

  return router;
}
