/* SAMPLE DATA ONLY.
   Every name, USN and document below is generated for the demo; none of it is a real record.
   In the real system this module is replaced by API calls (see src/store). */
export function createDB() {

  // Seeded generator, so the sample set is the same on every load.
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var rnd = mulberry32(1946);
  function int(lo, hi) { return lo + Math.floor(rnd() * (hi - lo + 1)); }
  function pick(a) { return a[Math.floor(rnd() * a.length)]; }
  function pad(n, w) { return String(n).padStart(w, '0'); }

  var NOW = new Date(), YEAR = NOW.getFullYear(), DAY = 864e5;
  function ago(days) {   // a working-hours timestamp `days` ago, never in the future
    var d = new Date(NOW.getTime() - days * DAY);
    d.setHours(int(9, 17), int(0, 59), int(0, 59), 0);
    return d > NOW ? new Date(NOW.getTime() - int(5, 90) * 60000) : d;
  }

  /* ── Masters ── */
  var departments = [
    {code: 'CS', short: 'CSE', name: 'Computer Science & Engineering', active: true},
    {code: 'IS', short: 'ISE', name: 'Information Science & Engineering', active: true},
    {code: 'EC', short: 'ECE', name: 'Electronics & Communication Engineering', active: true},
    {code: 'EE', short: 'EEE', name: 'Electrical & Electronics Engineering', active: true},
    {code: 'ME', short: 'ME', name: 'Mechanical Engineering', active: true},
    {code: 'CV', short: 'CV', name: 'Civil Engineering', active: true},
    {code: 'CH', short: 'CHE', name: 'Chemical Engineering', active: true},
    {code: 'BT', short: 'BT', name: 'Biotechnology', active: true}
  ];
  var programs = [
    {code: 'UG', short: 'UG', name: 'Undergraduate (B.E.)', sems: 8, active: true},
    {code: 'PG', short: 'PG', name: 'Postgraduate (M.Tech)', sems: 4, active: true},
    {code: 'PHD', short: 'Ph.D.', name: 'Doctoral (Ph.D.)', sems: 0, active: true}
  ];
  // link: student = one student's document · group = a department/batch document · wide = college-wide
  // samples: example scans of this type's layout, used to teach the reader what the format looks like
  var docTypes = [
    {code: 'PDC', name: 'Provisional Degree Certificate', link: 'student', samples: 6, active: true},
    {code: 'DC', name: 'Degree Certificate', link: 'student', samples: 6, active: true},
    {code: 'GC', name: 'Grade Card', link: 'student', samples: 12, active: true},
    {code: 'MC', name: 'Marks Card', link: 'student', samples: 8, active: true},
    {code: 'SR', name: 'Student Record', link: 'student', samples: 2, active: true},
    {code: 'RS', name: 'Semester Result Sheet', link: 'group', samples: 5, active: true},
    {code: 'CIR', name: 'Examination Circular', link: 'wide', samples: 4, active: true}
  ];
  // scope: student = student-linked types · general = non-student types · all = every type except college-wide
  // Mandatory for a student's document: student name, USN and department (branch). The rest is optional.
  var metaFields = [
    {key: 'name', label: 'Student name', type: 'text', scope: 'student', required: true, searchable: true, ocr: true, core: true, active: true},
    {key: 'usn', label: 'USN / Register number', type: 'text', scope: 'student', required: true, searchable: true, ocr: true, core: true, active: true},
    {key: 'title', label: 'Title / subject', type: 'text', scope: 'general', required: true, searchable: true, ocr: true, core: true, active: true},
    {key: 'dept', label: 'Department / Branch', type: 'list', source: 'departments', scope: 'all', required: true, searchable: true, ocr: true, core: true, active: true},
    {key: 'prog', label: 'Program', type: 'list', source: 'programs', scope: 'all', required: false, searchable: true, ocr: false, core: true, active: true},
    {key: 'batch', label: 'Batch (year of admission)', type: 'number', scope: 'all', required: false, searchable: true, ocr: false, core: true, active: true},
    {key: 'sem', label: 'Semester', type: 'number', scope: 'all', required: false, searchable: true, ocr: false, core: true, active: true},
    {key: 'ay', label: 'Academic year', type: 'text', scope: 'all', required: false, searchable: true, ocr: false, core: true, active: true},
    {key: 'folio', label: 'Register folio no.', type: 'text', scope: 'student', required: false, searchable: true, ocr: false, core: false, active: true}
  ];

  /* ── Users (sample accounts, one per role plus a few more) ──
     Accounts are identified by email address. The sample addresses use a made-up domain so they
     name no real mailbox; the live system uses college addresses. */
  var DOMAIN = 'bmsce.example';
  var users = [
    {id: 'u1', name: 'Anita Rao', email: 'anita.rao@' + DOMAIN, role: 'super', dept: '', mfa: true, active: true},
    {id: 'u2', name: 'Kiran Shetty', email: 'kiran.shetty@' + DOMAIN, role: 'admin', dept: '', mfa: true, active: true},
    {id: 'u3', name: 'Meera Nair', email: 'meera.nair@' + DOMAIN, role: 'admin', dept: '', mfa: false, active: true},
    {id: 'u4', name: 'Suresh Patil', email: 'suresh.patil@' + DOMAIN, role: 'admin', dept: '', mfa: false, active: true},
    {id: 'u5', name: 'Divya Hegde', email: 'divya.hegde@' + DOMAIN, role: 'viewer', dept: 'CS', mfa: false, active: true},
    {id: 'u6', name: 'Prakash Murthy', email: 'prakash.murthy@' + DOMAIN, role: 'viewer', dept: 'EC', mfa: false, active: true},
    {id: 'u7', name: 'Latha Iyer', email: 'latha.iyer@' + DOMAIN, role: 'viewer', dept: '', mfa: false, active: false}
  ];
  var IPS = {u1: '10.10.1.14', u2: '10.10.4.21', u3: '10.10.4.37', u4: '10.10.4.52', u5: '10.10.7.118', u6: '10.10.9.203', system: ''};

  var perms = {
    super: {search: true, download: true, print: true, upload: true, editmeta: true, approve: true, reports: true, masters: true, users: true, audit: true, delete: true, storage: true},
    admin: {search: true, download: true, print: true, upload: true, editmeta: true, approve: true, reports: true, masters: false, users: false, audit: false, delete: false, storage: false},
    viewer: {search: true, download: true, print: false, upload: false, editmeta: false, approve: false, reports: false, masters: false, users: false, audit: false, delete: false, storage: false}
  };

  /* ── Students ── */
  var FIRST = ['Aarav', 'Aditi', 'Akash', 'Ananya', 'Arjun', 'Bhavana', 'Chetan', 'Deepa', 'Divya', 'Ganesh', 'Harini', 'Ishaan', 'Kavya', 'Kiran', 'Lakshmi',
    'Manoj', 'Meghana', 'Nikhil', 'Pooja', 'Pranav', 'Rahul', 'Rashmi', 'Rohan', 'Sahana', 'Sanjay', 'Shreya', 'Sneha', 'Tejas', 'Varun', 'Vidya'];
  var LAST = ['Rao', 'Gowda', 'Shetty', 'Hegde', 'Nair', 'Reddy', 'Kulkarni', 'Patil', 'Iyer', 'Bhat', 'Murthy', 'Kumar', 'Sharma', 'Joshi', 'Desai', 'Naik', 'Menon', 'Pai', 'Prasad', 'Acharya'];
  function person() { return pick(FIRST) + ' ' + pick(LAST); }

  var batches = [], students = [];
  for (var y = YEAR - 10; y <= YEAR - 3; y++) batches.push(y);
  batches.forEach(function (b) {
    departments.forEach(function (dp) {
      [1, int(8, 45), int(46, 95), int(96, 160)].forEach(function (roll, i) {
        students.push({name: person(), usn: '1BM' + pad(b % 100, 2) + dp.code + pad(roll, 3), dept: dp.code, prog: 'UG', batch: b, full: i === 0});
      });
    });
    if (b >= YEAR - 7) ['CS', 'EC', 'ME'].forEach(function (code) {
      for (var n = 0; n < 2; n++) students.push({name: person(), usn: '1BM' + pad(b % 100, 2) + 'S' + code + pad(int(1, 9) + n * 9, 2), dept: code, prog: 'PG', batch: b});
    });
  });
  [[YEAR - 8, 'CS'], [YEAR - 7, 'EC'], [YEAR - 7, 'ME'], [YEAR - 6, 'CS'], [YEAR - 5, 'CV'], [YEAR - 5, 'BT']].forEach(function (p, i) {
    students.push({name: person(), usn: '1BM' + pad(p[0] % 100, 2) + 'P' + p[1] + pad(i + 1, 2), dept: p[1], prog: 'PHD', batch: p[0]});
  });

  // The student register: what uploads are cross-checked against. In the live system it comes from the
  // college's student records. Email addresses use the same made-up domain as the staff accounts.
  students.forEach(function (s) { s.email = s.name.split(' ')[0].toLowerCase() + '.' + s.usn.toLowerCase() + '@' + DOMAIN; });

  /* ── Documents ── */
  var docs = [], uploaders = ['u2', 'u3', 'u4'];
  var REJECT = ['Scan is skewed and partly cut off; rescan required', 'USN in metadata does not match the document', 'Duplicate of an existing record', 'Wrong document type selected'];
  function ayOf(batch, sem) { var s = batch + Math.floor((sem - 1) / 2); return s + '-' + pad((s + 1) % 100, 2); }

  function mk(type, s, o) {
    var dAgo = Math.floor(Math.pow(rnd(), 1.25) * 540);          // digitisation over ~18 months, busier recently
    var up = ago(dAgo);
    var status = dAgo <= 4 ? (rnd() < 0.8 ? 'Pending' : 'Approved') : (rnd() < 0.012 ? 'Rejected' : 'Approved');
    var pages = type === 'RS' ? int(6, 28) : type === 'SR' ? int(2, 6) : type === 'CIR' ? int(1, 3) : type === 'GC' ? int(1, 2) : 1;
    var f = rnd(), fmt = f < 0.78 ? 'PDF' : (f < 0.93 || pages > 1 ? 'TIFF' : 'JPG');
    var by = pick(uploaders), ap;
    var d = {
      id: '', type: type, name: s ? s.name : '', usn: s ? s.usn : '', title: '',
      dept: s ? s.dept : '', prog: s ? s.prog : '', batch: s ? s.batch : '', sem: '', ay: '',
      pages: pages, fmt: fmt, sizeKB: pages * int(160, 420), conf: int(82, 99),
      status: status, uploaded: up, by: by, approvedBy: '', approvedAt: null, rejectReason: '', extra: {}
    };
    if (status === 'Approved') {
      do { ap = pick(['u1', 'u2', 'u3', 'u4']); } while (ap === by);
      d.approvedBy = ap;
      d.approvedAt = new Date(Math.min(NOW.getTime() - 60000, up.getTime() + int(1, 30) * 3600000));
    }
    if (status === 'Rejected') { d.approvedBy = 'u1'; d.rejectReason = pick(REJECT); }
    if (type === 'PDC' || type === 'DC') d.extra.folio = 'F' + int(100, 999) + '/' + int(1, 99);
    d.xcheck = d.conf < 84 ? 'Accepted by hand' : 'Verified';      // how it passed the cross-check at upload
    for (var k in o) d[k] = o[k];
    docs.push(d);
  }

  students.forEach(function (s) {
    if (s.prog === 'PHD') {
      mk('SR', s, {ay: ayOf(s.batch, 1)});
      if (s.batch <= YEAR - 5 && rnd() < 0.6) mk('PDC', s, {ay: ayOf(s.batch + 4, 1)});
      return;
    }
    var max = s.prog === 'PG' ? 4 : 8, done = Math.max(0, Math.min(max, (YEAR - s.batch) * 2));
    var sems = [], i;
    for (i = 1; i <= done; i++) sems.push(i);
    if (!s.full) { var keep = int(2, 4); while (sems.length > keep) sems.splice(int(0, sems.length - 1), 1); }
    sems.forEach(function (n) { mk('GC', s, {sem: n, ay: ayOf(s.batch, n)}); });
    if (done === max) {
      if (rnd() < 0.6) mk('PDC', s, {ay: ayOf(s.batch, max)});
      if (rnd() < 0.45) mk('DC', s, {ay: ayOf(s.batch, max)});
    }
    if (done && rnd() < 0.2) { var m = int(1, done); mk('MC', s, {sem: m, ay: ayOf(s.batch, m)}); }
    if (rnd() < 0.12) mk('SR', s, {ay: ayOf(s.batch, 1)});
  });

  batches.forEach(function (b) {
    departments.forEach(function (dp) {
      var done = Math.min(8, (YEAR - b) * 2), a = int(1, done), c = int(1, done);
      [a, c === a ? (a % done) + 1 : c].forEach(function (n) {
        mk('RS', null, {dept: dp.code, prog: 'UG', batch: b, sem: n, ay: ayOf(b, n), title: 'B.E. ' + dp.short + ', Semester ' + n + ' results, ' + ayOf(b, n)});
      });
    });
  });

  var CIRC = ['Time table for Semester End Examinations', 'Schedule for makeup examinations', 'Revaluation and photocopy applications: last dates',
    'Examination fee payment notification', 'Instructions to candidates for Semester End Examinations', 'Announcement of results',
    'Supplementary semester registration', 'Change of examination venue', 'Graduation Day: certificate collection', 'CIE marks finalisation deadline'];
  for (var c = 0; c < 24; c++) {
    var sy = YEAR - int(0, 4);
    mk('CIR', null, {ay: sy + '-' + pad((sy + 1) % 100, 2), title: pick(CIRC) + ', ' + pick(['odd semester', 'even semester', 'supplementary semester'])});
  }

  docs.sort(function (a, b) { return a.uploaded - b.uploaded; });
  docs.forEach(function (d, i) { d.id = 'DOC-' + pad(i + 1, 6); });

  /* ── Audit trail ── */
  var audit = [];
  function ev(t, user, action, target, detail) { audit.push({t: t, user: user, action: action, target: target || '', detail: detail || '', ip: IPS[user] || ''}); }
  docs.slice(-70).forEach(function (d) {
    ev(d.uploaded, d.by, 'Upload', d.id, d.fmt + ', ' + d.pages + (d.pages > 1 ? ' pages' : ' page'));
    if (d.status === 'Approved') ev(d.approvedAt, d.approvedBy, 'Approve', d.id);
    if (d.status === 'Rejected') ev(new Date(d.uploaded.getTime() + 3600000), d.approvedBy, 'Reject', d.id, d.rejectReason);
  });
  var approved = docs.filter(function (d) { return d.status === 'Approved'; });
  for (var n = 0; n < 80; n++) {
    var u = pick(['u1', 'u2', 'u3', 'u4', 'u5', 'u5', 'u6', 'u6']), r = rnd(), viewer = u === 'u5' || u === 'u6';
    ev(ago(int(0, 20)), u, r < 0.62 ? 'View' : (r < 0.9 || viewer ? 'Download' : 'Print'), pick(approved).id);
  }
  users.forEach(function (usr) {
    if (!usr.active) return;
    for (var k = int(4, 8); k--;) ev(ago(int(0, 20)), usr.id, 'Sign in', '', usr.mfa ? 'Email + password + emailed code' : 'Email + password');
  });
  for (var b = 1; b <= 7; b++) {
    var bt = new Date(NOW.getTime() - b * DAY); bt.setHours(23, 0, int(5, 50), 0);
    ev(bt, 'system', 'Backup', '', 'Nightly backup completed');
  }
  ev(ago(12), 'u1', 'User change', '', 'Created user divya.hegde@' + DOMAIN + ' (Viewer)');
  ev(ago(9), 'u1', 'Master change', '', 'Added metadata field "Register folio no."');
  ev(ago(6), 'u3', 'Edit metadata', pick(approved).id, 'Corrected USN');
  audit.sort(function (a, b) { return b.t - a.t; });

  users.forEach(function (usr) {
    var last = audit.find(function (a) { return a.user === usr.id && a.action === 'Sign in'; });
    usr.lastLogin = last ? last.t : ago(140);
  });

  /* ── Settings ── */
  var lastBackup = new Date(NOW.getTime() - DAY); lastBackup.setHours(23, 0, 41, 0);
  var settings = {
    storageMode: 'onprem', capacityGB: 500,
    backup: {time: '23:00', keepDaily: 30, keepMonthly: 12, last: lastBackup, lastStatus: 'Completed'},
    security: {minLen: 10, mixed: true, expiryDays: 90, lockout: 5, mfa: 'super', sessionMin: 20}
  };

  var register = students.map(function (s) { return {usn: s.usn, name: s.name, email: s.email, dept: s.dept, prog: s.prog, batch: s.batch}; });
  return {departments, programs, docTypes, metaFields, users, perms, students: register, docs, audit, settings, ips: IPS};
}
