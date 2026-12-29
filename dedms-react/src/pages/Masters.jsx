import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { ActiveBadge, PageHead, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { db, useDB } from '../store/store';
import { useSession } from '../store/session';
import { adminChange } from '../store/actions';
import { num } from '../lib/format';

const LINK = { student: 'One student', group: 'Department and batch', wide: 'Whole college' };
const SCOPE = { student: 'Student documents', general: 'Other documents', all: 'All documents' };
const docsWhere = (test) => num(db.docs.filter((d) => d.status !== 'Deleted' && test(d)).length);
const options = (map) => Object.entries(map);

/* One entry per master list: its table columns, its add/edit form, and how the form's values are applied.
   Adding a department, program, document type or metadata field needs no code change: every other page
   reads these lists. */
const MASTERS = {
  departments: {
    label: 'Departments', one: 'department', list: () => db.departments,
    cols: ['Code', 'Short name', 'Department', 'Documents', 'Status'],
    row: (x) => [x.code, x.short, <strong>{x.name}</strong>, docsWhere((d) => d.dept === x.code), <ActiveBadge active={x.active} />],
    fields: (x) => [
      { key: 'code', label: 'Code (as it appears in the USN)', required: true, value: x.code, readonly: Boolean(x.code), placeholder: 'e.g. AI' },
      { key: 'short', label: 'Short name', required: true, value: x.short, placeholder: 'e.g. AIML' },
      { key: 'name', label: 'Department name', required: true, value: x.name },
    ],
    apply: (x, v) => { x.code = v.code.toUpperCase(); x.short = v.short; x.name = v.name; },
  },
  programs: {
    label: 'Programs', one: 'program', list: () => db.programs,
    cols: ['Code', 'Program', 'Semesters', 'Documents', 'Status'],
    row: (x) => [x.code, <strong>{x.name}</strong>, x.sems || '–', docsWhere((d) => d.prog === x.code), <ActiveBadge active={x.active} />],
    fields: (x) => [
      { key: 'code', label: 'Code', required: true, value: x.code, readonly: Boolean(x.code), placeholder: 'e.g. MCA' },
      { key: 'name', label: 'Program name', required: true, value: x.name },
      { key: 'sems', label: 'Number of semesters', type: 'number', value: x.sems },
    ],
    apply: (x, v) => { x.code = v.code.toUpperCase(); x.short = x.short || x.code; x.name = v.name; x.sems = Number(v.sems) || 0; },
  },
  doctypes: {
    label: 'Document types', one: 'document type', list: () => db.docTypes,
    cols: ['Code', 'Document type', 'Belongs to', 'Documents', 'Status'],
    row: (x) => [x.code, <strong>{x.name}</strong>, LINK[x.link], docsWhere((d) => d.type === x.code), <ActiveBadge active={x.active} />],
    fields: (x) => [
      { key: 'code', label: 'Code', required: true, value: x.code, readonly: Boolean(x.code), placeholder: 'e.g. TR' },
      { key: 'name', label: 'Document type', required: true, value: x.name, placeholder: 'e.g. Transcript' },
      { key: 'link', label: 'Each document belongs to', type: 'select', value: x.link || 'student', options: options(LINK), hint: 'Decides which metadata fields are asked for at upload.' },
    ],
    apply: (x, v) => { x.code = v.code.toUpperCase(); x.name = v.name; x.link = v.link; },
  },
  fields: {
    label: 'Metadata fields', one: 'metadata field', list: () => db.metaFields,
    cols: ['Field', 'Type', 'Applies to', 'Required', 'Searchable', 'Kind', 'Status'],
    row: (x) => [
      <strong>{x.label}</strong>, x.type === 'list' ? 'List' : x.type[0].toUpperCase() + x.type.slice(1), SCOPE[x.scope],
      x.required ? 'Yes' : 'No', x.searchable ? 'Yes' : 'No',
      <span className={'badge badge-plain ' + (x.core ? 'badge-info' : 'badge-mute')}>{x.core ? 'Core' : 'Custom'}</span>,
      <ActiveBadge active={x.active} />,
    ],
    fields: (x) => [
      { key: 'label', label: 'Field name', required: true, value: x.label, placeholder: 'e.g. Certificate serial no.' },
      { key: 'type', label: 'Type', type: 'select', value: x.type || 'text', options: [['text', 'Text'], ['number', 'Number'], ['date', 'Date']] },
      { key: 'scope', label: 'Applies to', type: 'select', value: x.scope || 'student', options: options(SCOPE) },
      { key: 'required', label: 'Required at upload', type: 'check', value: x.required },
      { key: 'searchable', label: 'Show as a search filter', type: 'check', value: x.searchable !== false },
    ],
    apply: (x, v) => {
      x.label = v.label; x.type = v.type; x.scope = v.scope; x.required = v.required; x.searchable = v.searchable;
      if (!x.key) {
        x.key = 'c_' + v.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') + '_' + db.metaFields.length;
        x.core = false; x.ocr = false;
      }
    },
  },
};

export default function Masters() {
  useDB();
  const { user } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = MASTERS[params.get('tab')] ? params.get('tab') : 'departments';
  const [editing, setEditing] = useState(null);       // { item, isNew }
  const M = MASTERS[tab];
  const list = M.list();
  const nameOf = (x) => (x.name || x.label).replace(/\.$/, '');

  const save = (values) => {
    const { item, isNew } = editing;
    if (isNew && values.code && list.some((y) => y.code === values.code.toUpperCase())) {
      toast(`The code ${values.code.toUpperCase()} is already in use.`, 'bad');
      return false;                                    // keep the dialog open
    }
    adminChange(user.id, 'Master change', `${isNew ? 'Added' : 'Edited'} ${M.one} "${values.name || values.label}"`, () => {
      M.apply(item, values);
      if (isNew) { item.active = true; list.push(item); }
    });
    toast(`${isNew ? 'Added' : 'Saved'} ${nameOf(item)}.`, 'ok');
    return true;
  };
  const toggle = (x) => {
    adminChange(user.id, 'Master change', `${x.active ? 'Deactivated' : 'Activated'} ${M.one} "${x.name || x.label}"`, () => { x.active = !x.active; });
    toast(x.active ? `${nameOf(x)} activated.` : `${nameOf(x)} deactivated. Existing documents keep it; it is no longer offered for new uploads.`);
  };

  return (
    <>
      <PageHead title="Masters" sub="Add departments, programs, document types and metadata fields here. No code change is needed."
        actions={<button type="button" className="btn btn-primary" onClick={() => setEditing({ item: {}, isNew: true })}><Icon name="plus" />Add {M.one}</button>} />

      <Tabs value={tab} onChange={(t) => setParams(t === 'departments' ? {} : { tab: t })}
        items={Object.entries(MASTERS).map(([k, m]) => [k, m.label, m.list().length])} />
      <div className="tabpanel">
        <div className="tablewrap">
          <table className="tbl">
            <thead>
              <tr>{M.cols.map((c) => <th key={c} className={c === 'Documents' ? 'num' : undefined}>{c}</th>)}<th /></tr>
            </thead>
            <tbody>
              {list.map((x) => {
                const locked = x.core === true;
                const why = locked ? 'Core fields are fixed' : undefined;
                return (
                  <tr key={x.code || x.key}>
                    {M.row(x).map((cell, i) => <td key={M.cols[i]} className={M.cols[i] === 'Documents' ? 'num' : undefined}>{cell}</td>)}
                    <td>
                      <span className="rowacts">
                        <button type="button" className="btn btn-sm btn-light" disabled={locked} title={why} onClick={() => setEditing({ item: x, isNew: false })}>Edit</button>
                        <button type="button" className="btn btn-sm btn-light" disabled={locked} title={why} onClick={() => toggle(x)}>{x.active ? 'Deactivate' : 'Activate'}</button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <FormModal title={(editing.isNew ? 'Add ' : 'Edit ') + M.one} fields={M.fields(editing.item)}
          submit={editing.isNew ? 'Add ' + M.one : 'Save changes'} onSubmit={save} onClose={() => setEditing(null)} />
      )}
    </>
  );
}
