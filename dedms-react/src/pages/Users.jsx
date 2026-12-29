import { useState } from 'react';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { ActiveBadge, PageHead } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { adminChange } from '../store/actions';
import { PERMS, ROLE, ROLES, deptOf, isOn } from '../lib/lookups';
import { dtm } from '../lib/format';

export default function Users() {
  const db = useDB();
  const { user: me } = useSession();
  const toast = useToast();
  const [editing, setEditing] = useState(null);       // { item, isNew }

  const fields = (u) => [
    { key: 'name', label: 'Full name', required: true, value: u.name },
    { key: 'email', label: 'Email address (used to sign in)', type: 'email', required: true, value: u.email, placeholder: 'name@college-domain' },
    { key: 'role', label: 'Role', type: 'select', value: u.role || 'viewer', options: ROLES.map((r) => [r, ROLE[r]]) },
    { key: 'dept', label: 'Department access', type: 'select', value: u.dept || '', options: [['', 'All departments'], ...db.departments.filter(isOn).map((d) => [d.code, d.name])] },
    { key: 'mfa', label: 'Also ask for a one-time code sent to this email at sign-in (MFA)', type: 'check', value: u.mfa },
  ];

  const save = (v) => {
    const { item, isNew } = editing;
    const email = v.email.toLowerCase();
    if (db.users.some((y) => y !== item && y.email.toLowerCase() === email)) {
      toast(`${email} already has an account.`, 'bad');
      return false;
    }
    adminChange(me.id, 'User change', `${isNew ? 'Created' : 'Edited'} user ${email} (${ROLE[v.role]})`, (d) => {
      Object.assign(item, { name: v.name, email, role: v.role, dept: v.dept, mfa: v.mfa });
      if (isNew) { Object.assign(item, { id: 'u' + (d.users.length + 1), active: true, lastLogin: null }); d.users.push(item); }
    });
    toast(`${isNew ? 'Added' : 'Saved'} ${v.name}.`, 'ok');
    return true;
  };
  const toggle = (u) => {
    adminChange(me.id, 'User change', `${u.active ? 'Deactivated' : 'Activated'} ${u.email}`, () => { u.active = !u.active; });
    toast(u.active ? `${u.name} can sign in again.` : `${u.name} can no longer sign in.`);
  };
  const resetPassword = (u) => {
    adminChange(me.id, 'User change', `Password reset link issued for ${u.email}`, () => {});
    toast(`Password reset link issued for ${u.email}. The prototype does not send email.`);
  };
  const setPerm = (role, [perm, label], allowed) => {
    adminChange(me.id, 'Permission change', `${ROLE[role]}: ${label} ${allowed ? 'allowed' : 'removed'}`, (d) => { d.perms[role][perm] = allowed; });
    toast(`${ROLE[role]} ${allowed ? 'can now' : 'can no longer'}: ${label.toLowerCase()}.`);
  };

  return (
    <>
      <PageHead title="Users and permissions" sub="Create accounts by email address, set each person’s role and control what every role may do."
        actions={<button type="button" className="btn btn-primary" onClick={() => setEditing({ item: {}, isNew: true })}><Icon name="plus" />Add user</button>} />

      <div className="stack">
        <div className="card">
          <div className="tablewrap">
            <table className="tbl">
              <thead><tr><th>User</th><th>Role</th><th>Department access</th><th>MFA</th><th>Last sign-in</th><th>Status</th><th /></tr></thead>
              <tbody>
                {db.users.map((u) => (
                  <tr key={u.id}>
                    <td><strong>{u.name}</strong><span className="sub">{u.email}</span></td>
                    <td>{ROLE[u.role]}</td>
                    <td>{(deptOf(u.dept) || {}).name || 'All departments'}</td>
                    <td>{u.mfa ? 'On' : 'Off'}</td>
                    <td className="tnum">{u.lastLogin ? dtm(u.lastLogin) : 'Never'}</td>
                    <td><ActiveBadge active={u.active} /></td>
                    <td>
                      <span className="rowacts">
                        <button type="button" className="btn btn-sm btn-light" onClick={() => setEditing({ item: u, isNew: false })}>Edit</button>
                        <button type="button" className="btn btn-sm btn-light" onClick={() => resetPassword(u)}>Reset password</button>
                        <button type="button" className="btn btn-sm btn-light" disabled={u === me}
                          title={u === me ? 'You cannot deactivate your own account' : undefined} onClick={() => toggle(u)}>{u.active ? 'Deactivate' : 'Activate'}</button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-h"><h2>Role permissions</h2><span className="hint">Changes apply at once. Switch “View as” in the top bar to see the effect.</span></div>
          <div className="tablewrap">
            <table className="tbl">
              <thead><tr><th>Permission</th>{ROLES.map((r) => <th key={r} className="c">{ROLE[r]}</th>)}</tr></thead>
              <tbody>
                {PERMS.map((p) => (
                  <tr key={p[0]}>
                    <td>{p[1]}</td>
                    {ROLES.map((r) => (
                      <td key={r} className="c">
                        <input type="checkbox" aria-label={`${ROLE[r]}: ${p[1]}`} checked={Boolean(db.perms[r][p[0]])}
                          disabled={r === 'super'} onChange={(e) => setPerm(r, p, e.target.checked)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {editing && (
        <FormModal title={editing.isNew ? 'Add user' : 'Edit user · ' + editing.item.name} fields={fields(editing.item)}
          intro={editing.isNew ? 'The person signs in with this email address. An invitation with a link to set a password is sent to it.' : undefined}
          submit={editing.isNew ? 'Add user' : 'Save changes'} onSubmit={save} onClose={() => setEditing(null)} />
      )}
    </>
  );
}
