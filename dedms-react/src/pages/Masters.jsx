import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { ActiveBadge, PageHead, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { db, mutate, useDB } from '../store/store';
import { api } from '../lib/api';
import { count } from '../lib/format';
import StudentRegister from './StudentRegister';

const LINK = { student: 'One student', group: 'Department and batch', wide: 'Whole college' };
const SCOPE = { student: 'Student documents', general: 'Other documents', all: 'All documents' };
const options = (map) => Object.entries(map);
const MIN_SAMPLES = 3;
function Samples({ n }) {
  return (
    <>
      {count(n, 'scan')}{' '}
      <span className={'badge badge-plain ' + (n >= MIN_SAMPLES ? 'badge-ok' : 'badge-warn')}>{n >= MIN_SAMPLES ? 'Ready' : `Add ${MIN_SAMPLES - n} more`}</span>
    </>
  );
}

/* One entry per master list: the server's name for it, its table columns and its add/edit form.
   Adding a department, program, document type or metadata field needs no code change: every other page
   reads these lists. */
const MASTERS = {
  departments: {
    path: 'departments', label: 'Departments', one: 'department', list: () => db.departments,
    cols: ['Code', 'Short name', 'Department', 'Status'],
    row: (x) => [x.code, x.short, <strong>{x.name}</strong>, <ActiveBadge active={x.active} />],
    fields: (x) => [
      { key: 'code', label: 'Code (as it appears in the USN)', required: true, value: x.code, readonly: Boolean(x.code), placeholder: 'e.g. AI' },
      { key: 'short', label: 'Short name', required: true, value: x.short, placeholder: 'e.g. AIML' },
      { key: 'name', label: 'Department name', required: true, value: x.name },
    ],
  },
  programs: {
    path: 'programs', label: 'Programs', one: 'program', list: () => db.programs,
    cols: ['Code', 'Program', 'Semesters', 'Status'],
    row: (x) => [x.code, <strong>{x.name}</strong>, x.sems || '–', <ActiveBadge active={x.active} />],
    fields: (x) => [
      { key: 'code', label: 'Code', required: true, value: x.code, readonly: Boolean(x.code), placeholder: 'e.g. MCA' },
      { key: 'name', label: 'Program name', required: true, value: x.name },
      { key: 'sems', label: 'Number of semesters', type: 'number', value: x.sems },
    ],
  },
  doctypes: {
    path: 'doc-types', label: 'Document types', one: 'document type', list: () => db.docTypes, samples: true,
    note: 'The built-in reader recognises a type by its name printed on the document. “How to recognise it” notes help only when a reading model is installed; format samples are not used yet.',
    cols: ['Code', 'Document type', 'Belongs to', 'Format samples', 'Status'],
    row: (x) => [x.code, <strong>{x.name}</strong>, LINK[x.link], <Samples n={x.samples || 0} />, <ActiveBadge active={x.active} />],
    fields: (x) => [
      { key: 'code', label: 'Code', required: true, value: x.code, readonly: Boolean(x.code), placeholder: 'e.g. TR' },
      { key: 'name', label: 'Document type', required: true, value: x.name, placeholder: 'e.g. Transcript' },
      { key: 'link', label: 'Each document belongs to', type: 'select', value: x.link || 'student', options: options(LINK), hint: 'Decides which metadata fields are asked for at upload.' },
      { key: 'notes', label: 'How to recognise it (optional)', type: 'textarea', value: x.notes, placeholder: 'e.g. The heading says GRADE CARD. The USN is printed after “USN :” near the top left.', hint: 'Given to the reading service together with the format samples.' },
    ],
  },
  fields: {
    path: 'meta-fields', label: 'Metadata fields', one: 'metadata field', list: () => db.metaFields,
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
  },
};

export default function Masters() {
  useDB();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const register = params.get('tab') === 'students';
  const tab = MASTERS[params.get('tab')] ? params.get('tab') : 'departments';
  const [editing, setEditing] = useState(null);       // { item, isNew }
  const M = MASTERS[tab];
  const list = M.list();
  const nameOf = (x) => (x.name || x.label).replace(/\.$/, '');

  /** Sends one change; the server answers with every master list as it now stands. Answers false if it refused. */
  const change = async (path, method, body, message, tone) => {
    try {
      const masters = await api(`/masters/${M.path}${path}`, { method, body });
      mutate((d) => Object.assign(d, masters));
    } catch (err) { toast(err.message, 'bad'); return false; }
    toast(message, tone);
    return true;
  };
  const idOf = (x) => '/' + encodeURIComponent(x.code || x.key);
  const save = (values) => {
    const { item, isNew } = editing;
    return change(isNew ? '' : idOf(item), isNew ? 'POST' : 'PATCH', values, `${isNew ? 'Added' : 'Saved'} ${nameOf(values)}.`, 'ok');
  };
  const toggle = (x) => change(idOf(x), 'PATCH', { active: !x.active },
    x.active ? `${nameOf(x)} deactivated. Existing documents keep it; it is no longer offered for new uploads.` : `${nameOf(x)} activated.`);

  return (
    <>
      <PageHead title="Masters" sub="Add departments, programs, document types and metadata fields here. No code change is needed."
        actions={!register && <button type="button" className="btn btn-primary" onClick={() => setEditing({ item: {}, isNew: true })}><Icon name="plus" />Add {M.one}</button>} />

      <Tabs value={register ? 'students' : tab} onChange={(t) => setParams(t === 'departments' ? {} : { tab: t })}
        items={[...Object.entries(MASTERS).map(([k, m]) => [k, m.label, m.list().length]), ['students', 'Student register']]} />
      {register ? <StudentRegister /> : <div className="tabpanel">
        {M.note && <p className="hint" style={{ padding: '12px 16px' }}>{M.note}</p>}
        <div className="tablewrap">
          <table className="tbl">
            <thead>
              <tr>{M.cols.map((c) => <th key={c}>{c}</th>)}<th /></tr>
            </thead>
            <tbody>
              {list.map((x) => {
                const locked = x.core === true;
                const why = locked ? 'Core fields are fixed' : undefined;
                return (
                  <tr key={x.code || x.key}>
                    {M.row(x).map((cell, i) => <td key={M.cols[i]}>{cell}</td>)}
                    <td>
                      <span className="rowacts">
                        {M.samples && <button type="button" className="btn btn-sm btn-outline" disabled title="The reader does not learn from samples yet">Add samples</button>}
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
      </div>}

      {editing && (
        <FormModal title={(editing.isNew ? 'Add ' : 'Edit ') + M.one} fields={M.fields(editing.item)}
          submit={editing.isNew ? 'Add ' + M.one : 'Save changes'} onSubmit={save} onClose={() => setEditing(null)} />
      )}
    </>
  );
}
