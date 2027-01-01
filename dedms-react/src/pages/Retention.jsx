import { useState } from 'react';
import FormModal from '../components/FormModal';
import { Empty } from '../components/ui';
import { useToast } from '../components/Toasts';
import { api } from '../lib/api';
import { useApi } from '../lib/useApi';
import { typeByCode } from '../lib/lookups';
import { count, dmy, num } from '../lib/format';

/** Documents that are past the time Masters keeps their type. Nothing goes by itself: a person deletes them, for one type at a time. A tab of Reports. */
export default function Retention() {
  const toast = useToast();
  const { data, error, reload } = useApi('/documents/expired');
  const [deleting, setDeleting] = useState(null);
  if (!data) return error ? <Empty title={error} /> : null;
  if (!data.length) return <Empty title="Every type of document is kept for ever"><p>To set a time for a type, edit it in Masters › Document types.</p></Empty>;
  const name = (code) => typeByCode(code).name;
  return (
    <>
      <p className="hint" style={{ padding: '12px 16px' }}>The years count from the day a document was uploaded. A deleted scan also leaves the backups, once the last kept backup that has it is too old (Settings › Backup).</p>
      <div className="tablewrap">
        <table className="tbl">
          <thead><tr><th>Document type</th><th>Kept</th><th className="num">Past their time</th><th>Oldest</th><th /></tr></thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.type}>
                <td><strong>{name(r.type)}</strong></td><td>{count(r.years, 'year')}</td><td className="num tnum">{num(r.n)}</td><td className="tnum">{r.oldest ? dmy(r.oldest) : '–'}</td>
                <td><span className="rowacts"><button type="button" className="btn btn-sm btn-outline-danger" disabled={!r.n} onClick={() => setDeleting(r)}>Delete {num(r.n)}</button></span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {deleting && (
        <FormModal title={`Delete ${count(deleting.n, 'document')} permanently?`} submit="Delete permanently" danger
          intro={`Every ${name(deleting.type)} uploaded more than ${count(deleting.years, 'year')} ago, with its scan. It cannot be undone. Each deletion stays in the audit log.`}
          fields={[{ key: 'reason', label: 'Order or reason', type: 'textarea', required: true, placeholder: 'e.g. Retention schedule, order no. ...' }]}
          onSubmit={async ({ reason }) => {
            try { const r = await api('/documents/expired/delete', { method: 'POST', body: { type: deleting.type, n: deleting.n, reason } }); toast(`${count(r.deleted, 'document')} deleted.`); } catch (err) { toast(err.message, 'bad'); reload(); return false; }
            return reload();
          }}
          onClose={() => setDeleting(null)} />
      )}
    </>
  );
}
