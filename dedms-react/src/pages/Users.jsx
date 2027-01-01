import { useCallback, useEffect, useState } from 'react';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { ActiveBadge, PageHead } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { api } from '../lib/api';
import { PERMS, ROLE, ROLES, deptOf, isOn } from '../lib/lookups';
import { downloadCsv } from '../lib/csv';
import { count, dmy, dtm } from '../lib/format';

export default function Users() {
  const db = useDB();
  const { user: me } = useSession();
  const toast = useToast();
  const [editing, setEditing] = useState(null);       // { item, isNew }
  const [deleting, setDeleting] = useState(null);
  const [leaving, setLeaving] = useState(null);       // { user, left }: what somebody who is to be deactivated leaves behind
  const [review, setReview] = useState(null);         // the access review, once it is opened
  const [recording, setRecording] = useState(false);
  const [handover, setHandover] = useState(null);     // { email, password }: a temporary password, shown once
  const [ownPassword, setOwnPassword] = useState(false);
  const [users, setUsers] = useState([]);
  const [perms, setPerms] = useState(null);

  const load = useCallback(async () => {
    try {
      const [people, matrix] = await Promise.all([api('/users'), api('/permissions')]);
      setUsers(people); setPerms(matrix);
    } catch (err) { toast(err.message, 'bad'); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  /** Sends one change, then shows the server's version of the list. Answers false if the server refused. */
  const change = async (path, method, body, done) => {
    try { done(await api(path, { method, body })); } catch (err) { toast(err.message, 'bad'); return false; }
    await load();
    return true;
  };

  const fields = (u) => [
    { key: 'name', label: 'Full name', required: true, value: u.name },
    { key: 'email', label: 'Email address (used to sign in)', type: 'email', required: true, value: u.email, placeholder: 'name@college-domain' },
    { key: 'role', label: 'Role', type: 'select', value: u.role || 'viewer', options: ROLES.map((r) => [r, ROLE[r]]) },
    { key: 'dept', label: 'Department access', type: 'select', value: u.dept || '', options: [['', 'All departments'], ...db.departments.filter(isOn).map((d) => [d.code, d.name])] },
    { key: 'mfa', label: 'Also ask for a one-time code sent to this email at sign-in (MFA)', type: 'check', value: u.mfa },
  ];

  const save = (v) => {
    const { item, isNew } = editing;
    return change(isNew ? '/users' : `/users/${item.id}`, isNew ? 'POST' : 'PATCH', v, (answer) => {
      toast(`${isNew ? 'Added' : 'Saved'} ${v.name}.`, 'ok');
      if (isNew) setHandover({ email: answer.user.email, password: answer.temporaryPassword });
    });
  };
  const toggle = (u) => change(`/users/${u.id}`, 'PATCH', { active: !u.active }, () => {
    toast(u.active ? `${u.name} can no longer sign in.` : `${u.name} can sign in again.`);
  });
  const askLeaving = async (u) => {
    try { setLeaving({ user: u, left: await api(`/users/${u.id}/leaving`) }); } catch (err) { toast(err.message, 'bad'); }
  };
  const openReview = async () => { try { setReview(await api('/users/review')); } catch (err) { toast(err.message, 'bad'); } };
  const reviewDue = review && (!review.last || Date.now() - new Date(review.last.at) > 182 * 864e5);
  const exportReview = () => downloadCsv('dedms-access-review.csv', ['Name', 'Email', 'Role', 'Department', 'Active', 'Created', 'Last sign-in', 'Uploads, 6 months', 'Approvals, 6 months', 'May do', 'To look at'],
    review.accounts.map((a) => [a.name, a.email, ROLE[a.role], a.dept || 'All', a.active ? 'yes' : 'no', dmy(a.created), a.lastLogin ? dtm(new Date(a.lastLogin)) : 'never', a.uploads, a.approvals, PERMS.filter(([p]) => a.may.includes(p)).map(([, label]) => label).join('; '), a.flags.join('; ')]));
  const resetPassword = (u) => change(`/users/${u.id}/reset-password`, 'POST', undefined, (answer) => {
    setHandover({ email: u.email, password: answer.temporaryPassword });
  });
  const changeOwnPassword = ({ current, next, again }) => {
    if (next !== again) { toast('The two new passwords are not the same.', 'bad'); return false; }
    return change('/auth/password', 'POST', { current, next }, () => toast('Your password is changed.', 'ok'));
  };
  const removeUser = (u) => change(`/users/${u.id}`, 'DELETE', undefined, () => toast(`${u.name} was deleted.`));
  const setPerm = (role, [perm, label], allowed) => change(`/permissions/${role}/${perm}`, 'PUT', { allowed }, () => {
    toast(`${ROLE[role]} ${allowed ? 'can now' : 'can no longer'}: ${label.toLowerCase()}.`);
  });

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
                {users.map((u) => (
                  <tr key={u.id}>
                    <td><strong>{u.name}</strong><span className="sub">{u.email}</span></td>
                    <td>{ROLE[u.role]}</td>
                    <td>{(deptOf(u.dept) || {}).name || 'All departments'}</td>
                    <td>{u.mfa ? 'On' : 'Off'}</td>
                    <td className="tnum">{u.lastLogin ? dtm(new Date(u.lastLogin)) : 'Never'}</td>
                    <td><ActiveBadge active={u.active} /></td>
                    <td>
                      <span className="rowacts">
                        <button type="button" className="btn btn-sm btn-light" onClick={() => setEditing({ item: u, isNew: false })}>Edit</button>
                        {u.id === me.id
                          ? <button type="button" className="btn btn-sm btn-light" onClick={() => setOwnPassword(true)}>Change password</button>
                          : <button type="button" className="btn btn-sm btn-light" onClick={() => resetPassword(u)}>Reset password</button>}
                        <button type="button" className="btn btn-sm btn-light" disabled={u.id === me.id}
                          title={u.id === me.id ? 'You cannot deactivate your own account' : undefined} onClick={() => (u.active ? askLeaving(u) : toggle(u))}>{u.active ? 'Deactivate' : 'Activate'}</button>
                        <button type="button" className="btn btn-sm btn-outline-danger" disabled={u.id === me.id} onClick={() => setDeleting(u)}>Delete</button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-h"><h2>Access review</h2>
            {review ? <span className="rowacts"><button type="button" className="btn btn-sm btn-light" onClick={exportReview}><Icon name="download" />Export CSV</button><button type="button" className="btn btn-sm btn-primary" onClick={() => setRecording(true)}>Record this review</button></span>
              : <button type="button" className="btn btn-sm btn-light" onClick={openReview}>Open</button>}</div>
          {!review && <div className="card-b"><p className="hint">Twice a year: does everybody who has an account still need it, and may they do no more than their work needs?</p></div>}
          {review && (
            <>
              <div className="card-b"><p className="hint">{review.last ? `Last done on ${dmy(review.last.at)} by ${review.last.by}: ${review.last.detail}` : 'Never done yet.'}{reviewDue && ' It is due.'}</p></div>
              <div className="tablewrap">
                <table className="tbl">
                  <thead><tr><th>Account</th><th>Role</th><th>Last sign-in</th><th className="num">Uploads, 6 months</th><th className="num">Approvals, 6 months</th><th>To look at</th></tr></thead>
                  <tbody>
                    {review.accounts.map((a) => (
                      <tr key={a.id}>
                        <td><strong>{a.name}</strong><span className="sub">{a.email}{!a.active && ' · deactivated'}</span></td>
                        <td>{ROLE[a.role]}<span className="sub">{(deptOf(a.dept) || {}).name || 'All departments'}</span></td>
                        <td className="tnum">{a.lastLogin ? dtm(new Date(a.lastLogin)) : 'Never'}</td><td className="num">{a.uploads}</td><td className="num">{a.approvals}</td>
                        <td>{a.flags.map((f) => <span key={f} className="badge badge-warn badge-plain">{f}</span>)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="card">
          <div className="card-h"><h2>Role permissions</h2><span className="hint">The server applies changes at once; people who are signed in see them on the next page they open.</span></div>
          <div className="tablewrap">
            <table className="tbl">
              <thead><tr><th>Permission</th>{ROLES.map((r) => <th key={r} className="c">{ROLE[r]}</th>)}</tr></thead>
              <tbody>
                {PERMS.map((p) => (
                  <tr key={p[0]}>
                    <td>{p[1]}</td>
                    {ROLES.map((r) => (
                      <td key={r} className="c">
                        <input type="checkbox" aria-label={`${ROLE[r]}: ${p[1]}`} checked={Boolean(perms && perms[r][p[0]])}
                          disabled={!perms || r === 'super'} onChange={(e) => setPerm(r, p, e.target.checked)} />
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
          intro={editing.isNew ? 'The person signs in with this email address. You get a temporary password to pass on; they choose their own at first sign-in.' : undefined}
          submit={editing.isNew ? 'Add user' : 'Save changes'} onSubmit={save} onClose={() => setEditing(null)} />
      )}
      {leaving && (
        <FormModal title={`Deactivate ${leaving.user.name}?`} submit="Deactivate" danger onClose={() => setLeaving(null)} onSubmit={() => toggle(leaving.user)}
          intro={[`${leaving.user.email} is signed out at once and cannot sign in again. What this person did stays in the audit log and on the documents.`,
            leaving.left.waiting > 0 && `${count(leaving.left.waiting, 'upload')} of theirs still wait for approval: anybody who may approve can decide.`,
            leaving.left.rejected > 0 && `${count(leaving.left.rejected, 'upload')} of theirs were rejected: somebody else has to scan them again.`,
            leaving.left.approvers === 0 && 'NOBODY ELSE CAN APPROVE. Give another person an account first.',
            leaving.left.alerts && 'The system sends its alerts to this address. Choose another one in Settings.'].filter(Boolean).join(' ')} />
      )}
      {recording && (
        <FormModal title="Record this review" submit="Record" onClose={() => setRecording(false)} fields={[{ key: 'note', label: 'What was decided', type: 'textarea', required: true, placeholder: 'e.g. Two accounts deactivated, the rest still needed' }]}
          onSubmit={async (v) => { const ok = await change('/users/review', 'POST', v, () => toast('The review is recorded in the audit log.', 'ok')); if (ok) openReview(); return ok; }} />
      )}
      {deleting && (
        <FormModal title={`Delete ${deleting.name}?`} intro={`${deleting.email} can no longer sign in. The audit log keeps what this person did. An account that has uploaded or approved documents cannot be deleted, only deactivated.`}
          submit="Delete user" danger onSubmit={() => removeUser(deleting)} onClose={() => setDeleting(null)} />
      )}
      {ownPassword && (
        <FormModal title="Change your password" intro="You stay signed in here. Every other browser that uses your account is signed out."
          fields={[{ key: 'current', label: 'Current password', type: 'password', required: true, autoComplete: 'current-password' },
            { key: 'next', label: 'New password', type: 'password', required: true, autoComplete: 'new-password' },
            { key: 'again', label: 'New password again', type: 'password', required: true, autoComplete: 'new-password' }]}
          submit="Change password" onSubmit={changeOwnPassword} onClose={() => setOwnPassword(false)} />
      )}
      {handover && (
        <FormModal title="Temporary password" intro={`Pass this on to ${handover.email}. It is shown only now, and must be changed at first sign-in.`}
          fields={[{ key: 'password', label: 'Temporary password', value: handover.password, readonly: true }]}
          submit="Done" onSubmit={() => {}} onClose={() => setHandover(null)} />
      )}
    </>
  );
}
