import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApi } from '../lib/useApi';
import { useSession } from '../store/session';
import { deptOf, typeByCode } from '../lib/lookups';
import { count } from '../lib/format';

const LABELS = { name: 'Student', usn: 'USN', dept: 'Department', type: 'Type', batch: 'Batch', sem: 'Semester', ay: 'Academic year', status: 'Status', from: 'Uploaded from', to: 'Uploaded up to', kw: 'Document' };
const shown = (k, v) => (k === 'dept' ? (deptOf(v) || {}).short : k === 'type' ? (typeByCode(v) || {}).name : '') || v;

/** Turns document IDs the server really used, and page numbers of the open document, into links. */
function Answer({ m, pages, onPage }) {
  const known = new Set(m.sources.map((d) => d.id));
  return m.content.split(/(DOC-\d{6,}|\bpage \d+)/i).map((part, i) => {
    if (known.has(part) && !onPage) return <Link key={i} to={'/doc/' + part}>{part}</Link>;
    const n = Number((part.match(/^page (\d+)$/i) || [])[1]);
    return onPage && n >= 1 && n <= pages ? <button key={i} type="button" className="linkbtn" onClick={() => onPage(n)}>{part}</button> : part;
  });
}

/** A conversation with the assistant: about every document, or about one if `doc` is given. Kept only while the page is open. */
export default function Chat({ doc, onPage, examples }) {
  const { data: state, error, reload } = useApi('/assistant');
  const { can } = useSession();
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [failed, setFailed] = useState('');
  const end = useRef(null);
  const asked = useRef(null);                          // AbortController of the question being answered
  useEffect(() => () => { if (asked.current) asked.current.abort(); }, []);      // leaving the page frees the model for others
  useEffect(() => { if (messages.length) end.current.scrollIntoView({ block: 'nearest' }); }, [messages, busy]);

  const ask = async (question) => {
    if (!question.trim() || busy) return;
    const next = [...messages, { role: 'user', content: question.trim() }];
    setMessages(next); setDraft(''); setFailed(''); setBusy(true);
    asked.current = new AbortController();
    try {
      const r = await api('/assistant', { method: 'POST', signal: asked.current.signal, body: { doc: doc && doc.id, messages: next.slice(-7).map(({ role, content }) => ({ role, content })) } });
      setMessages([...next, { role: 'assistant', content: r.answer || 'I have no answer to that.', ...r }]);
    } catch (err) { setFailed(err.message); setMessages(messages); setDraft(question); }
    setBusy(false);
  };

  if (!state && !error) return null;
  const off = error || !state.ready;
  if (error || (off && doc)) {
    return <div className="banner banner-warn"><span>The assistant is not available. {error || state.message}</span><button type="button" className="btn btn-sm btn-light" onClick={reload}>Check again</button></div>;
  }
  return (
    <div className="chat">
      {off && <div className="banner banner-warn"><span>{state.message} Until then I can only count and list documents and answer from the student register.</span><button type="button" className="btn btn-sm btn-light" onClick={reload}>Check again</button></div>}
      <div className="chatlog" role="log" aria-label="Conversation" tabIndex={0}>
        {!messages.length && (
          <div className="chatstart">
            <p>{doc ? 'Ask something about this document.' : 'Ask about any document you are allowed to see, for example:'}</p>
            {examples.map((x) => <button key={x} type="button" className="btn btn-sm btn-light" onClick={() => ask(x)}>{x}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={'msg msg-' + m.role}>
            <span className="sr-only">{m.role === 'user' ? 'You: ' : 'Assistant: '}</span>
            {m.role === 'user' ? m.content : <Answer m={m} pages={doc && doc.pages} onPage={onPage} />}
            {m.filters && (
              <p className="msg-note">
                Looked for {Object.entries(m.filters).map(([k, v]) => `${LABELS[k]}: ${shown(k, v)}`).join(' · ')}.{' '}
                {m.total > 0 && <Link to={'/search?' + new URLSearchParams(m.filters)}>Open {count(m.total, 'matching document')}</Link>}
                {m.missing && m.filters.batch && can('reports') && <Link to={'/reports?' + new URLSearchParams({ tab: 'missing', ...m.filters })}>Open the whole list, to print or save it</Link>}
              </p>
            )}
            {m.taught && <p className="msg-note">From the section’s own notes (training.md): {m.taught.join(' · ')}</p>}
            {!doc && m.role === 'assistant' && m.sources.length > 0 && (
              <ul className="msg-src" aria-label="Documents used">
                {m.sources.map((d) => <li key={d.id}><Link to={'/doc/' + d.id}>{d.id}</Link> {(typeByCode(d.type) || {}).name}{d.sem ? `, semester ${d.sem}` : ''}, {d.name || d.title}</li>)}
              </ul>
            )}
          </div>
        ))}
        {busy && <div className="msg msg-assistant muted" role="status">Looking through the documents… It takes longer when others are asking too.</div>}
        <div ref={end} />
      </div>
      {failed && <p className="banner banner-bad" role="alert">{failed}</p>}
      <form className="chatform" onSubmit={(e) => { e.preventDefault(); ask(draft); }}>
        <input type="text" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} aria-label="Your question" placeholder="Type a question" />
        <button className="btn btn-primary" disabled={busy || !draft.trim()}>Ask</button>
      </form>
      <p className="hint">Answers are written by a model on the college's own server and can be wrong. Check the document before relying on one.
        {state.waiting > 0 && !doc && ` ${count(state.waiting, 'document')} still being indexed.`}</p>
    </div>
  );
}
