/* The real pages, drawn in a simulated browser with a made-up server behind them. Vite turns the JSX into code, as in the build. */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const NAMES = ['window', 'document', 'FormData', 'Event', 'HTMLElement'];
let missing = '';                                      // the page whose code the server no longer has
const vite = await createServer({
  server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true },
  plugins: [{ name: 'missing', enforce: 'pre', load(id) { if (missing && id.endsWith(missing)) throw new Error('Failed to fetch dynamically imported module'); } }],
});
after(() => vite.close());

const PERMS = ['search', 'download', 'print', 'upload', 'editmeta', 'approve', 'override', 'wide', 'reports', 'masters', 'users', 'audit', 'delete', 'storage'];
const account = (role, perms, more) => ({ id: 1, name: 'Asha Rao', email: 'asha@college.example', role, dept: '', permissions: Object.fromEntries(PERMS.map((p) => [p, perms.includes(p)])), mustChangePassword: false, ...more });
const boss = account('super', PERMS);
const viewer = account('viewer', ['search', 'download']);
const USN = '1BM20/CS#1';                              // accepted by hand once; such an address must not fall apart
const DOC = { id: 'DOC-000001', type: 'GC', name: 'Deepa Shetty', usn: USN, title: '', dept: 'CS', prog: 'UG', batch: 2020, sem: 6, ay: '2022-23', extra: {}, pages: 2, fmt: 'PDF', sizeKB: 12, conf: 95,
  xcheck: 'Verified', status: 'Approved', uploaded: '2026-01-05T10:00:00.000Z', by: 'Staff', approvedBy: 'Coe', approvedAt: '2026-01-06T10:00:00.000Z', rejectReason: '', text: 'GRADE CARD', version: 'v1', student: null, versions: [], activity: [] };
const field = (key, label, type, scope, source = '') => ({ key, label, type, scope, source, required: false, searchable: true, core: true, active: true });
const SERVER = {
  '/masters': { departments: [{ code: 'CS', short: 'CSE', name: 'Computer Science', active: true }], programs: [{ code: 'UG', short: 'UG', name: 'Undergraduate', sems: 8, active: true }],
    docTypes: [{ code: 'GC', name: 'Grade Card', link: 'student', active: true }, { code: 'CIR', name: 'Examination Circular', link: 'wide', active: true }],
    metaFields: [field('name', 'Student name', 'text', 'student'), field('usn', 'USN', 'text', 'student'), field('dept', 'Department', 'list', 'all', 'departments')] },
  '/settings': { security: { minLen: 10, mixed: true, expiryDays: 90, lockout: 5, lockMinutes: 15, mfa: 'super', sessionMin: 20, selfApproval: false }, storage: { mode: 'onprem', capacityGB: 500 }, backup: { time: '23:00', keepDaily: 30, keepMonthly: 12 }, alerts: { email: '', diskGB: 10 }, lastBackup: null, usedKB: 12 },
  '/status': { mail: false, signals: [{ id: 'backup', name: 'Backup', text: 'The last backup failed: disk gone' }, { id: 'disk', name: 'Disk space', text: '' }], recent: [{ at: '2026-01-05T10:00:00.000Z', action: 'Alert over', detail: 'Reading service' }] },
  '/documents': { total: 1, page: 1, size: 15, documents: [DOC] }, '/documents/students': { total: 1, page: 1, size: 15, students: [{ usn: USN, name: 'Deepa Shetty', dept: 'CS', batch: 2020, docs: 1, register: null, gradeCards: [6] }] },
  '/documents/facets': { batches: [2020], years: ['2022-23'] }, '/documents/similar': { documents: [] }, '/documents/DOC-000001': DOC,
  '/dashboard': { groups: [{ status: 'Approved', dept: 'CS', prog: 'UG', batch: 2020, type: 'GC', n: 1, pages: 2, sizeKB: 12, conf: 95 }], years: [{ ay: '2022-23', n: 1 }, { ay: '', n: 2 }], last30: 1, prev30: 0, oldestPending: null, usedKB: 12, recent: [DOC], capacityGB: 500, alerts: [{ text: 'The last backup failed', to: '/settings' }] },
  '/reports': { groups: [], students: {}, users: [] }, '/users': [{ ...boss, active: true, mfa: false, lastLogin: null }], '/permissions': { admin: {}, viewer: {}, super: {} }, '/audit': { total: 0, entries: [] }, '/audit/actions': [],
  '/assistant': { ready: true, message: '', waiting: 0 }, '/read/health': { ok: true }, '/students': { total: 0, students: [] },
};

/** Opens the portal at an address, as `user` (null: signed out). Returns the page, what was asked of the server, and what React complained about. */
async function open(t, hash, user, over = {}) {
  const dom = new JSDOM('<!DOCTYPE html><div id="root"></div>', { url: `http://portal.example/#${hash}`, pretendToBeVisual: true });
  dom.window.scrollTo = () => {};
  dom.window.HTMLDialogElement.prototype.showModal = function open() { this.setAttribute('open', ''); };
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const before = NAMES.map((n) => globalThis[n]);
  NAMES.forEach((n) => { globalThis[n] = dom.window[n]; });
  const asked = [];
  const complaints = [];
  const error = t.mock.method(console, 'error', (...args) => { complaints.push(args.map(String).join(' ')); });
  globalThis.fetch = async (url) => {
    asked.push(url);
    const path = url.slice(4).split('?')[0];
    if (path === '/me' && !('/me' in over)) return user ? Response.json({ user }) : Response.json({ error: 'Sign in' }, { status: 401 });
    const answer = path in over ? await over[path] : SERVER[path];
    if (answer instanceof Response) return answer.clone();
    return answer ? Response.json(answer) : Response.json({ error: `Not found: ${path}` }, { status: 404 });
  };
  vite.moduleGraph.invalidateAll();                    // the store and the router start afresh
  const [{ default: App }, { createRoot }, { createElement }] = await Promise.all([vite.ssrLoadModule('/src/App.jsx'), import('react-dom/client'), import('react')]);
  const root = createRoot(document.getElementById('root'));
  root.render(createElement(App));
  const { document: page } = dom.window;
  const until = async (test, what) => {
    for (let i = 0; i < 500; i += 1) { if (test()) return; await new Promise((ok) => { setTimeout(ok, 10); }); }
    assert.fail(`${what}. The page says: ${page.body.textContent.slice(0, 300)}`);
  };
  t.after(async () => { root.unmount(); await new Promise((ok) => { setTimeout(ok, 20); }); error.mock.restore(); dom.window.close(); NAMES.forEach((n, i) => { globalThis[n] = before[i]; }); });
  return { page, asked, complaints, until, go: (h) => { dom.window.location.hash = h; }, at: () => dom.window.location.hash, title: () => (page.querySelector('h1') || {}).textContent,
    says: (words) => until(() => page.body.textContent.includes(words), `"${words}" never came`) };
}

test('while the server has not answered, the page says that it is loading and is not blank', async (t) => {
  let answer;
  const s = await open(t, '/search', null, { '/me': new Promise((ok) => { answer = ok; }) });
  await s.says('Loading');
  assert.ok(s.page.querySelector('[role=status]'));
  answer({ user: viewer });
  await s.until(() => s.title() === 'Search documents', 'the search page never came');
});

test('a visitor who is not signed in gets the sign-in page, whatever the address', async (t) => {
  const s = await open(t, '/settings', null);
  await s.until(() => s.page.querySelector('#l_email'), 'no sign-in form');
  assert.equal(s.at(), '#/login');
  assert.deepEqual(s.asked, ['/api/me']);
});

test('a temporary password has to be changed first, and nothing else is asked of the server', async (t) => {
  const s = await open(t, '/dashboard', { ...boss, mustChangePassword: true });
  await s.says('Your password is temporary');
  assert.deepEqual(s.asked, ['/api/me']);
});

test('every page opens, without a complaint from React', { timeout: 60000 }, async (t) => {
  const s = await open(t, '/', boss);
  const PAGES = { '/dashboard': 'Dashboard', '/search?kw=deepa': 'Search documents', '/search?view=students': 'Search documents', '/assistant': 'Assistant', '/doc/DOC-000001': 'Grade Card · Semester 6', [`/student/${encodeURIComponent(USN)}`]: 'Deepa Shetty',
    '/upload': 'Upload', '/approvals': 'Approvals', '/reports': 'Reports', '/masters': 'Masters', '/users': 'Users', '/audit': 'Audit', '/settings': 'Settings' };
  for (const [hash, title] of Object.entries(PAGES)) {
    s.go(hash);
    await s.until(() => s.at() === `#${hash}` && (s.title() || '').startsWith(title), `${hash} did not open`);
  }
  s.go('/dashboard');
  await s.says('Documents by academic year');
  assert.match(s.page.body.textContent, /2022-231No year2/);
  assert.match(s.page.querySelector('[role=alert]').textContent, /The last backup failed/);
  assert.deepEqual(s.complaints, []);
});

test('when the session ends, the page waits under a sign-in form and then goes on', async (t) => {
  const over = { '/documents/facets': Response.json({ error: 'Sign in to continue' }, { status: 401 }), '/auth/login': { step: 'done', user: viewer } };
  const s = await open(t, '/search', viewer, over);
  await s.says('Your session has ended');
  assert.equal(s.at(), '#/search');
  assert.ok(s.page.querySelector('#root .navlink'));                                          // the page is still there
  over['/documents/facets'] = SERVER['/documents/facets'];
  s.page.querySelector('dialog form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await s.until(() => !s.page.querySelector('dialog'), 'the sign-in form stayed');
  await s.until(() => [...s.page.querySelectorAll('option')].some((o) => o.value === '2020'), 'what was asked for did not come');
});

test('the menu and the addresses give an account only what it may do', async (t) => {
  const s = await open(t, '/users', viewer);
  await s.until(() => s.title() === 'Search documents', 'not sent to its first page');
  assert.deepEqual([...s.page.querySelectorAll('.navlink')].map((a) => a.textContent), ['Search', 'Assistant']);
  assert.ok(!s.asked.some((url) => /users|permissions|settings/.test(url)), s.asked.join());
  s.go('/doc/DOC-000001');
  await s.says('Open PDF');
  assert.ok(s.page.querySelector('a[href="/api/documents/DOC-000001/file?open"]'));
  assert.equal([...s.page.querySelectorAll('button')].find((b) => b.textContent === 'Print').disabled, true);
});

test('odd characters in a document ID or a USN stay inside the address', async (t) => {
  const odd = { ...DOC, id: 'a/b?c#d' };
  const at = '/documents/a%2Fb%3Fc%23d';
  const s = await open(t, '/doc/a%2Fb%3Fc%23d', boss, { [at]: odd });
  await s.says('Open student file');
  assert.equal(s.page.querySelector('img.pg').getAttribute('src'), `/api${at}/pages/1`);
  assert.equal(s.page.querySelector('a[download]').getAttribute('href'), `/api${at}/file`);
  const link = `#/student/${encodeURIComponent(USN)}`;
  assert.ok(s.page.querySelector(`a[href="${link}"]`), 'link to the student');
  [...s.page.querySelectorAll('button')].find((b) => b.textContent === 'Archive').click();
  await s.until(() => s.page.querySelector('dialog, [role=dialog], .modal'), 'no dialog');
  s.go('/search?view=students');
  await s.until(() => s.page.querySelector('tbody tr'), 'no students');
  assert.ok(s.page.querySelector(`a[href="${link}"]`), 'link in the list of students');
  s.page.querySelector('tbody tr').click();
  await s.until(() => s.at() === link, 'a click on the row went elsewhere');
  await s.until(() => s.asked.includes(`/api/students/${encodeURIComponent(USN)}`), 'the student was not asked for');
});

test('a page whose code is gone, after an update of the portal, says so and the menu still works', async (t) => {
  missing = 'pages/Settings.jsx';
  t.after(() => { missing = ''; });
  const s = await open(t, '/search', boss);
  await s.until(() => s.title() === 'Search documents', 'the search page never came');
  s.go('/settings');
  await s.says('Load the portal again');
  s.go('/reports');
  await s.until(() => (s.title() || '').startsWith('Reports'), 'the menu no longer works');
});

test('the report of missing documents asks for the batch, shows every student, and can be saved and printed', async (t) => {
  const over = { '/reports/missing': { due: 13, students: [{ usn: '1BM22CS001', name: 'Irfan Pai', dept: 'CS' }, { usn: '1BM22CS012', name: 'Irfan Acharya', dept: 'CS' }] } };
  const s = await open(t, '/reports', boss, over);
  await s.says('Missing documents');
  [...s.page.querySelectorAll('.tab')].find((b) => b.textContent === 'Missing documents').click();
  await s.says('Year of admission');
  assert.ok(!s.asked.some((url) => url.includes('/reports/missing')), 'asked before a batch was given');
  s.go('/reports?tab=missing&dept=CS&batch=2022&sem=5&type=GC');
  await s.says('2 of 13 students');
  assert.ok(s.asked.includes('/api/reports/missing?dept=CS&batch=2022&sem=5&type=GC'));
  assert.match(s.page.querySelector('.tabpanel').textContent, /Computer Science.*2022.*semester 5 Grade Card/);
  assert.deepEqual([...s.page.querySelectorAll('tbody tr')].map((r) => r.children[0].textContent), ['1BM22CS001', '1BM22CS012']);
  for (const name of ['Print', 'Export CSV']) assert.ok([...s.page.querySelectorAll('button')].some((b) => b.textContent === name), name);
  assert.deepEqual(s.complaints, []);
});

test('a marked document says why, and is approved only after it was opened, by somebody who may', async (t) => {
  const marked = { ...DOC, status: 'Pending', xcheck: 'Failed a check', approvedBy: null, check: 'Name on the document is “A”; the register has “B”. Reason: middle name' };
  const clerk = account('admin', ['search', 'upload', 'approve']);
  const over = { '/documents': { total: 1, page: 1, size: 25, documents: [marked] }, '/documents/DOC-000001': marked };
  const s = await open(t, '/approvals', clerk, over);
  await s.says('Failed a check');
  const button = (text) => [...s.page.querySelectorAll('button')].find((b) => b.textContent === text);
  assert.ok(!button('Approve'), 'Approve in the list');
  s.go('/doc/DOC-000001');
  await s.says('Reason: middle name');
  await s.says('Super Administrator');
  assert.equal(button('Approve').disabled, true);
});

test('the rules for a new password are on the form', async (t) => {
  const s = await open(t, '/', { ...boss, mustChangePassword: true, passwordRules: 'At least 10 characters' });
  await s.says('At least 10 characters');
});

test('quick find with a whole USN opens that student, and anything else the search', async (t) => {
  const s = await open(t, '/search', viewer);
  await s.until(() => s.page.querySelector('form.quick'), 'no quick find');
  const find = (text) => { s.page.querySelector('.quick input').value = text; s.page.querySelector('form.quick').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); };
  find(' 1bm21cs019 ');
  await s.until(() => s.at() === '#/student/1BM21CS019', 'the student did not open');
  find('1BM21CS');
  await s.until(() => s.at() === '#/search?kw=1BM21CS', 'the search did not open');
});

test('a register file is shown before it is saved, and an import can be taken back', async (t) => {
  const answer = { added: 2, updated: 1, unchanged: 4, skipped: 1, problems: [{ line: 5, reason: '"X" is not a valid USN' }], doubtful: [], changes: [{ line: 3, usn: '1BM20CS001', what: 'name "Asha" → "Asha Rao"' }], ignored: ['remarks'], total: 7 };
  const over = { '/students/import': answer, '/students/imports/last': { last: null } };
  const s = await open(t, '/masters?tab=students', boss, over);
  await s.says('Import CSV');
  const button = (words) => [...s.page.querySelectorAll('button')].find((b) => b.textContent.startsWith(words));
  const input = s.page.querySelector('input[type=file]');
  Object.defineProperty(input, 'files', { value: [new window.File(['usn'], 'students.csv')] });
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
  await s.says('Nothing is saved yet. students.csv: 2 students to add, 1 to change, 4 already the same, 1 cannot be imported.');
  assert.match(s.page.body.textContent, /Line 5: "X" is not a valid USN.*Line 3: 1BM20CS001: name "Asha" → "Asha Rao".*not used: remarks/);
  assert.deepEqual(s.asked.filter((u) => u.includes('/import') && !u.includes('last')), ['/api/students/import?preview=1']);
  assert.equal(button('Take back'), undefined);
  over['/students/imports/last'] = { last: { id: 3, at: '2027-01-01T10:00:00.000Z', by: 'Asha Rao', added: 2, updated: 1 } };
  button('Import 3 students').click();
  await s.until(() => button('Take back'), 'the import cannot be taken back');
  assert.equal(s.asked.filter((u) => u.endsWith('/students/import')).length, 1);
  assert.equal(button('Import 3'), undefined);
  button('Take back').click();
  await s.says('2 students it added will be removed');
  await s.until(() => !s.page.querySelector('.toast'), 'the message stayed');      // its timer must not outlive the page
});

test('a newer version: the upload says what it replaces, the approver sees it, and the old one leads to it', async (t) => {
  const meta = { type: 'GC', name: 'Deepa Shetty', usn: '1BM20CS001', dept: 'CS', sem: 6 };
  const copy = { student: null, ok: false, checks: [{ id: 'copy', ok: false, text: 'This grade card is already in the repository', doc: 'DOC-000001' }] };
  const pending = { ...DOC, id: 'DOC-000002', status: 'Pending', replaces: 'DOC-000001', replaceReason: 'Revaluation', versions: [{ id: 'DOC-000002', status: 'Pending', uploaded: DOC.uploaded, reason: 'Revaluation', current: false }, { id: 'DOC-000001', status: 'Approved', uploaded: DOC.uploaded, reason: '', current: true }] };
  const over = { '/read': { fields: meta, sources: {}, confidence: 95 }, '/documents/check': copy, '/read/page': { page: '' },
    '/documents': { total: 1, page: 1, size: 25, documents: [pending] }, '/documents/DOC-000002': pending, '/documents/DOC-000001': { ...DOC, status: 'Archived', replacedBy: 'DOC-000002' } };
  const s = await open(t, '/upload', boss, over);
  const button = (words) => [...s.page.querySelectorAll('button')].find((b) => b.textContent === words);
  await s.says('Drag and drop');
  const input = s.page.querySelector('#filepick');
  Object.defineProperty(input, 'files', { value: [new window.File(['x'], 'card.pdf')] });
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
  await s.until(() => button('It replaces the older one'), 'no way to say that it is a newer version');
  assert.equal(button('Accept as correct'), undefined);                                       // that would file a second copy
  button('It replaces the older one').click();
  await s.says('Why is there a newer one?');
  over['/documents/check'] = { student: null, ok: true, checks: [{ id: 'copy', ok: true, text: 'No copy of it in the repository yet' }] };
  s.page.querySelector('#f_why').value = 'Revaluation';
  s.page.querySelector('.modal form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await s.says('It will replace DOC-000001: Revaluation');
  await s.says('1 ready');
  [...s.page.querySelectorAll('button')].find((b) => b.textContent === 'Clear all').click();

  s.go('/approvals');
  await s.says('Replaces DOC-000001');
  assert.equal(button('Approve'), undefined);                                                 // only after opening it
  s.go('/doc/DOC-000002');
  await s.says('When approved, it replaces DOC-000001: Revaluation');
  await s.says('DOC-000001 · current');
  s.go('/doc/DOC-000001');
  await s.says('This is an older version.');
  assert.equal(button('Edit metadata'), undefined);
});

test('what is past its time is listed, and deleted only with a reason', async (t) => {
  const over = { '/documents/expired': [{ type: 'GC', years: 10, n: 3, oldest: '2010-01-05T10:00:00.000Z' }] };
  const s = await open(t, '/reports?tab=retention', boss, over);
  await s.says('Past their time');
  [...s.page.querySelectorAll('button')].find((b) => b.textContent === 'Delete 3').click();
  await s.says('Every Grade Card uploaded more than 10 years ago');
  assert.ok(s.page.querySelector('.modal textarea[required]'));
  s.go('/reports');
  await s.says('Department-wise');
});

test('Settings shows what is in order, what is not, and that nobody can be emailed', async (t) => {
  const s = await open(t, '/settings', boss);
  await s.says('The last backup failed: disk gone');
  const text = s.page.body.textContent;
  for (const words of ['1 to look at', 'Disk space: in order', 'Over: Reading service', 'No mail server is set up']) assert.ok(text.includes(words), words);
  assert.deepEqual(s.complaints, []);
});

test('deactivating somebody first says what they leave behind; the review lists who to look at', async (t) => {
  const other = { ...viewer, id: 2, name: 'Old Hand', email: 'old@college.example', active: true, lastLogin: null };
  const s = await open(t, '/users', boss, { '/users': [{ ...boss, active: true }, other], '/users/2/leaving': { waiting: 3, rejected: 0, approvers: 0, alerts: true },
    '/users/review': { last: null, accounts: [{ ...other, may: ['search'], created: '2025-01-01T00:00:00.000Z', uploads: 0, approvals: 0, flags: ['Never signed in'] }] } });
  await s.says('Old Hand');
  const press = (words) => [...s.page.querySelectorAll('button')].filter((b) => b.textContent === words && !b.disabled).at(-1).click();
  press('Deactivate');
  await s.says('3 uploads of theirs still wait');
  assert.match(s.page.body.textContent, /NOBODY ELSE CAN APPROVE.*Choose another one in Settings/);
  press('Cancel');
  press('Open');
  await s.says('Never signed in');
  assert.match(s.page.body.textContent, /Never done yet\. It is due\./);
  assert.deepEqual(s.complaints, []);
});

test('the code of a printed copy is compared with the scan on file', async (t) => {
  const s = await open(t, '/doc/DOC-000001?check=0123456789abcdef', viewer, { '/documents/DOC-000001': { ...DOC, code: '0123456789abcdef' } });
  await s.says('The code on the paper belongs to this scan');
  s.go('/doc/DOC-000001?check=ffffffffffffffff');
  await s.says('does not belong to this scan');
});

test('whoever opens an address signed out gets there after signing in, but not to what the person before them had open', async (t) => {
  let me = null;
  const over = { get '/me'() { return me ? { user: me } : Response.json({ error: 'Sign in' }, { status: 401 }); }, get '/auth/login'() { me = boss; return { step: 'done', user: boss }; }, get '/auth/logout'() { me = null; return { ok: true }; } };
  const s = await open(t, '/doc/DOC-000001?check=abc', null, over);
  const signIn = async () => {
    await s.until(() => s.page.querySelector('#l_email'), 'no sign-in form');
    s.page.querySelector('#l_email').value = 'asha@college.example';
    s.page.querySelector('input[type=password]').value = 'Correct-Horse-9';
    s.page.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  };
  await signIn();
  await s.says('does not belong to this scan');
  [...s.page.querySelectorAll('button')].find((b) => b.textContent === 'Sign out').click();
  await signIn();
  await s.until(() => s.at() === '#/dashboard', 'the next person was sent to the last page of the one before');
});

test('a semester is expected only once it is over, as on the server', async () => {
  const { semestersDue } = await vite.ssrLoadModule('/src/lib/students.js');
  assert.deepEqual(['2024-08-15', '2025-01-15', '2025-02-15', '2025-08-15', '2027-01-15', '2027-07-15', '2035-01-15'].map((at) => semestersDue({ prog: 'UG', batch: 2024 }, new Date(at))), [0, 0, 1, 2, 4, 5, 8]);
});

test('a program of ten semesters can be searched and reported in all of them', async (t) => {
  const masters = { ...SERVER['/masters'], programs: [{ code: 'BAR', short: 'B.Arch', name: 'Architecture', sems: 10, active: true }] };
  const s = await open(t, '/search', boss, { '/masters': masters });
  await s.until(() => s.page.querySelector('#q_sem option[value="10"]'), 'semester 10 cannot be chosen in the search');
  s.go('/reports?tab=missing');
  await s.until(() => s.page.querySelectorAll('select[name=sem] option').length === 11, 'semester 10 cannot be chosen in the report');
});

test('a scanner that types the square of a printed copy into quick find opens its document', async (t) => {
  const s = await open(t, '/search', viewer);
  await s.until(() => s.page.querySelector('input[name=kw]'), 'no quick find');
  s.page.querySelector('.quick input').value = 'https://dedms.example/#/doc/DOC-000001?check=0123456789abcdef';
  s.page.querySelector('.quick').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await s.until(() => s.at() === '#/doc/DOC-000001?check=0123456789abcdef', 'the document did not open');
});

test('files can be chosen with the keyboard', async (t) => {
  const s = await open(t, '/upload', boss);
  await s.until(() => s.page.querySelector('#filepick'), 'no upload page');
  for (const id of ['filepick', 'folderpick']) assert.equal(s.page.getElementById(id).hidden, false, id);
});

test('decades of batches do not overrun the chart: the oldest stand together', async (t) => {
  const groups = Array.from({ length: 29 }, (_, i) => ({ status: 'Approved', dept: 'CS', prog: 'UG', batch: 1998 + i, type: 'GC', n: 2, pages: 2, sizeKB: 12, conf: 95 }));
  const s = await open(t, '/dashboard', boss, { '/dashboard': { ...SERVER['/dashboard'], groups } });
  await s.until(() => s.page.querySelector('.colsx'), 'no chart');
  const labels = [...s.page.querySelectorAll('.colsx span')].map((x) => x.textContent);
  assert.deepEqual([labels.length, labels[0], labels[1], labels.at(-1)], [13, 'Earlier', '2015', '2026']);
  assert.equal(s.page.querySelector('.col-v').textContent, '34');
});

test('everyone changes their own password at the top of the page and stays signed in', async (t) => {
  const s = await open(t, '/search', viewer, { '/auth/password': { ok: true } });
  const button = () => [...s.page.querySelectorAll('.hdr button')].find((b) => b.textContent === 'Change password');
  await s.until(() => s.title() === 'Search documents' && button(), 'no button at the top');
  button().click();
  await s.until(() => s.page.querySelector('#f_again'), 'no dialog');
  const send = (next, again) => {
    for (const [key, value] of Object.entries({ current: 'old one ', next, again })) s.page.querySelector(`#f_${key}`).value = value;
    s.page.querySelector('.modal form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  };
  send('New-Password-27', 'New-Password-28');
  await s.says('not the same');
  assert.ok(!s.asked.includes('/api/auth/password') && s.page.querySelector('.modal'));
  await s.until(() => !s.page.querySelector('.modal button.btn-primary').disabled, 'the dialog stays busy');
  send('New-Password-27', 'New-Password-27');
  await s.until(() => !s.page.querySelector('.modal'), 'the dialog stays open');
  assert.ok(s.asked.includes('/api/auth/password'));
  assert.equal(s.title(), 'Search documents');
  await s.until(() => !s.page.querySelector('.toast'), 'the message stayed');      // its timer must not outlive the page
});

test('a reset is offered for others, never for the own account', async (t) => {
  const s = await open(t, '/users', boss, { '/users': [{ ...boss, active: true }, { ...viewer, id: 2, name: 'Ravi Kumar', email: 'ravi@college.example', active: true }] });
  const reset = (name) => [...[...s.page.querySelectorAll('tbody tr')].find((r) => r.textContent.includes(name)).querySelectorAll('button')].find((b) => b.textContent === 'Reset password');
  await s.says('ravi@college.example');
  assert.deepEqual([reset('Asha Rao').disabled, reset('Ravi Kumar').disabled], [true, false]);
});
