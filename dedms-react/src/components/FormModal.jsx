import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';

function Field({ f }) {
  const id = 'f_' + f.key;
  const value = f.value == null ? '' : f.value;
  if (f.type === 'check') {
    return <label className="check"><input type="checkbox" name={f.key} defaultChecked={Boolean(f.value)} /> {f.label}</label>;
  }
  let control;
  if (f.type === 'select') {
    control = (
      <select id={id} name={f.key} defaultValue={String(value)} required={f.required}>
        {f.options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
    );
  } else if (f.type === 'textarea') {
    control = <textarea id={id} name={f.key} rows={3} defaultValue={value} required={f.required} placeholder={f.placeholder} />;
  } else {
    control = <input id={id} name={f.key} type={f.type || 'text'} defaultValue={value} required={f.required} readOnly={f.readonly} placeholder={f.placeholder} autoComplete={f.autoComplete} />;
  }
  return (
    <div className="fld">
      <label htmlFor={id}>{f.label}{f.required && <> <span className="req">*</span></>}</label>
      {control}
      {f.hint && <small>{f.hint}</small>}
    </div>
  );
}

/**
 * A dialog with a form, used for every add / edit / confirm step.
 * fields: [{ key, label, type: text|number|password|select|textarea|check, value, options, required, readonly, placeholder, hint, autoComplete }]
 * onSubmit(values) may be async, and may return false to keep the dialog open (for example when a code is already taken).
 */
export default function FormModal({ title, intro, fields = [], submit = 'Save', danger = false, onSubmit, onClose }) {
  const formRef = useRef(null);
  const closeRef = useRef(onClose);
  const [busy, setBusy] = useState(false);
  useEffect(() => { closeRef.current = onClose; });

  useEffect(() => {
    const form = formRef.current;
    const first = form.querySelector('input:not([readonly]), select, textarea') || form.querySelector('.modal-f .btn:last-child');
    if (first) first.focus();
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const values = {};
    const inputs = Array.from(e.currentTarget.elements).filter((el) => el.name);
    const blank = inputs.find((el) => el.required && !el.value.trim());       // only spaces: for the browser that is something
    if (blank) { blank.value = ''; blank.reportValidity(); return; }
    inputs.forEach((el) => {
      values[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
    });
    setBusy(true);
    const done = await Promise.resolve(onSubmit(values)).finally(() => setBusy(false));
    if (done !== false) onClose();
  };

  return createPortal(
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <form ref={formRef} onSubmit={handleSubmit}>
          <div className="modal-h">
            <h2>{title}</h2>
            <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
          </div>
          <div className="modal-b">
            {intro && <p>{intro}</p>}
            {fields.map((f) => <Field key={f.key} f={f} />)}
          </div>
          <div className="modal-f">
            <button type="button" className="btn btn-light" onClick={onClose}>Cancel</button>
            <button disabled={busy} className={'btn ' + (danger ? 'btn-danger' : 'btn-primary')}>{submit}</button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
