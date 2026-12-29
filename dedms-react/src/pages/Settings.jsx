import { PageHead, StatusBadge } from '../components/ui';
import { useToast } from '../components/Toasts';
import { mutate, useDB } from '../store/store';
import { useSession } from '../store/session';
import { adminChange } from '../store/actions';
import { bytes, dtm, num } from '../lib/format';

const MODES = [
  ['onprem', 'On-premise', 'Files stay on the college’s own servers.'],
  ['cloud', 'Cloud', 'Files are held with a cloud storage provider.'],
  ['hybrid', 'Hybrid', 'On-premise primary copy, with a cloud copy for recovery.'],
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
const valuesOf = (form) => Object.fromEntries(new FormData(form));

export default function Settings() {
  const db = useDB();
  const { user } = useSession();
  const toast = useToast();
  const { settings } = db;
  const { backup, security } = settings;
  const usedKB = db.docs.filter((d) => d.status !== 'Deleted').reduce((a, d) => a + d.sizeKB, 0);
  const pct = (usedKB / (settings.capacityGB * 1048576)) * 100;

  const saveStorage = (e) => {
    e.preventDefault();
    const v = valuesOf(e.currentTarget);
    adminChange(user.id, 'Settings change', 'Storage settings updated', (d) => {
      d.settings.storageMode = v.mode || d.settings.storageMode;
      d.settings.capacityGB = Math.max(1, Number(v.capacityGB) || d.settings.capacityGB);
    });
    toast('Storage settings saved.', 'ok');
  };
  const saveBackup = (e) => {
    e.preventDefault();
    const v = valuesOf(e.currentTarget);
    adminChange(user.id, 'Settings change', 'Backup schedule updated', (d) => {
      const b = d.settings.backup;
      b.time = v.time || b.time; b.keepDaily = Number(v.keepDaily) || b.keepDaily; b.keepMonthly = Number(v.keepMonthly) || b.keepMonthly;
    });
    toast('Backup settings saved.', 'ok');
  };
  const saveSecurity = (e) => {
    e.preventDefault();
    const v = valuesOf(e.currentTarget);
    adminChange(user.id, 'Settings change', 'Security policy updated', (d) => {
      const s = d.settings.security;
      s.minLen = Math.max(8, Number(v.minLen) || s.minLen); s.expiryDays = Number(v.expiryDays) || 0;
      s.lockout = Number(v.lockout) || s.lockout; s.sessionMin = Number(v.sessionMin) || s.sessionMin;
      s.mfa = v.mfa; s.mixed = v.mixed === 'on';
    });
    toast('Security settings saved.', 'ok');
  };
  const backupNow = () => {
    mutate((d) => {
      d.settings.backup.last = new Date(); d.settings.backup.lastStatus = 'Completed';
      d.audit.unshift({ t: new Date(), user: 'system', action: 'Backup', target: '', detail: 'Manual backup started by ' + user.email, ip: '' });
    });
    toast('Backup completed.', 'ok');
  };

  return (
    <>
      <PageHead title="Settings" sub="Storage, backup and security for the whole system." />
      <div className="stack">
        <form className="card" onSubmit={saveStorage} key={`${settings.storageMode}-${settings.capacityGB}`}>
          <div className="card-h"><h2>Storage</h2><span className="hint">{bytes(usedKB)} used of {num(settings.capacityGB)} GB</span></div>
          <div className="card-b stack" style={{ gap: 16 }}>
            <div className="optcards">
              {MODES.map(([value, title, text]) => (
                <label className="optcard" key={value}>
                  <input type="radio" name="mode" value={value} defaultChecked={settings.storageMode === value} />
                  <span><strong>{title}</strong><span>{text}</span></span>
                </label>
              ))}
            </div>
            <div>
              <div className="meter" role="img" aria-label={`${pct.toFixed(1)}% of allocated storage used`}><i style={{ width: Math.min(100, pct).toFixed(2) + '%' }} /></div>
              <span className="hint">{pct < 0.1 ? 'Under 0.1' : pct.toFixed(1)}% of allocated space in use. See Reports › Storage utilisation for the breakdown.</span>
            </div>
            <div className="formgrid"><NumberField id="s_cap" name="capacityGB" label="Allocated capacity (GB)" value={settings.capacityGB} /></div>
          </div>
          <div className="card-f"><button className="btn btn-primary">Save storage settings</button></div>
        </form>

        <form className="card" onSubmit={saveBackup} key={`${backup.time}-${backup.keepDaily}-${backup.keepMonthly}`}>
          <div className="card-h">
            <h2>Backup and recovery</h2>
            {backup.lastStatus === 'Completed' && <StatusBadge status="Approved" label="Last backup completed" />}
          </div>
          <div className="card-b">
            <div className="formgrid">
              <div className="fld"><label htmlFor="s_bt">Automatic backup runs daily at</label><input id="s_bt" name="time" type="time" defaultValue={backup.time} /></div>
              <div className="fld"><label htmlFor="s_last">Last backup</label><input id="s_last" type="text" value={dtm(backup.last)} readOnly /></div>
              <NumberField id="s_kd" name="keepDaily" label="Keep daily backups for (days)" value={backup.keepDaily} />
              <NumberField id="s_km" name="keepMonthly" label="Keep monthly backups for (months)" value={backup.keepMonthly} />
            </div>
          </div>
          <div className="card-f">
            <button type="button" className="btn btn-light" onClick={backupNow}>Run backup now</button>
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
              </div>
            </div>
            <p className="hint" style={{ marginTop: 14 }}>All traffic uses HTTPS and files are encrypted at rest. These two are fixed and cannot be switched off here.</p>
          </div>
          <div className="card-f"><button className="btn btn-primary">Save security settings</button></div>
        </form>
      </div>
    </>
  );
}
