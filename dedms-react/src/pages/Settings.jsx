import { useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import { PageHead, StatusBadge } from '../components/ui';
import { useToast } from '../components/Toasts';
import { mutate, useDB } from '../store/store';
import { api } from '../lib/api';
import { bytes, dtm, num } from '../lib/format';
import { useApi } from '../lib/useApi';

const MODES = [
  ['onprem', 'On-premise', 'Files stay on the college’s own servers.'],
  ['cloud', 'Cloud', 'Not connected. Needs a provider and an account.'],
  ['hybrid', 'Hybrid', 'Not connected. Needs a provider and an account.'],
];
const MFA = [['off', 'Off'], ['super', 'Required for Super Administrators'], ['staff', 'Required for administrators and uploaders'], ['all', 'Required for everyone']];

function NumberField({ id, name, label, value, hint }) {
  return (
    <div className="fld">
      <label htmlFor={id}>{label}</label>
      <input id={id} name={name} type="number" min="0" defaultValue={value} />
      {hint && <small>{hint}</small>}
    </div>
  );
}
/** What is in order and what is not, and what was wrong lately. */
function SystemStatus({ alerts, onSave }) {
  const { data, error, reload } = useApi('/status');
  const bad = data ? data.signals.filter((s) => s.text) : [];
  return (
    <form className="card" onSubmit={onSave} key={JSON.stringify(alerts)}>
      <div className="card-h">
        <h2>System status</h2>
        {data && <StatusBadge status={bad.length ? 'Rejected' : 'Approved'} label={bad.length ? `${bad.length} to look at` : 'All in order'} />}
        <button type="button" className="btn btn-sm btn-light" onClick={reload}>Check again</button>
      </div>
      <div className="card-b stack" style={{ gap: 16 }}>
        {error && <p className="hint">{error}</p>}
        <ul className="checks">
          {data && data.signals.map((s) => <li key={s.id} className={s.text ? 'bad' : 'ok'}><Icon name={s.text ? 'x' : 'check'} /><span><strong>{s.name}:</strong> {s.text || 'in order'}</span></li>)}
        </ul>
        {data && data.recent.length > 0 && (
          <div>
            <h3>Latest alerts</h3>
            <ul className="actlist">{data.recent.map((a) => <li key={a.at + a.detail}><strong>{a.action === 'Alert over' ? `Over: ${a.detail}` : a.detail}</strong><span>{dtm(new Date(a.at))}</span></li>)}</ul>
            <Link to="/audit">All of them are in the audit log</Link>
          </div>
        )}
        <div className="formgrid">
          <div className="fld"><label htmlFor="s_al">Email alerts to</label><input id="s_al" name="email" type="email" defaultValue={alerts.email} placeholder="name@college-domain" />
            <small>{data && !data.mail ? 'No mail server is set up (SMTP_URL), so nobody is emailed. ' : ''}One person who acts on it. They are told when something goes wrong, every day while it lasts, and when it is over.</small></div>
          <NumberField id="s_dg" name="diskGB" label="Warn when the disk has less than (GB free)" value={alerts.diskGB} />
        </div>
      </div>
      <div className="card-f"><button className="btn btn-primary">Save alert settings</button></div>
    </form>
  );
}
const valuesOf = (form) => Object.fromEntries(new FormData(form));

export default function Settings() {
  const db = useDB();
  const toast = useToast();
  const { settings } = db;
  const { storage, backup, security, alerts, lastBackup, usedKB } = settings;
  const [running, setRunning] = useState(false);
  const pct = (usedKB / (storage.capacityGB * 1048576)) * 100;

  /** Sends one section to the server, which checks the values and answers with what it stored. */
  const save = (key, message, extra = () => ({})) => async (e) => {
    e.preventDefault();
    const v = valuesOf(e.currentTarget);
    try {
      const stored = await api('/settings/' + key, { method: 'PUT', body: { ...v, ...extra(v) } });
      mutate((d) => { d.settings = { ...d.settings, [key]: stored }; });
      toast(message, 'ok');
    } catch (err) { toast(err.message, 'bad'); }
  };
  const backupNow = async () => {
    setRunning(true);
    try {
      const done = await api('/backup', { method: 'POST' });
      mutate((d) => { d.settings = { ...d.settings, lastBackup: done }; });
      toast('Backup completed.', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
    setRunning(false);
  };
  const saveStorage = save('storage', 'Storage settings saved.');
  const saveAlerts = save('alerts', 'Alert settings saved.');
  const saveBackup = save('backup', 'Backup settings saved.');
  // An unticked box is absent from the form; the lock duration has no field here and must be kept.
  const saveSecurity = save('security', 'Security settings saved.', (v) => ({ mixed: v.mixed === 'on', selfApproval: v.selfApproval === 'on', lockMinutes: security.lockMinutes }));

  return (
    <>
      <PageHead title="Settings" sub="Storage, backup and security for the whole system." />
      <div className="stack">
        <SystemStatus alerts={alerts} onSave={saveAlerts} />
        <form className="card" onSubmit={saveStorage} key={`${storage.mode}-${storage.capacityGB}`}>
          <div className="card-h"><h2>Storage</h2><span className="hint">{bytes(usedKB)} used of {num(storage.capacityGB)} GB</span></div>
          <div className="card-b stack" style={{ gap: 16 }}>
            <div className="optcards">
              {MODES.map(([value, title, text]) => (
                <label className="optcard" key={value}>
                  <input type="radio" name="mode" value={value} defaultChecked={storage.mode === value} disabled={value !== 'onprem'} />
                  <span><strong>{title}</strong><span>{text}</span></span>
                </label>
              ))}
            </div>
            <div>
              <div className="meter" role="img" aria-label={`${pct.toFixed(1)}% of allocated storage used`}><i style={{ width: Math.min(100, pct).toFixed(2) + '%' }} /></div>
              <span className="hint">{pct < 0.1 ? 'Under 0.1' : pct.toFixed(1)}% of allocated space in use. See Reports › Storage utilisation for the breakdown.</span>
            </div>
            <div className="formgrid"><NumberField id="s_cap" name="capacityGB" label="Allocated capacity (GB)" value={storage.capacityGB} /></div>
          </div>
          <div className="card-f"><button className="btn btn-primary">Save storage settings</button></div>
        </form>

        <form className="card" onSubmit={saveBackup} key={`${backup.time}-${backup.keepDaily}-${backup.keepMonthly}`}>
          <div className="card-h">
            <h2>Backup and recovery</h2>
            {lastBackup && <StatusBadge status={lastBackup.ok ? 'Approved' : 'Rejected'} label={lastBackup.ok ? 'Last backup completed' : 'Last backup failed'} />}
          </div>
          <div className="card-b">
            <div className="formgrid">
              <div className="fld"><label htmlFor="s_bt">Automatic backup runs daily at</label><input id="s_bt" name="time" type="time" defaultValue={backup.time} /></div>
              <div className="fld"><label htmlFor="s_last">Last backup</label><input id="s_last" type="text" value={lastBackup ? dtm(lastBackup.at) : 'None yet'} readOnly />{lastBackup && <small>{lastBackup.detail}</small>}</div>
              <NumberField id="s_kd" name="keepDaily" label="Keep daily backups for (days)" value={backup.keepDaily} />
              <NumberField id="s_km" name="keepMonthly" label="Keep monthly backups for (months)" value={backup.keepMonthly} />
            </div>
          </div>
          <div className="card-f">
            <button type="button" className="btn btn-light" disabled={running} onClick={backupNow}>{running ? 'Backing up…' : 'Run backup now'}</button>
            <button className="btn btn-primary">Save backup settings</button>
          </div>
        </form>

        <form className="card" onSubmit={saveSecurity} key={JSON.stringify(security)}>
          <div className="card-h"><h2>Security</h2></div>
          <div className="card-b">
            <div className="formgrid">
              <NumberField id="s_ml" name="minLen" label="Minimum password length" value={security.minLen} />
              <NumberField id="s_ex" name="expiryDays" label="Password expires after (days)" value={security.expiryDays} hint="0 means passwords never expire." />
              <NumberField id="s_lo" name="lockout" label="Lock account after failed attempts" value={security.lockout} />
              <NumberField id="s_se" name="sessionMin" label="Sign out after inactivity (minutes)" value={security.sessionMin} />
              <div className="fld">
                <label htmlFor="s_mfa">Multi-factor authentication</label>
                <select id="s_mfa" name="mfa" defaultValue={security.mfa}>
                  {MFA.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
                <small>The one-time code is sent to the email address the person signs in with.</small>
              </div>
              <div className="fld" style={{ justifyContent: 'flex-end' }}>
                <label className="check"><input type="checkbox" name="mixed" defaultChecked={security.mixed} /> Require upper case, lower case, a digit and a symbol</label>
                <label className="check"><input type="checkbox" name="selfApproval" defaultChecked={security.selfApproval} /> People may approve or reject their own uploads</label>
              </div>
            </div>
          </div>
          <div className="card-f"><button className="btn btn-primary">Save security settings</button></div>
        </form>
      </div>
    </>
  );
}
