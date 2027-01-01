/* Small shared pieces: page heading, badges, tabs, pager, and the cells that describe a document. */
import Icon from './Icon';
import { num } from '../lib/format';
import { typeOf } from '../lib/lookups';

/** Shown while the portal, or the code of a page, is on its way. index.html holds the same for the time before this file is there. */
export const Loading = () => <p className="loading" role="status">Loading…</p>;

export function PageHead({ title, sub, actions, crumb }) {
  return (
    <div className="pagehead">
      <div>
        {crumb && <div className="crumb">{crumb}</div>}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="pagehead-actions">{actions}</div>}
    </div>
  );
}

const STATUS = { Approved: ['ok', 'check'], Pending: ['warn', 'clock'], Rejected: ['bad', 'x'], Archived: ['mute', 'archive'] };
/** Document status: always an icon and a word, never colour alone. */
export function StatusBadge({ status, label }) {
  const [tone, icon] = STATUS[status] || ['mute', 'file'];
  return <span className={`badge badge-${tone}`}><Icon name={icon} />{label || status}</span>;
}

export function ActiveBadge({ active }) {
  return <span className={`badge badge-plain ${active ? 'badge-ok' : 'badge-mute'}`}>{active ? 'Active' : 'Inactive'}</span>;
}

/** items: [key, label, optional count] */
export function Tabs({ value, onChange, items }) {
  return (
    <div className="tabs" role="tablist">
      {items.map(([key, label, n]) => (
        <button key={key} type="button" role="tab" aria-selected={key === value}
          className={'tab' + (key === value ? ' active' : '')} onClick={() => onChange(key)}>
          {label}{n != null && <span className="tabcount">{num(n)}</span>}
        </button>
      ))}
    </div>
  );
}

export function Pager({ total, page, size, onPage }) {
  if (!total) return null;
  const pages = Math.ceil(total / size);
  const hi = Math.min(pages, Math.max(1, page - 2) + 4);
  const lo = Math.max(1, hi - 4);
  const nums = [];
  for (let i = lo; i <= hi; i += 1) nums.push(i);
  return (
    <div className="pager">
      <span>Showing {num((page - 1) * size + 1)}–{num(Math.min(total, page * size))} of {num(total)}</span>
      <span className="pager-btns">
        <button type="button" className="btn btn-sm btn-light" disabled={page <= 1} onClick={() => onPage(page - 1)}><Icon name="left" />Prev</button>
        {nums.map((n) => (
          <button key={n} type="button" className={'btn btn-sm ' + (n === page ? 'btn-primary' : 'btn-light')}
            aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)}>{n}</button>
        ))}
        <button type="button" className="btn btn-sm btn-light" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next<Icon name="right" /></button>
      </span>
    </div>
  );
}

/** "Grade Card · Sem 5" over the document ID. */
export function DocWhat({ doc }) {
  const t = typeOf(doc);
  return (
    <>
      <strong>{t.name}{doc.sem && t.link === 'student' ? ` · Sem ${doc.sem}` : ''}</strong>
      <span className="sub mono">{doc.id}</span>
    </>
  );
}

/** Student name over USN, or the title for documents that belong to no single student. */
export function DocWho({ doc }) {
  if (typeOf(doc).link !== 'student') return <strong>{doc.title}</strong>;
  return (
    <>
      <strong>{doc.name}</strong>
      <span className="sub mono">{doc.usn}</span>
    </>
  );
}

/** One-line form of DocWho. */
export function DocLine({ doc }) {
  if (typeOf(doc).link !== 'student') return doc.title;
  return <>{doc.name} · <span className="mono">{doc.usn}</span></>;
}

export function Empty({ title, children }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}
