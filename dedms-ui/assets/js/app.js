/* DEDMS UI prototype — plain JavaScript, no build step. Open index.html in a browser.
   Screens follow the SRS: sign-in, dashboard, search, document viewer, upload with OCR review,
   approvals, reports, masters, users and permissions, audit log, settings.
   All data is in memory (assets/js/data.js) and resets on reload. */
(function () {
  'use strict';
  var DB = window.DB, DAY = 864e5;

  /* ───────────── helpers ───────────── */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
    });
  }
  var nf = new Intl.NumberFormat('en-IN');
  function num(n) { return nf.format(n); }
  function pad(n, w) { return String(n).padStart(w || 2, '0'); }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dmy(d) { return pad(d.getDate()) + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear(); }
  function dtm(d) { return dmy(d) + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function bytes(kb) {
    return kb >= 1048576 ? (kb / 1048576).toFixed(1) + ' GB' : kb >= 1024 ? (kb / 1024).toFixed(kb >= 102400 ? 0 : 1) + ' MB' : Math.round(kb) + ' KB';
  }
  function uniq(a) { return a.filter(function (v, i) { return a.indexOf(v) === i; }); }
  function initials(n) { return n.split(/\s+/).map(function (w) { return w[0] || ''; }).slice(0, 2).join('').toUpperCase(); }
  function count(n, one, many) { return num(n) + ' ' + (n === 1 ? one : (many || one + 's')); }
  function isOn(x) { return x.active; }

  var IC = {
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
    download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    zoomin: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/>',
    zoomout: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M8 11h6"/>',
    rotate: '<path d="M21 4v6h-6"/><path d="M19.5 15a8 8 0 1 1-1.9-8.3L21 10"/>',
    fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    left: '<path d="M15 6l-6 6 6 6"/>',
    right: '<path d="M9 6l6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17.5v.5"/>'
  };
  function icon(n) {
    return '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IC[n] + '</svg>';
  }

  /* ───────────── lookups ───────────── */
  var ROLE = {super: 'Super Administrator', admin: 'Administrator / Uploader', viewer: 'Viewer', system: 'System'};
  function deptOf(c) { return DB.departments.find(function (d) { return d.code === c; }); }
  function progShort(c) { var p = DB.programs.find(function (x) { return x.code === c; }); return p ? p.short : (c || ''); }
  function typeByCode(c) { return DB.docTypes.find(function (t) { return t.code === c; }); }
  function typeOf(d) { return typeByCode(d.type) || {code: d.type, name: d.type, link: 'student'}; }
  function userOf(id) { return id === 'system' ? {name: 'System', role: 'system'} : (DB.users.find(function (u) { return u.id === id; }) || {name: 'Unknown', role: ''}); }
  function docById(id) { return DB.docs.find(function (d) { return d.id === id && d.status !== 'Deleted'; }); }
  function getv(d, m) { return m.core ? d[m.key] : (d.extra || {})[m.key]; }

  /* ───────────── state ───────────── */
  var S = {
    role: 'super',
    route: {name: 'login', arg: '', params: {}},
    q: {}, sort: {key: 'uploaded', dir: -1}, page: 1,
    viewer: {zoom: 1, rot: 0, page: 1}, docTab: 'details',
    up: {files: [], sel: null, seq: 0, done: 0, showMiss: false},
    appr: {tab: 'pending', sel: {}},
    rep: {tab: 'dept', range: 'all'},
    masterTab: 'departments',
    audit: {user: '', action: '', range: '30', page: 1}
  };
  try { var saved = sessionStorage.getItem('dedms-role'); if (saved && DB.perms[saved]) S.role = saved; } catch (e) { /* storage unavailable */ }

  function me() { return DB.users.find(function (u) { return u.role === S.role && u.active; }) || DB.users[0]; }
  function can(p) { return !!DB.perms[S.role][p]; }
  function canSee(d) {
    if (d.status === 'Approved') return true;
    if (d.status === 'Archived') return can('delete');
    return can('upload') || can('approve');
  }
  function visibleDocs() { return DB.docs.filter(function (d) { return d.status !== 'Deleted' && canSee(d); }); }
  function log(action, target, detail) {
    DB.audit.unshift({t: new Date(), user: me().id, action: action, target: target || '', detail: detail || '', ip: DB.ips[me().id] || '10.10.4.60'});
  }

  var NAV = [
    {r: 'dashboard', label: 'Dashboard', perm: 'reports'},
    {r: 'search', label: 'Search', perm: 'search'},
    {r: 'upload', label: 'Upload', perm: 'upload'},
    {r: 'approvals', label: 'Approvals', perm: 'approve'},
    {r: 'reports', label: 'Reports', perm: 'reports'},
    {r: 'masters', label: 'Masters', perm: 'masters'},
    {r: 'users', label: 'Users', perm: 'users'},
    {r: 'audit', label: 'Audit Log', perm: 'audit'},
    {r: 'settings', label: 'Settings', perm: 'storage'}
  ];
  function home() { var n = NAV.find(function (x) { return can(x.perm); }); return n ? n.r : 'search'; }

  /* ───────────── router ───────────── */
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, ''), qs = '', qi = h.indexOf('?');
    if (qi >= 0) { qs = h.slice(qi + 1); h = h.slice(0, qi); }
    var parts = h.split('/'), params = {};
    qs.split('&').forEach(function (kv) {
      if (!kv) return;
      var p = kv.split('=');
      try { params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); } catch (e) { /* ignore a malformed parameter */ }
    });
    return {name: parts[0] || 'login', arg: parts[1] ? decodeURIComponent(parts[1]) : '', params: params};
  }
  function go(path) { if (location.hash === '#/' + path) onRoute(); else location.hash = '#/' + path; }
  function setRole(r) { S.role = r; try { sessionStorage.setItem('dedms-role', r); } catch (e) { /* storage unavailable */ } }

  function onRoute() {
    var r = parseHash(), prev = S.route;
    if (r.params.as && DB.perms[r.params.as]) setRole(r.params.as);     // e.g. #/search?as=viewer
    if (r.name !== 'login' && r.name !== 'doc') {
      var n = NAV.find(function (x) { return x.r === r.name; });
      if (!n || !can(n.perm)) { r = {name: home(), arg: '', params: {}}; history.replaceState(null, '', '#/' + r.name); }
    }
    S.route = r;
    if (r.name === 'doc' && !(prev.name === 'doc' && prev.arg === r.arg)) {
      S.viewer = {zoom: 1, rot: 0, page: 1}; S.docTab = 'details';
      var d = docById(r.arg);
      if (d && canSee(d)) log('View', d.id);
    }
    closeModal();
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    var r = S.route, app = $('#app');
    document.body.className = r.name === 'login' ? 'is-login' : '';
    if (r.name === 'login') { app.innerHTML = viewLogin(); return; }
    var view = {dashboard: viewDashboard, search: viewSearch, doc: viewDoc, upload: viewUpload, approvals: viewApprovals,
      reports: viewReports, masters: viewMasters, users: viewUsers, audit: viewAudit, settings: viewSettings}[r.name];
    app.innerHTML = shell(view());
    if (r.name === 'doc') applyViewer();
  }

  /* ───────────── shell ───────────── */
  function shell(inner) {
    var u = me(), cur = S.route.name === 'doc' ? 'search' : S.route.name;
    var pend = DB.docs.filter(function (d) { return d.status === 'Pending'; }).length;
    return `
<div class="topstrip"><div class="container topstrip-in">
  <span class="topstrip-office">Office of the Controller of Examinations</span>
  <span class="topstrip-proto">
    <span class="pill pill-proto">Prototype · sample data</span>
    <label class="viewas">View as
      <select data-change="role">${['super', 'admin', 'viewer'].map(function (r) { return `<option value="${r}"${r === S.role ? ' selected' : ''}>${ROLE[r]}</option>`; }).join('')}</select>
    </label>
  </span>
</div></div>
<header class="hdr"><div class="container hdr-in">
  <a class="brand" href="#/${home()}"><img src="assets/img/bmsce_logo.jpg" alt="B.M.S. College of Engineering, home"></a>
  <div class="sysname"><strong>Digital Examination Document Management System</strong><span>DEDMS · Examination Section</span></div>
  <div class="hdr-user">
    <span class="avatar" aria-hidden="true">${esc(initials(u.name))}</span>
    <span class="hdr-user-txt"><strong>${esc(u.name)}</strong><span>${ROLE[S.role]}</span></span>
    <button type="button" class="btn btn-sm btn-outline-danger" data-act="signout">Sign out</button>
  </div>
</div></header>
<nav class="mainnav" aria-label="Main"><div class="container mainnav-in">
  <div class="navlinks">${NAV.filter(function (n) { return can(n.perm); }).map(function (n) {
    return `<a class="navlink${cur === n.r ? ' active' : ''}" href="#/${n.r}"${cur === n.r ? ' aria-current="page"' : ''}>${n.label}${n.r === 'approvals' && pend ? `<span class="navcount">${pend}</span>` : ''}</a>`;
  }).join('')}</div>
  <form class="quick" data-form="quick" role="search">
    <input name="kw" type="search" placeholder="Quick find: USN or name" aria-label="Quick find by USN or name">
    <button aria-label="Search">${icon('search')}</button>
  </form>
</div></nav>
<main class="main"><div class="container">${inner}</div></main>
<footer class="footer"><div class="container footer-in">
  <span>B.M.S. College of Engineering, Bengaluru · Examination Section</span>
  <span>DEDMS UI prototype · sample data only</span>
</div></footer>`;
  }

  function pagehead(title, sub, actions, crumb) {
    return `<div class="pagehead"><div>${crumb ? `<div class="crumb">${crumb}</div>` : ''}<h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${actions ? `<div class="pagehead-actions">${actions}</div>` : ''}</div>`;
  }
  function statusBadge(s) {
    var m = {Approved: ['ok', 'check'], Pending: ['warn', 'clock'], Rejected: ['bad', 'x'], Archived: ['mute', 'archive']}[s] || ['mute', 'file'];
    return `<span class="badge badge-${m[0]}">${icon(m[1])}${esc(s)}</span>`;
  }
  function activeBadge(x) { return x.active ? '<span class="badge badge-ok badge-plain">Active</span>' : '<span class="badge badge-mute badge-plain">Inactive</span>'; }
  function docWhat(d) { var t = typeOf(d); return `<strong>${esc(t.name)}${d.sem && t.link === 'student' ? ' · Sem ' + d.sem : ''}</strong><span class="sub mono">${esc(d.id)}</span>`; }
  function docWho(d) {
    return typeOf(d).link === 'student' ? `<strong>${esc(d.name)}</strong><span class="sub mono">${esc(d.usn)}</span>` : `<strong>${esc(d.title)}</strong>`;
  }
  function docLine(d) { return typeOf(d).link === 'student' ? esc(d.name) + ' · <span class="mono">' + esc(d.usn) + '</span>' : esc(d.title); }
  function tabs(group, cur, items) {
    return `<div class="tabs" role="tablist">${items.map(function (t) {
      return `<button type="button" role="tab" aria-selected="${t[0] === cur}" class="tab${t[0] === cur ? ' active' : ''}" data-act="tab" data-g="${group}" data-v="${t[0]}">${esc(t[1])}${t[2] != null ? `<span class="tabcount">${num(t[2])}</span>` : ''}</button>`;
    }).join('')}</div>`;
  }
  function pager(total, page, size, act) {
    if (!total) return '';
    var pages = Math.ceil(total / size), a = (page - 1) * size + 1, b = Math.min(total, page * size), nums = [];
    var hi = Math.min(pages, Math.max(1, page - 2) + 4), lo = Math.max(1, hi - 4);
    for (var i = lo; i <= hi; i++) nums.push(i);
    return `<div class="pager"><span>Showing ${num(a)}–${num(b)} of ${num(total)}</span><span class="pager-btns">
      <button type="button" class="btn btn-sm btn-light" data-act="${act}" data-p="${page - 1}"${page <= 1 ? ' disabled' : ''}>${icon('left')}Prev</button>
      ${nums.map(function (n) { return `<button type="button" class="btn btn-sm ${n === page ? 'btn-primary' : 'btn-light'}" data-act="${act}" data-p="${n}"${n === page ? ' aria-current="page"' : ''}>${n}</button>`; }).join('')}
      <button type="button" class="btn btn-sm btn-light" data-act="${act}" data-p="${page + 1}"${page >= pages ? ' disabled' : ''}>Next${icon('right')}</button>
    </span></div>`;
  }

  /* ───────────── sign-in ───────────── */
  function viewLogin() {
    return `
<div class="login">
  <div class="login-bar"><div class="container"><img src="assets/img/bmsce_logo.jpg" alt="B.M.S. College of Engineering"></div></div>
  <div class="login-band"><div class="container">Office of the Controller of Examinations</div></div>
  <div class="login-main"><div class="login-card">
    <h1>Digital Examination Document Management System</h1>
    <p>Sign in to search, view and manage examination records.</p>
    <form data-form="login">
      <div class="fld"><label for="l_user">Username</label><input id="l_user" name="username" type="text" autocomplete="off"></div>
      <div class="fld"><label for="l_pass">Password</label><input id="l_pass" name="password" type="password" autocomplete="off"></div>
      <div class="fld"><label for="l_role">Sign in as (prototype only)</label>
        <select id="l_role" name="role">${['super', 'admin', 'viewer'].map(function (r) { return `<option value="${r}"${r === S.role ? ' selected' : ''}>${ROLE[r]}</option>`; }).join('')}</select></div>
      <button class="btn btn-primary btn-block">Sign in</button>
    </form>
    <p class="login-note">Prototype: no username or password is checked or stored. The live system would add a one-time password step for accounts with MFA switched on.</p>
  </div></div>
</div>`;
  }

  /* ───────────── dashboard ───────────── */
  function hbars(items, unit, labelWidth) {
    var max = Math.max.apply(null, items.map(function (x) { return x.v; }).concat(1));
    return `<div class="hbars" style="--lw:${labelWidth}px">${items.map(function (x) {
      return `<div class="hbar" tabindex="0" data-tv="${num(x.v)} ${unit}" data-tl="${esc(x.full)}"><span class="hbar-l">${esc(x.l)}</span><span class="hbar-t"><i class="hbar-f" style="width:calc((100% - 56px) * ${(x.v / max).toFixed(4)})"></i><span class="hbar-v">${num(x.v)}</span></span></div>`;
    }).join('')}</div>`;
  }
  function colchart(items, unit) {
    var max = Math.max.apply(null, items.map(function (x) { return x.v; }).concat(1));
    return `<div class="colsplot">${items.map(function (x) {
      return `<div class="col" tabindex="0" data-tv="${num(x.v)} ${unit}" data-tl="${esc(x.full)}"><span class="col-v">${num(x.v)}</span><i style="height:${Math.max(2, Math.round(x.v / max * 168))}px"></i></div>`;
    }).join('')}</div><div class="colsx">${items.map(function (x) { return `<span>${esc(x.l)}</span>`; }).join('')}</div>`;
  }

  function viewDashboard() {
    var now = Date.now();
    var live = DB.docs.filter(function (d) { return d.status === 'Approved' || d.status === 'Pending'; });
    var repo = live.filter(function (d) { return d.status === 'Approved'; });
    var pend = live.filter(function (d) { return d.status === 'Pending'; });
    var last30 = live.filter(function (d) { return now - d.uploaded <= 30 * DAY; }).length;
    var prev30 = live.filter(function (d) { return now - d.uploaded > 30 * DAY && now - d.uploaded <= 60 * DAY; }).length;
    var delta = prev30 ? Math.round((last30 - prev30) / prev30 * 100) : null;
    var oldest = pend.reduce(function (m, d) { return Math.min(m, +d.uploaded); }, now);
    var waitDays = Math.floor((now - oldest) / DAY);
    var usedKB = DB.docs.filter(function (d) { return d.status !== 'Deleted'; }).reduce(function (a, d) { return a + d.sizeKB; }, 0);
    var pct = usedKB / (DB.settings.capacityGB * 1048576) * 100;

    var byDept = DB.departments.map(function (dp) { return {l: dp.short, full: dp.name, v: repo.filter(function (d) { return d.dept === dp.code; }).length}; }).filter(function (x) { return x.v; });
    var wide = repo.filter(function (d) { return !d.dept; }).length;
    if (wide) byDept.push({l: 'College-wide', full: 'College-wide documents (circulars)', v: wide});
    byDept.sort(function (a, b) { return b.v - a.v; });
    var byBatch = uniq(repo.map(function (d) { return d.batch; }).filter(Boolean)).sort().map(function (b) {
      return {l: String(b), full: 'Batch admitted in ' + b, v: repo.filter(function (d) { return d.batch === b; }).length};
    });
    var byType = DB.docTypes.map(function (t) { return {l: t.name, full: t.name, v: repo.filter(function (d) { return d.type === t.code; }).length}; })
      .filter(function (x) { return x.v; }).sort(function (a, b) { return b.v - a.v; });
    var recent = live.slice().sort(function (a, b) { return b.uploaded - a.uploaded; }).slice(0, 6);

    return pagehead('Dashboard', 'Digitisation progress across the Examination Section.',
      can('upload') ? `<a class="btn btn-primary" href="#/upload">${icon('upload')}Upload documents</a>` : '') + `
<div class="tiles">
  <a class="tile" href="#/search"><span class="tile-l">Documents in repository</span><span class="tile-v">${num(repo.length)}</span><span class="tile-s">approved and searchable</span></a>
  <div class="tile"><span class="tile-l">Uploaded in the last 30 days</span><span class="tile-v">${num(last30)}</span>
    <span class="tile-s">${delta == null ? 'no uploads in the 30 days before' : `<span class="${delta >= 0 ? 'delta-up' : 'delta-down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}%</span> vs the previous 30 days`}</span></div>
  ${can('approve') ? `<a class="tile" href="#/approvals"><span class="tile-l">Pending approval</span><span class="tile-v">${num(pend.length)}</span><span class="tile-s">${pend.length ? 'oldest waiting ' + (waitDays < 1 ? 'less than a day' : count(waitDays, 'day')) : 'nothing waiting'}</span></a>` : ''}
  <div class="tile"><span class="tile-l">Storage used</span><span class="tile-v">${bytes(usedKB)}</span>
    <div class="meter" role="img" aria-label="${pct.toFixed(1)}% of allocated storage used"><i style="width:${Math.min(100, pct).toFixed(2)}%"></i></div>
    <span class="tile-s">${pct < 0.1 ? 'under 0.1' : pct.toFixed(1)}% of ${num(DB.settings.capacityGB)} GB allocated</span></div>
</div>
<div class="grid2">
  <div class="card"><div class="card-h"><h2>Documents by department</h2><a class="more" href="#/reports" data-act="open-report" data-v="dept">Open report ›</a></div>
    <div class="card-b">${hbars(byDept, 'documents', 92)}</div></div>
  <div class="card"><div class="card-h"><h2>Documents by batch (year of admission)</h2><a class="more" href="#/reports" data-act="open-report" data-v="batch">Open report ›</a></div>
    <div class="card-b">${colchart(byBatch, 'documents')}</div></div>
  <div class="card"><div class="card-h"><h2>Documents by type</h2><a class="more" href="#/reports" data-act="open-report" data-v="type">Open report ›</a></div>
    <div class="card-b">${hbars(byType, 'documents', 212)}</div></div>
  <div class="card"><div class="card-h"><h2>Recent uploads</h2><a class="more" href="#/search">View all ›</a></div>
    <ul class="recent">${recent.map(function (d) {
      return `<li><a href="#/doc/${esc(d.id)}"><span class="datebadge"><b>${pad(d.uploaded.getDate())}</b><i>${MON[d.uploaded.getMonth()]}</i></span>
        <span class="recent-main"><strong>${esc(typeOf(d).name)}${d.sem ? ' · Sem ' + d.sem : ''}</strong><span>${docLine(d)} · uploaded by ${esc(userOf(d.by).name)}</span></span>${statusBadge(d.status)}</a></li>`;
    }).join('')}</ul></div>
</div>`;
  }

  /* ───────────── search ───────────── */
  var QLAB = {kw: 'Keyword', name: 'Student name', usn: 'USN', dept: 'Department', prog: 'Program', batch: 'Batch', sem: 'Semester', type: 'Document type', ay: 'Academic year', status: 'Status'};
  function customSearchFields() { return DB.metaFields.filter(function (m) { return !m.core && m.active && m.searchable; }); }
  function qLabel(k) {
    if (QLAB[k]) return QLAB[k];
    var m = DB.metaFields.find(function (x) { return 'x_' + x.key === k; });
    return m ? m.label : k;
  }
  function qValue(k, v) {
    if (k === 'dept') return (deptOf(v) || {}).short || v;
    if (k === 'prog') return progShort(v);
    if (k === 'type') return (typeByCode(v) || {}).name || v;
    return v;
  }
  function selFld(name, label, opts, val) {
    return `<div class="fld"><label for="q_${name}">${esc(label)}</label><select id="q_${name}" name="${name}"><option value="">Any</option>${opts.map(function (o) {
      return `<option value="${esc(o[0])}"${String(o[0]) === String(val || '') ? ' selected' : ''}>${esc(o[1])}</option>`;
    }).join('')}</select></div>`;
  }
  function txtFld(name, label, val, ph, cls) {
    return `<div class="fld${cls ? ' ' + cls : ''}"><label for="q_${name}">${esc(label)}</label><input id="q_${name}" name="${name}" type="text" value="${esc(val || '')}" placeholder="${esc(ph || '')}"></div>`;
  }
  var SORTV = {
    type: function (d) { return typeOf(d).name; },
    who: function (d) { return (d.name || d.title).toLowerCase(); },
    dept: function (d) { return d.dept || '~'; },
    prog: function (d) { return d.prog || '~'; },
    batch: function (d) { return d.batch || 0; },
    sem: function (d) { return d.sem || 0; },
    uploaded: function (d) { return +d.uploaded; },
    status: function (d) { return d.status; }
  };
  function searchResults() {
    var q = S.q, words = (q.kw || '').toLowerCase().split(/\s+/).filter(Boolean), nm = (q.name || '').toLowerCase(), usn = (q.usn || '').toLowerCase();
    var custom = customSearchFields();
    var list = visibleDocs().filter(function (d) {
      if (words.length) {
        var dp = deptOf(d.dept);
        var hay = [d.id, typeOf(d).name, d.name, d.usn, d.title, dp ? dp.name + ' ' + dp.short : ''].join(' ').toLowerCase();
        if (words.some(function (w) { return hay.indexOf(w) < 0; })) return false;
      }
      if (nm && d.name.toLowerCase().indexOf(nm) < 0) return false;
      if (usn && d.usn.toLowerCase().indexOf(usn) < 0) return false;
      if (q.dept && d.dept !== q.dept) return false;
      if (q.prog && d.prog !== q.prog) return false;
      if (q.batch && String(d.batch) !== q.batch) return false;
      if (q.sem && String(d.sem) !== q.sem) return false;
      if (q.type && d.type !== q.type) return false;
      if (q.ay && d.ay !== q.ay) return false;
      if (q.status && d.status !== q.status) return false;
      return custom.every(function (m) { var v = (q['x_' + m.key] || '').toLowerCase(); return !v || String((d.extra || {})[m.key] || '').toLowerCase().indexOf(v) >= 0; });
    });
    var f = SORTV[S.sort.key] || SORTV.uploaded, dir = S.sort.dir;
    return list.sort(function (a, b) { var x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || b.uploaded - a.uploaded; });
  }
  function th(key, label, cls) {
    var on = S.sort.key === key;
    return `<th${cls ? ` class="${cls}"` : ''}${on ? ` aria-sort="${S.sort.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" class="thsort" data-act="sort" data-key="${key}">${label}<span class="arr">${on ? (S.sort.dir > 0 ? '▲' : '▼') : ''}</span></button></th>`;
  }

  function viewSearch() {
    var q = S.q, all = visibleDocs(), list = searchResults(), size = 15;
    var pages = Math.max(1, Math.ceil(list.length / size));
    if (S.page > pages) S.page = pages;
    var rows = list.slice((S.page - 1) * size, S.page * size), staff = can('upload') || can('approve');
    var batches = uniq(all.map(function (d) { return d.batch; }).filter(Boolean)).sort().reverse();
    var ays = uniq(all.map(function (d) { return d.ay; }).filter(Boolean)).sort().reverse();
    var keys = Object.keys(q).filter(function (k) { return q[k]; });

    return pagehead('Search documents', 'Find a record by student, USN, department, batch, semester or document type.') + `
<form class="card" data-form="search" style="margin-bottom:20px"><div class="card-b">
  <div class="filters">
    ${txtFld('kw', 'Keyword', q.kw, 'Any word: name, USN, title, document ID', 'span2')}
    ${txtFld('name', 'Student name', q.name, 'e.g. Sahana')}
    ${txtFld('usn', 'USN / Register number', q.usn, 'e.g. 1BM20CS001')}
    ${selFld('dept', 'Department', DB.departments.filter(isOn).map(function (d) { return [d.code, d.short + ' · ' + d.name]; }), q.dept)}
    ${selFld('prog', 'Program', DB.programs.filter(isOn).map(function (p) { return [p.code, p.name]; }), q.prog)}
    ${selFld('batch', 'Batch (year of admission)', batches.map(function (b) { return [b, b]; }), q.batch)}
    ${selFld('sem', 'Semester', [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return [n, 'Semester ' + n]; }), q.sem)}
    ${selFld('type', 'Document type', DB.docTypes.filter(isOn).map(function (t) { return [t.code, t.name]; }), q.type)}
    ${selFld('ay', 'Academic year', ays.map(function (a) { return [a, a]; }), q.ay)}
    ${staff ? selFld('status', 'Status', ['Approved', 'Pending', 'Rejected'].concat(can('delete') ? ['Archived'] : []).map(function (s) { return [s, s]; }), q.status) : ''}
    ${customSearchFields().map(function (m) { return txtFld('x_' + m.key, m.label, q['x_' + m.key]); }).join('')}
  </div>
  <div class="filters-actions"><button class="btn btn-primary">${icon('search')}Search</button><button type="button" class="btn btn-light" data-act="search-reset">Reset</button></div>
</div></form>
<div class="card">
  <div class="resbar"><span><strong>${count(list.length, 'document')}</strong> ${keys.length ? (list.length === 1 ? 'matches' : 'match') + ' these filters' : staff ? 'in total, all statuses' : 'in the repository'}</span>
    <span class="chips">${keys.map(function (k) {
      return `<span class="chip">${esc(qLabel(k))}: ${esc(qValue(k, q[k]))}<button type="button" data-act="chip-x" data-k="${esc(k)}" aria-label="Remove filter ${esc(qLabel(k))}">${icon('x')}</button></span>`;
    }).join('')}</span></div>
  ${rows.length ? `<div class="tablewrap"><table class="tbl"><thead><tr>
    ${th('type', 'Document')}${th('who', 'Student / title')}${th('dept', 'Dept')}${th('prog', 'Program')}${th('batch', 'Batch')}${th('sem', 'Sem')}${th('uploaded', 'Uploaded')}${staff ? th('status', 'Status') : ''}<th></th>
  </tr></thead><tbody>${rows.map(function (d) {
    return `<tr class="click" tabindex="0" data-act="open" data-id="${esc(d.id)}"><td>${docWhat(d)}</td><td>${docWho(d)}</td><td>${esc((deptOf(d.dept) || {}).short || 'All')}</td>
      <td>${esc(progShort(d.prog) || '–')}</td><td class="tnum">${d.batch || '–'}</td><td class="tnum">${d.sem || '–'}</td><td class="tnum">${dmy(d.uploaded)}</td>${staff ? `<td>${statusBadge(d.status)}</td>` : ''}
      <td><span class="rowacts"><a class="btn btn-sm btn-outline" href="#/doc/${esc(d.id)}">View</a></span></td></tr>`;
  }).join('')}</tbody></table></div>${pager(list.length, S.page, size, 'page')}`
    : `<div class="empty"><h2>No documents match these filters</h2><p>Check the USN or remove a filter and try again.</p><button type="button" class="btn btn-light" data-act="search-reset">Clear all filters</button></div>`}
</div>`;
  }

  /* ───────────── document viewer ───────────── */
  function viewDoc() {
    var d = docById(S.route.arg);
    if (!d || !canSee(d)) {
      return `<div class="card empty"><h2>Document not found</h2><p>It may have been removed, or your account is not authorised to view it.</p><a class="btn btn-primary" href="#/search">Back to search</a></div>`;
    }
    var t = typeOf(d), stu = t.link === 'student';
    var title = stu ? t.name + (d.sem ? ' · Semester ' + d.sem : '') : d.title;
    var dl = can('download'), pr = can('print');
    var banner = '';
    if (d.status === 'Pending' && can('approve')) {
      banner = `<div class="banner banner-warn"><span>${icon('clock')} Awaiting approval. Uploaded by ${esc(userOf(d.by).name)} on ${dtm(d.uploaded)}.</span>
        <span class="banner-acts"><button type="button" class="btn btn-sm btn-primary" data-act="approve" data-id="${esc(d.id)}">${icon('check')}Approve</button><button type="button" class="btn btn-sm btn-outline-danger" data-act="reject" data-id="${esc(d.id)}">Reject</button></span></div>`;
    } else if (d.status === 'Rejected') {
      banner = `<div class="banner banner-bad"><span>${icon('alert')} Rejected: ${esc(d.rejectReason)}</span></div>`;
    } else if (d.status === 'Archived') {
      banner = `<div class="banner banner-warn"><span>${icon('archive')} Archived. Hidden from search for everyone except Super Administrators.</span>
        <span class="banner-acts"><button type="button" class="btn btn-sm btn-light" data-act="doc-restore">Restore</button></span></div>`;
    }
    var skel = [92, 100, 96, 100, 88, 100, 74].map(function (w) { return `<div class="sk" style="width:${w}%"></div>`; }).join('');

    var panel;
    if (S.docTab === 'ocr') {
      var dp = deptOf(d.dept);
      var lines = [t.name.toUpperCase(), ''].concat(stu ? ['Name            : ' + d.name, 'USN             : ' + d.usn] : ['Subject         : ' + d.title])
        .concat(dp ? ['Department      : ' + dp.name] : []).concat(d.sem ? ['Semester        : ' + d.sem] : []).concat(d.ay ? ['Academic year   : ' + d.ay] : [])
        .concat(['', '[ remaining text of the scanned page ]']);
      panel = `<p class="hint">Text read from the scan by OCR, at ${d.conf}% confidence. It is indexed so the document can be found by keyword.</p><pre class="ocrtext">${esc(lines.join('\n'))}</pre>`;
    } else if (S.docTab === 'activity') {
      var acts = DB.audit.filter(function (a) { return a.target === d.id; }).slice(0, 12);
      panel = acts.length ? `<ul class="actlist">${acts.map(function (a) {
        return `<li><strong>${esc(a.action)}${a.detail ? ' · ' + esc(a.detail) : ''}</strong><span>${esc(userOf(a.user).name)} (${ROLE[userOf(a.user).role] || ''}) · ${dtm(a.t)}</span></li>`;
      }).join('')}</ul>` : '<p class="hint">No activity recorded yet.</p>';
    } else {
      var rows = [['Document ID', '<span class="mono">' + esc(d.id) + '</span>'], ['Document type', esc(t.name)]];
      DB.metaFields.filter(function (m) { return m.active && applies(m, t); }).forEach(function (m) {
        var v = getv(d, m);
        if (m.key === 'dept') v = (deptOf(v) || {}).name;
        if (m.key === 'prog') v = (DB.programs.find(function (p) { return p.code === v; }) || {}).name;
        rows.push([esc(m.label), v ? (m.key === 'usn' ? '<span class="mono">' + esc(v) + '</span>' : esc(v)) : '<span class="muted">–</span>']);
      });
      rows.push(['File', esc(d.fmt) + ' · ' + count(d.pages, 'page') + ' · ' + bytes(d.sizeKB)], ['OCR confidence', d.conf + '%'],
        ['Uploaded', esc(userOf(d.by).name) + '<br><span class="muted">' + dtm(d.uploaded) + '</span>']);
      if (d.status === 'Approved' && d.approvedAt) rows.push(['Approved', esc(userOf(d.approvedBy).name) + '<br><span class="muted">' + dtm(d.approvedAt) + '</span>']);
      panel = `<dl class="kv">${rows.map(function (r) { return `<dt>${r[0]}</dt><dd>${r[1]}</dd>`; }).join('')}</dl>
        <div class="side-acts">${can('editmeta') ? '<button type="button" class="btn btn-sm btn-light" data-act="doc-edit">Edit metadata</button>' : ''}
        ${can('delete') && d.status !== 'Archived' ? `<button type="button" class="btn btn-sm btn-light" data-act="doc-archive">${icon('archive')}Archive</button>` : ''}
        ${can('delete') ? '<button type="button" class="btn btn-sm btn-outline-danger" data-act="doc-delete">Delete</button>' : ''}</div>`;
    }

    return pagehead(title, stu ? docLine(d) : esc(t.name), statusBadge(d.status), `<a href="#/search">Search</a> › ${esc(d.id)}`) + banner + `
<div class="docgrid">
  <div class="card viewer">
    <div class="vbar" role="toolbar" aria-label="Viewer controls">
      <button type="button" class="iconbtn" data-act="vpage" data-d="-1" aria-label="Previous page" title="Previous page">${icon('left')}</button>
      <span class="vlabel" id="vpage"></span>
      <button type="button" class="iconbtn" data-act="vpage" data-d="1" aria-label="Next page" title="Next page">${icon('right')}</button>
      <span class="sep"></span>
      <button type="button" class="iconbtn" data-act="zoom" data-d="-0.25" aria-label="Zoom out" title="Zoom out">${icon('zoomout')}</button>
      <span class="vlabel" id="vzoom" style="min-width:48px"></span>
      <button type="button" class="iconbtn" data-act="zoom" data-d="0.25" aria-label="Zoom in" title="Zoom in">${icon('zoomin')}</button>
      <button type="button" class="iconbtn" data-act="fit" aria-label="Reset view" title="Reset view">${icon('fit')}</button>
      <button type="button" class="iconbtn" data-act="rotate" aria-label="Rotate clockwise" title="Rotate clockwise">${icon('rotate')}</button>
      <span class="grow"></span>
      <button type="button" class="btn btn-sm btn-light" data-act="print"${pr ? '' : ' disabled title="Printing is not enabled for your role"'}>${icon('print')}Print</button>
      <button type="button" class="btn btn-sm btn-primary" data-act="download"${dl ? '' : ' disabled title="Downloading is not enabled for your role"'}>${icon('download')}Download</button>
    </div>
    <div class="vstage"><div class="pgwrap" id="pgwrap"><div class="pg" id="pg">
      <div class="pg-mark">SAMPLE</div>
      <div class="pg-in">
        <div class="pg-head"><span class="pg-seal"></span><div><div class="sk" style="width:78%"></div><div class="sk" style="width:52%"></div></div></div>
        <div class="pg-title">${esc(t.name)}</div>
        <div class="pg-kv"><span>Scanned page placeholder</span><span id="pgno"></span></div>
        ${skel}<div class="sk-box"></div>${skel}
        <div class="pg-foot"><div class="sk"></div><div class="sk"></div></div>
      </div>
    </div></div></div>
    <div class="vnote">Placeholder page. The live viewer shows the scanned ${esc(d.fmt)} here, in the browser, with the same controls.</div>
  </div>
  <div>
    ${tabs('doc', S.docTab, [['details', 'Details'], ['ocr', 'OCR text'], ['activity', 'Activity']])}
    <div class="tabpanel"><div class="card-b">${panel}</div></div>
  </div>
</div>`;
  }
  function applyViewer() {
    var pg = $('#pg'), wrap = $('#pgwrap'), d = docById(S.route.arg);
    if (!pg || !d) return;
    var V = S.viewer, w = 420 * V.zoom, h = w * 1.414, side = V.rot % 180 !== 0;
    wrap.style.width = (side ? h : w) + 'px'; wrap.style.height = (side ? w : h) + 'px';
    pg.style.width = w + 'px'; pg.style.height = h + 'px'; pg.style.fontSize = (9 * V.zoom) + 'px';
    pg.style.transform = 'translate(-50%,-50%) rotate(' + V.rot + 'deg)';
    $('#vzoom').textContent = Math.round(V.zoom * 100) + '%';
    $('#vpage').textContent = 'Page ' + V.page + ' of ' + d.pages;
    $('#pgno').textContent = 'Page ' + V.page + ' of ' + d.pages;
  }

  /* ───────────── metadata fields (shared by upload and edit) ───────────── */
  function applies(m, t) {
    if (m.scope === 'student') return !t || t.link === 'student';
    if (m.scope === 'general') return !!t && t.link !== 'student';
    return !t || t.link !== 'wide' || m.key === 'ay';
  }
  function fieldsFor(typeCode) { var t = typeByCode(typeCode); return DB.metaFields.filter(function (m) { return m.active && applies(m, t); }); }
  function listOpts(src) {
    if (src === 'departments') return DB.departments.filter(isOn).map(function (d) { return [d.code, d.name]; });
    if (src === 'programs') return DB.programs.filter(isOn).map(function (p) { return [p.code, p.name]; });
    return [];
  }
  function typeOpts() { return DB.docTypes.filter(isOn).map(function (t) { return [t.code, t.name]; }); }

  /* ───────────── upload ───────────── */
  var OK_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff'];
  var SAMPLE_FILES = [
    {name: 'GradeCard_1BM22CS041_Sem5.pdf', size: 412000, hint: {name: 'Sahana Kulkarni'}},
    {name: 'PDC_1BM19EC027.tiff', size: 1380000, hint: {name: 'Nikhil Bhat'}},
    {name: 'scan_0043.jpg', size: 655000, hint: {}},
    {name: 'Circular_Makeup_Exam_Schedule.pdf', size: 228000, hint: {title: 'Schedule for makeup examinations'}},
    {name: 'results_backup.xlsx', size: 91000}
  ];
  function selFile() { return S.up.files.find(function (f) { return f.id === S.up.sel; }); }
  function missing(f) {
    var out = [];
    if (!f.meta.type) out.push('type');
    fieldsFor(f.meta.type).forEach(function (m) { if (m.required && !String(f.meta[m.key] == null ? '' : f.meta[m.key]).trim()) out.push(m.key); });
    return out;
  }
  function addFiles(list) {
    if (!list.length) return;
    list.forEach(function (x, i) {
      var ext = x.name.indexOf('.') >= 0 ? x.name.split('.').pop().toLowerCase() : '', ok = OK_EXT.indexOf(ext) >= 0;
      var f = {id: ++S.up.seq, name: x.name, sizeKB: Math.max(1, Math.round(x.size / 1024)), ext: ext, status: ok ? 'ocr' : 'error', meta: {}, ocr: {}, hint: x.hint || null, conf: 0};
      S.up.files.push(f);
      if (ok) setTimeout(function () { finishOcr(f); }, 900 + i * 450);
    });
    if (!selFile()) S.up.sel = (S.up.files.find(function (f) { return f.status !== 'error'; }) || S.up.files[0]).id;
    S.up.done = 0; S.up.showMiss = false;
    render();
  }
  // Stand-in for the OCR service: reads what it can from the file name. The real service reads the scan.
  function finishOcr(f) {
    if (S.up.files.indexOf(f) < 0) return;
    var n = f.name, m = f.meta, o = f.ocr, h = f.hint || {};
    var typ = /grade/i.test(n) ? 'GC' : /pdc|provisional/i.test(n) ? 'PDC' : /degree/i.test(n) ? 'DC' : /marks/i.test(n) ? 'MC' : /circular|notif/i.test(n) ? 'CIR' : /result/i.test(n) ? 'RS' : /record/i.test(n) ? 'SR' : '';
    if (typ && typeByCode(typ)) { m.type = typ; o.type = 'OCR'; }
    var usn = (n.match(/\d[A-Za-z]{2}(\d{2})(S|P)?([A-Za-z]{2})\d{2,3}/) || []);
    if (usn[0]) {
      m.usn = usn[0].toUpperCase(); o.usn = 'OCR';
      var code = usn[3].toUpperCase();
      if (deptOf(code)) { m.dept = code; o.dept = 'OCR'; }
      m.batch = 2000 + (+usn[1]); o.batch = 'From USN';
      m.prog = usn[2] === 'S' || usn[2] === 's' ? 'PG' : usn[2] ? 'PHD' : 'UG'; o.prog = 'From USN';
    }
    var sem = n.match(/sem(?:ester)?[ _-]?(\d)/i);
    if (sem) { m.sem = +sem[1]; o.sem = 'OCR'; }
    if (m.batch && m.sem) { var s = m.batch + Math.floor((m.sem - 1) / 2); m.ay = s + '-' + pad((s + 1) % 100); o.ay = 'From USN'; }
    if (h.name) { m.name = h.name; o.name = 'OCR'; }
    if (h.title) { m.title = h.title; o.title = 'OCR'; }
    f.conf = Object.keys(o).length ? 84 + (f.id * 7) % 14 : 0;
    f.status = 'ready';
    if (S.route.name !== 'upload') return;
    var list = $('#upfiles'), form = $('#upform');
    if (list) list.innerHTML = uploadFilesHTML();
    if (form && f.id === S.up.sel) form.innerHTML = uploadFormHTML();
    uploadSync();
  }
  function fileBadge(f) {
    if (f.status === 'error') return '<span class="badge badge-bad">' + icon('x') + 'Not supported</span>';
    if (f.status === 'ocr') return '<span class="badge badge-info badge-plain">Reading…</span>';
    return missing(f).length ? '<span class="badge badge-warn">' + icon('alert') + 'Needs details</span>' : '<span class="badge badge-ok">' + icon('check') + 'Ready</span>';
  }
  function uploadSummary() {
    var v = S.up.files.filter(function (f) { return f.status !== 'error'; });
    if (!v.length) return 'No files added yet';
    var busy = v.filter(function (f) { return f.status === 'ocr'; }).length;
    var need = v.filter(function (f) { return f.status === 'ready' && missing(f).length; }).length;
    var ready = v.length - busy - need;
    return ready + ' of ' + v.length + ' ready' + (need ? ' · ' + need + (need === 1 ? ' needs details' : ' need details') : '') + (busy ? ' · ' + busy + ' being read' : '');
  }
  function stepsInner() {
    var v = S.up.files.filter(function (f) { return f.status !== 'error'; });
    var step = !v.length ? 1 : v.every(function (f) { return f.status === 'ready' && !missing(f).length; }) ? 3 : 2;
    return ['Add files', 'Check OCR and metadata', 'Submit for approval'].map(function (l, i) {
      return `<li class="${i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''}"${i + 1 === step ? ' aria-current="step"' : ''}>${l}</li>`;
    }).join('');
  }
  function uploadSync() {
    S.up.files.forEach(function (f) { var el = $('[data-st="' + f.id + '"]'); if (el) el.innerHTML = fileBadge(f); });
    var s = $('#upsum'); if (s) s.textContent = uploadSummary();
    var st = $('#upsteps'); if (st) st.innerHTML = stepsInner();
  }
  function uploadFilesHTML() {
    var files = S.up.files;
    if (!files.length) return '<div class="empty" style="padding:28px 20px"><p>Files you add appear here. Each one is read by OCR before you check its details.</p></div>';
    return `<div class="card-h"><h2>Files in this batch (${files.length})</h2><button type="button" class="btn btn-sm btn-light" data-act="up-clear">Clear all</button></div>
      <ul class="filelist">${files.map(function (f) {
        return `<li class="filerow${f.id === S.up.sel ? ' sel' : ''}" tabindex="0" data-act="up-sel" data-id="${f.id}">${icon('file')}
          <span class="filemain"><span class="fname">${esc(f.name)}</span><span class="fsub">${bytes(f.sizeKB)}${f.status === 'error' ? ' · use PDF, JPG, PNG or TIFF' : ''}</span>${f.status === 'ocr' ? '<div class="ocrbar"><i></i></div>' : ''}</span>
          <span data-st="${f.id}">${fileBadge(f)}</span>
          <button type="button" class="iconbtn" data-act="up-remove" data-id="${f.id}" aria-label="Remove ${esc(f.name)}" title="Remove">${icon('x')}</button></li>`;
      }).join('')}</ul>
      <div class="upbar"><span id="upsum">${uploadSummary()}</span><button type="button" class="btn btn-primary" data-act="up-submit">Submit for approval</button></div>`;
  }
  function uploadFormHTML() {
    var f = selFile();
    if (!f) return '<div class="empty"><h2>No file selected</h2><p>Add files, then pick one to check what OCR extracted.</p></div>';
    var head = `<div class="card-h"><h2>${esc(f.name)}</h2>${f.status === 'ready' && f.conf ? `<span class="hint">OCR confidence ${f.conf}%</span>` : ''}</div>`;
    if (f.status === 'error') return head + '<div class="card-b"><div class="banner banner-bad" style="margin:0"><span>' + icon('alert') + ' This file type cannot be uploaded. Supported formats are PDF, JPG, PNG and TIFF. Remove it or convert it first.</span></div></div>';
    if (f.status === 'ocr') return head + '<div class="card-b"><p>Reading the document…</p><div class="ocrbar" style="margin-top:12px"><i></i></div><p class="hint" style="margin-top:12px">OCR looks for the student name, USN and department. You can correct anything it gets wrong before submitting.</p></div>';
    var miss = S.up.showMiss ? missing(f) : [], m = f.meta;
    function fld(key, label, req, ctl, wide) {
      var bad = miss.indexOf(key) >= 0;
      return `<div class="fld${wide ? ' wide' : ''}${bad ? ' miss' : ''}"><label for="u_${key}">${esc(label)}${req ? ' <span class="req">*</span>' : ''}${f.ocr[key] ? `<span class="ocrtag">${f.ocr[key]}</span>` : ''}</label>${ctl}${bad ? '<small>Required</small>' : ''}</div>`;
    }
    function opts(list, v) { return '<option value="">Select…</option>' + list.map(function (o) { return `<option value="${esc(o[0])}"${String(o[0]) === String(v == null ? '' : v) ? ' selected' : ''}>${esc(o[1])}</option>`; }).join(''); }
    var body = fld('type', 'Document type', true, `<select id="u_type" data-f="type">${opts(typeOpts(), m.type)}</select>`, true) +
      fieldsFor(m.type).map(function (x) {
        var v = m[x.key], ctl = x.type === 'list'
          ? `<select id="u_${x.key}" data-f="${x.key}">${opts(listOpts(x.source), v)}</select>`
          : `<input id="u_${x.key}" data-f="${x.key}" type="${x.type === 'number' ? 'number' : x.type === 'date' ? 'date' : 'text'}" value="${esc(v == null ? '' : v)}">`;
        return fld(x.key, x.label, x.required, ctl, x.key === 'title');
      }).join('');
    var none = !Object.keys(f.ocr).length;
    return head + `<div class="card-b">${none ? `<div class="banner banner-warn"><span>${icon('alert')} OCR could not read this scan. Enter the details by hand.</span></div>` : ''}
      <div class="formgrid">${body}</div>
      <p class="hint" style="margin-top:14px">Fields tagged OCR were read from the scan; “From USN” values were worked out from the USN. Check and correct them before submitting.</p></div>`;
  }
  function viewUpload() {
    var done = S.up.done ? `<div class="banner banner-ok"><span>${icon('check')} ${count(S.up.done, 'document')} submitted. ${S.up.done === 1 ? 'It stays' : 'They stay'} hidden from viewers until approved.</span>
      ${can('approve') ? '<span class="banner-acts"><a class="btn btn-sm btn-light" href="#/approvals">Go to approvals</a></span>' : ''}</div>` : '';
    return pagehead('Upload documents', 'Add scans one at a time or in bulk. Each file is read by OCR, then you confirm its details.') + `
<ol class="steps" id="upsteps">${stepsInner()}</ol>${done}
<div class="upgrid">
  <div class="stack">
    <div class="card"><div class="card-b"><div class="dropzone">${icon('upload')}
      <h2>Drag and drop files here</h2><p>PDF, JPG, PNG or TIFF · multi-page files supported · single or bulk</p>
      <div class="dropzone-acts"><label class="btn btn-primary" for="filepick">Browse files</label><button type="button" class="btn btn-light" data-act="up-sample">Add sample files</button></div>
      <input id="filepick" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff" data-change="pick" hidden>
    </div></div></div>
    <div class="card" id="upfiles">${uploadFilesHTML()}</div>
  </div>
  <div class="card" id="upform">${uploadFormHTML()}</div>
</div>`;
  }
  function docFromFile(f) {
    var m = f.meta, t = typeByCode(m.type), stu = t.link === 'student', wide = t.link === 'wide';
    var d = {id: 'DOC-' + pad(DB.docs.length + 1, 6), type: m.type, name: stu ? (m.name || '').trim() : '', usn: stu ? (m.usn || '').trim().toUpperCase() : '', title: stu ? '' : (m.title || '').trim(),
      dept: wide ? '' : (m.dept || ''), prog: wide ? '' : (m.prog || ''), batch: wide ? '' : (+m.batch || ''), sem: wide ? '' : (+m.sem || ''), ay: (m.ay || '').trim(),
      pages: 1, fmt: f.ext === 'pdf' ? 'PDF' : /^tif/.test(f.ext) ? 'TIFF' : f.ext === 'png' ? 'PNG' : 'JPG', sizeKB: f.sizeKB, conf: f.conf, status: 'Pending',
      uploaded: new Date(), by: me().id, approvedBy: '', approvedAt: null, rejectReason: '', extra: {}};
    DB.metaFields.forEach(function (x) { if (!x.core && m[x.key]) d.extra[x.key] = m[x.key]; });
    return d;
  }

  /* ───────────── approvals ───────────── */
  function approve(d) { d.status = 'Approved'; d.approvedBy = me().id; d.approvedAt = new Date(); d.rejectReason = ''; log('Approve', d.id); }
  function viewApprovals() {
    var A = S.appr;
    var pend = DB.docs.filter(function (d) { return d.status === 'Pending'; }).sort(function (a, b) { return a.uploaded - b.uploaded; });
    var appr = DB.docs.filter(function (d) { return d.status === 'Approved' && d.approvedAt; }).sort(function (a, b) { return b.approvedAt - a.approvedAt; }).slice(0, 25);
    var rej = DB.docs.filter(function (d) { return d.status === 'Rejected'; }).sort(function (a, b) { return b.uploaded - a.uploaded; });
    var sel = pend.filter(function (d) { return A.sel[d.id]; });
    var open = function (d) { return `<a class="btn btn-sm btn-light" href="#/doc/${esc(d.id)}">Open</a>`; };
    var dept = function (d) { return esc((deptOf(d.dept) || {}).short || 'All'); };
    var head, body, list = A.tab === 'pending' ? pend : A.tab === 'approved' ? appr : rej;
    if (A.tab === 'pending') {
      head = `<th class="c"><input type="checkbox" data-change="appr-all" aria-label="Select all"${pend.length && sel.length === pend.length ? ' checked' : ''}></th><th>Document</th><th>Student / title</th><th>Dept</th><th>Uploaded by</th><th>Uploaded</th><th class="num">OCR</th><th></th>`;
      body = pend.map(function (d) {
        return `<tr><td class="c"><input type="checkbox" data-change="appr-sel" data-id="${esc(d.id)}" aria-label="Select ${esc(d.id)}"${A.sel[d.id] ? ' checked' : ''}></td>
          <td>${docWhat(d)}</td><td>${docWho(d)}</td><td>${dept(d)}</td><td>${esc(userOf(d.by).name)}</td><td class="tnum">${dtm(d.uploaded)}</td>
          <td class="num tnum">${d.conf && d.conf < 88 ? '<span class="badge badge-warn badge-plain" title="Low OCR confidence: check the details against the scan">Low</span> ' : ''}${d.conf ? d.conf + '%' : '–'}</td>
          <td><span class="rowacts">${open(d)}<button type="button" class="btn btn-sm btn-primary" data-act="approve" data-id="${esc(d.id)}">Approve</button><button type="button" class="btn btn-sm btn-outline-danger" data-act="reject" data-id="${esc(d.id)}">Reject</button></span></td></tr>`;
      }).join('');
    } else if (A.tab === 'approved') {
      head = '<th>Document</th><th>Student / title</th><th>Dept</th><th>Uploaded by</th><th>Approved by</th><th>Approved</th><th></th>';
      body = appr.map(function (d) {
        return `<tr><td>${docWhat(d)}</td><td>${docWho(d)}</td><td>${dept(d)}</td><td>${esc(userOf(d.by).name)}</td><td>${esc(userOf(d.approvedBy).name)}</td><td class="tnum">${dtm(d.approvedAt)}</td><td><span class="rowacts">${open(d)}</span></td></tr>`;
      }).join('');
    } else {
      head = '<th>Document</th><th>Student / title</th><th>Uploaded by</th><th>Reason</th><th></th>';
      body = rej.map(function (d) {
        return `<tr><td>${docWhat(d)}</td><td>${docWho(d)}</td><td>${esc(userOf(d.by).name)}<span class="sub tnum">${dmy(d.uploaded)}</span></td><td>${esc(d.rejectReason)}</td><td><span class="rowacts">${open(d)}</span></td></tr>`;
      }).join('');
    }
    return pagehead('Approvals', 'Uploads stay hidden from viewers until an administrator approves them.',
      A.tab === 'pending' ? `<span class="muted">${sel.length} selected</span><button type="button" class="btn btn-primary" data-act="approve-sel"${sel.length ? '' : ' disabled'}>${icon('check')}Approve selected</button>` : '') +
      tabs('appr', A.tab, [['pending', 'Pending', pend.length], ['approved', 'Recently approved'], ['rejected', 'Rejected', rej.length]]) +
      `<div class="tabpanel">${list.length ? `<div class="tablewrap"><table class="tbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
        : `<div class="empty"><h2>${A.tab === 'pending' ? 'Nothing is waiting for approval' : 'Nothing to show'}</h2><p>${A.tab === 'pending' ? 'New uploads will appear here.' : ''}</p></div>`}</div>`;
  }

  /* ───────────── reports ───────────── */
  function reportDef() {
    var now = Date.now(), r = S.rep.range;
    var inRange = function (t) { return r === 'all' || now - t <= +r * DAY; };
    var docs = DB.docs.filter(function (d) { return (d.status === 'Approved' || d.status === 'Pending') && inRange(d.uploaded); });
    var aud = DB.audit.filter(function (a) { return inRange(a.t); });
    var c = function (arr, f) { return arr.filter(f).length; };
    var pendingOf = function (x) { return c(x, function (d) { return d.status === 'Pending'; }); };
    var sum = function (arr, f) { return arr.reduce(function (a, d) { return a + f(d); }, 0); };
    switch (S.rep.tab) {
      case 'batch':
        return {file: 'batch-wise', cols: [{h: 'Batch'}, {h: 'Students covered', n: 1}, {h: 'Pending approval', n: 1}, {h: 'Total documents', n: 1, bar: 1}],
          rows: uniq(docs.map(function (d) { return d.batch; }).filter(Boolean)).sort().map(function (b) {
            var x = docs.filter(function (d) { return d.batch === b; });
            return ['Batch ' + b, uniq(x.map(function (d) { return d.usn; }).filter(Boolean)).length, pendingOf(x), x.length];
          })};
      case 'type':
        return {file: 'document-type', cols: [{h: 'Document type'}, {h: 'Pages', n: 1}, {h: 'Avg. OCR confidence', n: 1, nosum: 1, f: function (v) { return v ? v + '%' : '–'; }}, {h: 'Pending approval', n: 1}, {h: 'Total documents', n: 1, bar: 1}],
          rows: DB.docTypes.map(function (t) {
            var x = docs.filter(function (d) { return d.type === t.code; });
            return [t.name, sum(x, function (d) { return d.pages; }), x.length ? Math.round(sum(x, function (d) { return d.conf; }) / x.length) : 0, pendingOf(x), x.length];
          }).sort(function (a, b) { return b[4] - a[4]; })};
      case 'user':
        return {file: 'user-activity', cols: [{h: 'User'}, {h: 'Role'}, {h: 'Uploads', n: 1, bar: 1}, {h: 'Approvals', n: 1}, {h: 'Views', n: 1}, {h: 'Downloads and prints', n: 1}, {h: 'Last sign-in'}],
          rows: DB.users.map(function (u) {
            var mine = aud.filter(function (a) { return a.user === u.id; });
            return [u.name, ROLE[u.role], c(docs, function (d) { return d.by === u.id; }), c(docs, function (d) { return d.approvedBy === u.id && d.status === 'Approved'; }),
              c(mine, function (a) { return a.action === 'View'; }), c(mine, function (a) { return a.action === 'Download' || a.action === 'Print'; }), dtm(u.lastLogin)];
          })};
      case 'storage':
        return {file: 'storage-utilisation', cols: [{h: 'Document type'}, {h: 'Files', n: 1}, {h: 'Pages', n: 1}, {h: 'Avg. file size', n: 1, nosum: 1, f: bytes}, {h: 'Storage used', n: 1, bar: 1, f: bytes}],
          rows: DB.docTypes.map(function (t) {
            var x = docs.filter(function (d) { return d.type === t.code; }), kb = sum(x, function (d) { return d.sizeKB; });
            return [t.name, x.length, sum(x, function (d) { return d.pages; }), x.length ? Math.round(kb / x.length) : 0, kb];
          }).sort(function (a, b) { return b[4] - a[4]; })};
      default:
        var wide = docs.filter(function (d) { return !d.dept; });
        return {file: 'department-wise', cols: [{h: 'Department'}, {h: 'UG', n: 1}, {h: 'PG', n: 1}, {h: 'Ph.D.', n: 1}, {h: 'Pending approval', n: 1}, {h: 'Total documents', n: 1, bar: 1}],
          rows: DB.departments.map(function (dp) {
            var x = docs.filter(function (d) { return d.dept === dp.code; });
            return [dp.name, c(x, function (d) { return d.prog === 'UG'; }), c(x, function (d) { return d.prog === 'PG'; }), c(x, function (d) { return d.prog === 'PHD'; }), pendingOf(x), x.length];
          }).concat([['College-wide (circulars)', 0, 0, 0, pendingOf(wide), wide.length]]).sort(function (a, b) { return b[5] - a[5]; })};
    }
  }
  function viewReports() {
    var R = reportDef(), bi = R.cols.findIndex(function (c) { return c.bar; });
    var max = Math.max.apply(null, R.rows.map(function (r) { return r[bi]; }).concat(1));
    var cell = function (c, v) { return c.f ? c.f(v) : c.n ? num(v) : esc(v); };
    var totals = R.cols.map(function (c, i) { return i === 0 ? 'Total' : c.n && !c.nosum ? cell(c, R.rows.reduce(function (a, r) { return a + r[i]; }, 0)) : ''; });
    return pagehead('Reports', 'Counts cover approved and pending documents.',
      `<button type="button" class="btn btn-light" data-act="rep-print">${icon('print')}Print</button><button type="button" class="btn btn-primary" data-act="rep-csv">${icon('download')}Export CSV</button>`) + `
<div class="toolbar"><label class="inline">Uploaded
  <select data-change="rep-range">${[['all', 'All time'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months']].map(function (o) { return `<option value="${o[0]}"${o[0] === S.rep.range ? ' selected' : ''}>${o[1]}</option>`; }).join('')}</select></label></div>
${tabs('rep', S.rep.tab, [['dept', 'Department-wise'], ['batch', 'Batch-wise'], ['type', 'Document type'], ['user', 'User activity'], ['storage', 'Storage utilisation']])}
<div class="tabpanel"><div class="tablewrap"><table class="tbl">
  <thead><tr>${R.cols.map(function (c) { return `<th${c.n ? ' class="num"' : ''}>${c.h}</th>`; }).join('')}<th>Share</th></tr></thead>
  <tbody>${R.rows.map(function (r) {
    return `<tr>${R.cols.map(function (c, i) { return `<td${c.n ? ' class="num"' : ''}>${i === 0 ? '<strong>' + esc(r[i]) + '</strong>' : cell(c, r[i])}</td>`; }).join('')}<td class="sharecell">${r[bi] ? `<i class="sharebar" style="width:${(r[bi] / max * 100).toFixed(1)}%"></i>` : ''}</td></tr>`;
  }).join('')}</tbody>
  <tfoot><tr>${totals.map(function (t, i) { return `<td${R.cols[i].n ? ' class="num"' : ''}>${t}</td>`; }).join('')}<td></td></tr></tfoot>
</table></div></div>`;
  }
  function csv(name, head, rows) {
    var q = function (v) { var s = String(v == null ? '' : v); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    var text = [head].concat(rows).map(function (r) { return r.map(q).join(','); }).join('\r\n');
    var a = document.createElement('a'), url = URL.createObjectURL(new Blob(['\ufeff' + text], {type: 'text/csv'}));
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /* ───────────── masters ───────────── */
  var LINK = {student: 'One student', group: 'Department and batch', wide: 'Whole college'};
  var SCOPE = {student: 'Student documents', general: 'Other documents', all: 'All documents'};
  function docsWhere(f) { return num(DB.docs.filter(function (d) { return d.status !== 'Deleted' && f(d); }).length); }
  var MASTER = {
    departments: {label: 'Departments', one: 'department', list: function () { return DB.departments; },
      cols: ['Code', 'Short name', 'Department', 'Documents', 'Status'],
      row: function (x) { return [esc(x.code), esc(x.short), '<strong>' + esc(x.name) + '</strong>', docsWhere(function (d) { return d.dept === x.code; }), activeBadge(x)]; },
      fields: function (x) { return [{key: 'code', label: 'Code (as it appears in the USN)', required: true, value: x.code, readonly: !!x.code, placeholder: 'e.g. AI'},
        {key: 'short', label: 'Short name', required: true, value: x.short, placeholder: 'e.g. AIML'}, {key: 'name', label: 'Department name', required: true, value: x.name}]; },
      apply: function (x, v) { x.code = v.code.toUpperCase(); x.short = v.short; x.name = v.name; }},
    programs: {label: 'Programs', one: 'program', list: function () { return DB.programs; },
      cols: ['Code', 'Program', 'Semesters', 'Documents', 'Status'],
      row: function (x) { return [esc(x.code), '<strong>' + esc(x.name) + '</strong>', x.sems || '–', docsWhere(function (d) { return d.prog === x.code; }), activeBadge(x)]; },
      fields: function (x) { return [{key: 'code', label: 'Code', required: true, value: x.code, readonly: !!x.code, placeholder: 'e.g. MCA'}, {key: 'name', label: 'Program name', required: true, value: x.name},
        {key: 'sems', label: 'Number of semesters', type: 'number', value: x.sems}]; },
      apply: function (x, v) { x.code = v.code.toUpperCase(); x.short = x.short || x.code; x.name = v.name; x.sems = +v.sems || 0; }},
    doctypes: {label: 'Document types', one: 'document type', list: function () { return DB.docTypes; },
      cols: ['Code', 'Document type', 'Belongs to', 'Documents', 'Status'],
      row: function (x) { return [esc(x.code), '<strong>' + esc(x.name) + '</strong>', LINK[x.link], docsWhere(function (d) { return d.type === x.code; }), activeBadge(x)]; },
      fields: function (x) { return [{key: 'code', label: 'Code', required: true, value: x.code, readonly: !!x.code, placeholder: 'e.g. TR'}, {key: 'name', label: 'Document type', required: true, value: x.name, placeholder: 'e.g. Transcript'},
        {key: 'link', label: 'Each document belongs to', type: 'select', value: x.link || 'student', options: Object.keys(LINK).map(function (k) { return [k, LINK[k]]; }), hint: 'Decides which metadata fields are asked for at upload.'}]; },
      apply: function (x, v) { x.code = v.code.toUpperCase(); x.name = v.name; x.link = v.link; }},
    fields: {label: 'Metadata fields', one: 'metadata field', list: function () { return DB.metaFields; },
      cols: ['Field', 'Type', 'Applies to', 'Required', 'Searchable', 'Kind', 'Status'],
      row: function (x) { return ['<strong>' + esc(x.label) + '</strong>', x.type === 'list' ? 'List' : x.type[0].toUpperCase() + x.type.slice(1), SCOPE[x.scope], x.required ? 'Yes' : 'No', x.searchable ? 'Yes' : 'No',
        x.core ? '<span class="badge badge-info badge-plain">Core</span>' : '<span class="badge badge-mute badge-plain">Custom</span>', activeBadge(x)]; },
      fields: function (x) { return [{key: 'label', label: 'Field name', required: true, value: x.label, placeholder: 'e.g. Certificate serial no.'},
        {key: 'type', label: 'Type', type: 'select', value: x.type || 'text', options: [['text', 'Text'], ['number', 'Number'], ['date', 'Date']]},
        {key: 'scope', label: 'Applies to', type: 'select', value: x.scope || 'student', options: Object.keys(SCOPE).map(function (k) { return [k, SCOPE[k]]; })},
        {key: 'required', label: 'Required at upload', type: 'check', value: x.required}, {key: 'searchable', label: 'Show as a search filter', type: 'check', value: x.searchable !== false}]; },
      apply: function (x, v) {
        x.label = v.label; x.type = v.type; x.scope = v.scope; x.required = v.required; x.searchable = v.searchable;
        if (!x.key) { x.key = 'c_' + v.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') + '_' + DB.metaFields.length; x.core = false; x.ocr = false; }
      }}
  };
  function viewMasters() {
    var M = MASTER[S.masterTab], list = M.list();
    return pagehead('Masters', 'Add departments, programs, document types and metadata fields here. No code change is needed.',
      `<button type="button" class="btn btn-primary" data-act="master-add">${icon('plus')}Add ${M.one}</button>`) +
      tabs('master', S.masterTab, Object.keys(MASTER).map(function (k) { return [k, MASTER[k].label, MASTER[k].list().length]; })) + `
<div class="tabpanel"><div class="tablewrap"><table class="tbl"><thead><tr>${M.cols.map(function (c) { return `<th${c === 'Documents' ? ' class="num"' : ''}>${c}</th>`; }).join('')}<th></th></tr></thead>
<tbody>${list.map(function (x, i) {
  var cells = M.row(x), lock = x.core === true;
  return `<tr>${cells.map(function (c, j) { return `<td${M.cols[j] === 'Documents' ? ' class="num"' : ''}>${c}</td>`; }).join('')}
    <td><span class="rowacts"><button type="button" class="btn btn-sm btn-light" data-act="master-edit" data-i="${i}"${lock ? ' disabled title="Core fields are fixed"' : ''}>Edit</button>
    <button type="button" class="btn btn-sm btn-light" data-act="master-toggle" data-i="${i}"${lock ? ' disabled title="Core fields are fixed"' : ''}>${x.active ? 'Deactivate' : 'Activate'}</button></span></td></tr>`;
}).join('')}</tbody></table></div></div>`;
  }

  /* ───────────── users and permissions ───────────── */
  var PERMS = [['search', 'Search and view documents'], ['download', 'Download documents'], ['print', 'Print documents'], ['upload', 'Upload documents and run OCR'],
    ['editmeta', 'Edit document metadata'], ['approve', 'Approve or reject uploads'], ['reports', 'Dashboard and reports'],
    ['masters', 'Manage departments, programs, document types and metadata fields'], ['users', 'Manage users and permissions'], ['audit', 'View audit logs'],
    ['delete', 'Archive or delete documents'], ['storage', 'Storage, backup and security settings']];
  function userFields(u) {
    return [{key: 'name', label: 'Full name', required: true, value: u.name}, {key: 'username', label: 'Username', required: true, value: u.username, placeholder: 'e.g. first.last'},
      {key: 'role', label: 'Role', type: 'select', value: u.role || 'viewer', options: ['super', 'admin', 'viewer'].map(function (r) { return [r, ROLE[r]]; })},
      {key: 'dept', label: 'Department access', type: 'select', value: u.dept || '', options: [['', 'All departments']].concat(DB.departments.filter(isOn).map(function (d) { return [d.code, d.name]; }))},
      {key: 'mfa', label: 'Require a one-time password at sign-in (MFA)', type: 'check', value: u.mfa}];
  }
  function viewUsers() {
    var self = me();
    return pagehead('Users and permissions', 'Create accounts, set each person’s role and control what every role may do.',
      `<button type="button" class="btn btn-primary" data-act="user-add">${icon('plus')}Add user</button>`) + `
<div class="stack">
<div class="card"><div class="tablewrap"><table class="tbl"><thead><tr><th>User</th><th>Role</th><th>Department access</th><th>MFA</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead>
<tbody>${DB.users.map(function (u, i) {
  return `<tr><td><strong>${esc(u.name)}</strong><span class="sub">${esc(u.username)}</span></td><td>${ROLE[u.role]}</td><td>${esc((deptOf(u.dept) || {}).name || 'All departments')}</td>
    <td>${u.mfa ? 'On' : 'Off'}</td><td class="tnum">${u.lastLogin ? dtm(u.lastLogin) : 'Never'}</td><td>${activeBadge(u)}</td>
    <td><span class="rowacts"><button type="button" class="btn btn-sm btn-light" data-act="user-edit" data-i="${i}">Edit</button>
    <button type="button" class="btn btn-sm btn-light" data-act="user-reset" data-i="${i}">Reset password</button>
    <button type="button" class="btn btn-sm btn-light" data-act="user-toggle" data-i="${i}"${u === self ? ' disabled title="You cannot deactivate your own account"' : ''}>${u.active ? 'Deactivate' : 'Activate'}</button></span></td></tr>`;
}).join('')}</tbody></table></div></div>
<div class="card"><div class="card-h"><h2>Role permissions</h2><span class="hint">Changes apply at once. Switch “View as” in the top bar to see the effect.</span></div>
<div class="tablewrap"><table class="tbl"><thead><tr><th>Permission</th>${['super', 'admin', 'viewer'].map(function (r) { return `<th class="c">${ROLE[r]}</th>`; }).join('')}</tr></thead>
<tbody>${PERMS.map(function (p) {
  return `<tr><td>${p[1]}</td>${['super', 'admin', 'viewer'].map(function (r) {
    return `<td class="c"><input type="checkbox" data-change="perm" data-role="${r}" data-perm="${p[0]}" aria-label="${ROLE[r]}: ${p[1]}"${DB.perms[r][p[0]] ? ' checked' : ''}${r === 'super' ? ' disabled' : ''}></td>`;
  }).join('')}</tr>`;
}).join('')}</tbody></table></div></div>
</div>`;
  }

  /* ───────────── audit log ───────────── */
  var ACT_CLS = {Approve: 'ok', Reject: 'bad', Delete: 'bad', Archive: 'warn', Upload: 'info', 'Edit metadata': 'info'};
  function auditList() {
    var A = S.audit, now = Date.now();
    return DB.audit.filter(function (a) { return (!A.user || a.user === A.user) && (!A.action || a.action === A.action) && (A.range === 'all' || now - a.t <= +A.range * DAY); });
  }
  function viewAudit() {
    var A = S.audit, list = auditList(), size = 20, pages = Math.max(1, Math.ceil(list.length / size));
    if (A.page > pages) A.page = pages;
    var rows = list.slice((A.page - 1) * size, A.page * size);
    var opt = function (list, cur) { return list.map(function (o) { return `<option value="${esc(o[0])}"${o[0] === cur ? ' selected' : ''}>${esc(o[1])}</option>`; }).join(''); };
    return pagehead('Audit log', 'Every sign-in, upload, approval, view, download and change is recorded and cannot be edited.',
      `<button type="button" class="btn btn-primary" data-act="audit-csv">${icon('download')}Export CSV</button>`) + `
<div class="toolbar">
  <label class="inline">User <select data-change="audit-f" data-k="user">${opt([['', 'Everyone']].concat(DB.users.map(function (u) { return [u.id, u.name]; })).concat([['system', 'System']]), A.user)}</select></label>
  <label class="inline">Action <select data-change="audit-f" data-k="action">${opt([['', 'All actions']].concat(uniq(DB.audit.map(function (a) { return a.action; })).sort().map(function (a) { return [a, a]; })), A.action)}</select></label>
  <label class="inline">Period <select data-change="audit-f" data-k="range">${opt([['7', 'Last 7 days'], ['30', 'Last 30 days'], ['all', 'All time']], A.range)}</select></label>
</div>
<div class="card">${rows.length ? `<div class="tablewrap"><table class="tbl"><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Document</th><th>Details</th><th>IP address</th></tr></thead>
<tbody>${rows.map(function (a) {
  var u = userOf(a.user);
  return `<tr><td class="tnum">${dtm(a.t)}</td><td><strong>${esc(u.name)}</strong><span class="sub">${ROLE[u.role] || ''}</span></td>
    <td><span class="badge badge-${ACT_CLS[a.action] || 'mute'} badge-plain">${esc(a.action)}</span></td>
    <td class="mono">${a.target ? (docById(a.target) ? `<a href="#/doc/${esc(a.target)}">${esc(a.target)}</a>` : esc(a.target)) : '–'}</td><td>${esc(a.detail) || '–'}</td><td class="mono">${esc(a.ip) || '–'}</td></tr>`;
}).join('')}</tbody></table></div>${pager(list.length, A.page, size, 'audit-page')}` : '<div class="empty"><h2>No entries for these filters</h2></div>'}</div>`;
  }

  /* ───────────── settings ───────────── */
  function viewSettings() {
    var st = DB.settings, b = st.backup, sec = st.security;
    var usedKB = DB.docs.filter(function (d) { return d.status !== 'Deleted'; }).reduce(function (a, d) { return a + d.sizeKB; }, 0), pct = usedKB / (st.capacityGB * 1048576) * 100;
    var modes = [['onprem', 'On-premise', 'Files stay on the college’s own servers.'], ['cloud', 'Cloud', 'Files are held with a cloud storage provider.'], ['hybrid', 'Hybrid', 'On-premise primary copy, with a cloud copy for recovery.']];
    var inp = function (id, name, label, val, type, hint) { return `<div class="fld"><label for="${id}">${label}</label><input id="${id}" name="${name}" type="${type || 'number'}" value="${esc(val)}"${type ? '' : ' min="0"'}>${hint ? `<small>${hint}</small>` : ''}</div>`; };
    return pagehead('Settings', 'Storage, backup and security for the whole system.') + `
<div class="stack">
<form class="card" data-form="set-storage"><div class="card-h"><h2>Storage</h2><span class="hint">${bytes(usedKB)} used of ${num(st.capacityGB)} GB</span></div>
  <div class="card-b stack" style="gap:16px">
    <div class="optcards">${modes.map(function (m) { return `<label class="optcard"><input type="radio" name="mode" value="${m[0]}"${st.storageMode === m[0] ? ' checked' : ''}><span><strong>${m[1]}</strong><span>${m[2]}</span></span></label>`; }).join('')}</div>
    <div><div class="meter" role="img" aria-label="${pct.toFixed(1)}% of allocated storage used"><i style="width:${Math.min(100, pct).toFixed(2)}%"></i></div><span class="hint">${pct < 0.1 ? 'Under 0.1' : pct.toFixed(1)}% of allocated space in use. See Reports › Storage utilisation for the breakdown.</span></div>
    <div class="formgrid">${inp('s_cap', 'capacityGB', 'Allocated capacity (GB)', st.capacityGB)}</div>
  </div><div class="card-f"><button class="btn btn-primary">Save storage settings</button></div></form>
<form class="card" data-form="set-backup"><div class="card-h"><h2>Backup and recovery</h2><span>${b.lastStatus === 'Completed' ? statusBadge('Approved').replace('Approved', 'Last backup completed') : ''}</span></div>
  <div class="card-b"><div class="formgrid">
    ${inp('s_bt', 'time', 'Automatic backup runs daily at', b.time, 'time')}
    <div class="fld"><label>Last backup</label><input type="text" value="${dtm(b.last)}" readonly></div>
    ${inp('s_kd', 'keepDaily', 'Keep daily backups for (days)', b.keepDaily)}${inp('s_km', 'keepMonthly', 'Keep monthly backups for (months)', b.keepMonthly)}
  </div></div><div class="card-f"><button type="button" class="btn btn-light" data-act="backup-now">Run backup now</button><button class="btn btn-primary">Save backup settings</button></div></form>
<form class="card" data-form="set-security"><div class="card-h"><h2>Security</h2></div>
  <div class="card-b"><div class="formgrid">
    ${inp('s_ml', 'minLen', 'Minimum password length', sec.minLen)}${inp('s_ex', 'expiryDays', 'Password expires after (days)', sec.expiryDays, '', '0 means passwords never expire.')}
    ${inp('s_lo', 'lockout', 'Lock account after failed attempts', sec.lockout)}${inp('s_se', 'sessionMin', 'Sign out after inactivity (minutes)', sec.sessionMin)}
    <div class="fld"><label for="s_mfa">Multi-factor authentication</label><select id="s_mfa" name="mfa">${[['off', 'Off'], ['super', 'Required for Super Administrators'], ['staff', 'Required for administrators and uploaders'], ['all', 'Required for everyone']].map(function (o) { return `<option value="${o[0]}"${sec.mfa === o[0] ? ' selected' : ''}>${o[1]}</option>`; }).join('')}</select></div>
    <div class="fld" style="justify-content:flex-end"><label class="check"><input type="checkbox" name="mixed"${sec.mixed ? ' checked' : ''}> Require upper case, lower case, a digit and a symbol</label></div>
  </div><p class="hint" style="margin-top:14px">All traffic uses HTTPS and files are encrypted at rest. These two are fixed and cannot be switched off here.</p></div>
  <div class="card-f"><button class="btn btn-primary">Save security settings</button></div></form>
</div>`;
  }

  /* ───────────── toast, modal ───────────── */
  function toast(msg, kind) {
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || ''); el.textContent = msg;
    $('#toast-root').appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 3400);
    setTimeout(function () { el.remove(); }, 3900);
  }
  var modalCb = null;
  function closeModal() { $('#modal-root').innerHTML = ''; modalCb = null; }
  function field(f) {
    var id = 'f_' + f.key, req = f.required ? ' required' : '', v = f.value == null ? '' : f.value, ctl;
    if (f.type === 'check') return `<label class="check"><input type="checkbox" name="${f.key}"${f.value ? ' checked' : ''}> ${esc(f.label)}</label>`;
    if (f.type === 'select') ctl = `<select id="${id}" name="${f.key}"${req}>${f.options.map(function (o) { return `<option value="${esc(o[0])}"${String(o[0]) === String(v) ? ' selected' : ''}>${esc(o[1])}</option>`; }).join('')}</select>`;
    else if (f.type === 'textarea') ctl = `<textarea id="${id}" name="${f.key}" rows="3"${req} placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
    else ctl = `<input id="${id}" name="${f.key}" type="${f.type || 'text'}" value="${esc(v)}"${req}${f.readonly ? ' readonly' : ''} placeholder="${esc(f.placeholder || '')}">`;
    return `<div class="fld"><label for="${id}">${esc(f.label)}${f.required ? ' <span class="req">*</span>' : ''}</label>${ctl}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</div>`;
  }
  // o: {title, intro (trusted HTML), fields, submit, danger, onSubmit(values)}
  function formModal(o) {
    $('#modal-root').innerHTML = `<div class="modal-back" data-act="modal-back"><div class="modal" role="dialog" aria-modal="true" aria-label="${esc(o.title)}"><form data-form="modal">
      <div class="modal-h"><h2>${esc(o.title)}</h2><button type="button" class="iconbtn" data-act="modal-close" aria-label="Close">${icon('x')}</button></div>
      <div class="modal-b">${o.intro ? `<p>${o.intro}</p>` : ''}${(o.fields || []).map(field).join('')}</div>
      <div class="modal-f"><button type="button" class="btn btn-light" data-act="modal-close">Cancel</button><button class="btn ${o.danger ? 'btn-danger' : 'btn-primary'}">${esc(o.submit || 'Save')}</button></div>
    </form></div></div>`;
    modalCb = o.onSubmit;
    var first = $('#modal-root input:not([readonly]), #modal-root select, #modal-root textarea') || $('#modal-root .modal-f .btn:last-child');
    if (first) first.focus();
  }
  function formVals(form) {
    var o = {};
    $$('input,select,textarea', form).forEach(function (el) {
      if (!el.name) return;
      if (el.type === 'checkbox') o[el.name] = el.checked;
      else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
      else o[el.name] = el.value.trim();
    });
    return o;
  }

  /* ───────────── actions ───────────── */
  var ACT = {}, FORM = {}, CHG = {};

  ACT.signout = function () { go('login'); };
  ACT['modal-close'] = closeModal;
  ACT['modal-back'] = function (t, e) { if (e.target === t) closeModal(); };
  ACT.tab = function (t) {
    var g = t.dataset.g, v = t.dataset.v;
    if (g === 'doc') S.docTab = v; else if (g === 'appr') S.appr.tab = v; else if (g === 'rep') S.rep.tab = v; else if (g === 'master') S.masterTab = v;
    render();
  };
  ACT.open = function (t) { go('doc/' + t.dataset.id); };
  ACT['open-report'] = function (t) { S.rep.tab = t.dataset.v; go('reports'); };

  FORM.login = function (f, v) { setRole(v.role); go(home()); };
  FORM.quick = function (f, v) { S.q = v.kw ? {kw: v.kw} : {}; S.page = 1; go('search'); };
  CHG.role = function (el) {
    setRole(el.value);
    var cur = NAV.find(function (n) { return n.r === S.route.name; });
    if (S.route.name === 'doc' || (cur && can(cur.perm))) render(); else go(home());
  };

  /* search */
  FORM.search = function (f, v) { var q = {}; Object.keys(v).forEach(function (k) { if (v[k]) q[k] = v[k]; }); S.q = q; S.page = 1; render(); };
  ACT['search-reset'] = function () { S.q = {}; S.page = 1; render(); };
  ACT['chip-x'] = function (t) { delete S.q[t.dataset.k]; S.page = 1; render(); };
  ACT.sort = function (t) { var k = t.dataset.key; S.sort = {key: k, dir: S.sort.key === k ? -S.sort.dir : (k === 'uploaded' ? -1 : 1)}; S.page = 1; render(); };
  ACT.page = function (t) { S.page = +t.dataset.p; render(); window.scrollTo(0, 0); };

  /* viewer */
  ACT.zoom = function (t) { S.viewer.zoom = Math.max(0.5, Math.min(2.5, +(S.viewer.zoom + (+t.dataset.d)).toFixed(2))); applyViewer(); };
  ACT.fit = function () { S.viewer.zoom = 1; S.viewer.rot = 0; applyViewer(); };
  ACT.rotate = function () { S.viewer.rot += 90; applyViewer(); };
  ACT.vpage = function (t) { var d = docById(S.route.arg); S.viewer.page = Math.max(1, Math.min(d.pages, S.viewer.page + (+t.dataset.d))); applyViewer(); };
  ACT.print = function () { var d = docById(S.route.arg); log('Print', d.id); toast('Print recorded for ' + d.id + '. The prototype does not send anything to a printer.'); if (S.docTab === 'activity') render(); };
  ACT.download = function () { var d = docById(S.route.arg); log('Download', d.id); toast('Download recorded for ' + d.id + '. The prototype has no file to save.'); if (S.docTab === 'activity') render(); };
  ACT['doc-edit'] = function () {
    var d = docById(S.route.arg), t = typeOf(d);
    var fields = DB.metaFields.filter(function (m) { return m.active && applies(m, t); }).map(function (m) {
      var f = {key: m.key, label: m.label, value: getv(d, m), required: m.required};
      if (m.type === 'list') { f.type = 'select'; f.options = [['', 'Select…']].concat(listOpts(m.source)); }
      else if (m.type !== 'text') f.type = m.type;
      return f;
    });
    formModal({title: 'Edit metadata · ' + d.id, fields: fields, submit: 'Save changes', onSubmit: function (v) {
      DB.metaFields.forEach(function (m) {
        if (!(m.key in v)) return;
        var val = m.type === 'number' ? (+v[m.key] || '') : m.key === 'usn' ? v[m.key].toUpperCase() : v[m.key];
        if (m.core) d[m.key] = val; else d.extra[m.key] = val;
      });
      log('Edit metadata', d.id); toast('Metadata saved for ' + d.id + '.', 'ok'); render();
    }});
  };
  ACT['doc-archive'] = function () {
    var d = docById(S.route.arg);
    formModal({title: 'Archive this document?', intro: 'The document is kept, but it no longer appears in search for administrators or viewers. A Super Administrator can restore it.', submit: 'Archive', onSubmit: function () {
      d.status = 'Archived'; log('Archive', d.id); toast(d.id + ' archived.'); render();
    }});
  };
  ACT['doc-restore'] = function () { var d = docById(S.route.arg); d.status = 'Approved'; log('Restore', d.id); toast(d.id + ' restored.', 'ok'); render(); };
  ACT['doc-delete'] = function () {
    var d = docById(S.route.arg);
    formModal({title: 'Delete ' + d.id + ' permanently?', intro: 'This removes the scan and its metadata. It cannot be undone. The deletion and your reason stay in the audit log.',
      fields: [{key: 'reason', label: 'Reason for deleting', type: 'textarea', required: true}], submit: 'Delete permanently', danger: true, onSubmit: function (v) {
        d.status = 'Deleted'; log('Delete', d.id, v.reason); toast(d.id + ' deleted.'); go('search');
      }});
  };

  /* approvals */
  ACT.approve = function (t) { var d = docById(t.dataset.id); approve(d); delete S.appr.sel[d.id]; toast(d.id + ' approved. It is now visible in search.', 'ok'); render(); };
  ACT.reject = function (t) {
    var d = docById(t.dataset.id);
    formModal({title: 'Reject ' + d.id, intro: 'The uploader sees this reason and can upload a corrected scan.', fields: [{key: 'reason', label: 'Reason', type: 'textarea', required: true, placeholder: 'e.g. Scan is cut off at the bottom'}],
      submit: 'Reject upload', danger: true, onSubmit: function (v) {
        d.status = 'Rejected'; d.rejectReason = v.reason; d.approvedBy = me().id; delete S.appr.sel[d.id]; log('Reject', d.id, v.reason); toast(d.id + ' rejected.'); render();
      }});
  };
  ACT['approve-sel'] = function () {
    var list = DB.docs.filter(function (d) { return d.status === 'Pending' && S.appr.sel[d.id]; });
    list.forEach(approve); S.appr.sel = {};
    toast(count(list.length, 'document') + ' approved.', 'ok'); render();
  };
  CHG['appr-sel'] = function (el) { if (el.checked) S.appr.sel[el.dataset.id] = true; else delete S.appr.sel[el.dataset.id]; render(); };
  CHG['appr-all'] = function (el) { S.appr.sel = {}; if (el.checked) DB.docs.forEach(function (d) { if (d.status === 'Pending') S.appr.sel[d.id] = true; }); render(); };

  /* upload */
  CHG.pick = function (el) { addFiles(Array.prototype.map.call(el.files, function (f) { return {name: f.name, size: f.size}; })); };
  ACT['up-sample'] = function () { addFiles(SAMPLE_FILES); };
  ACT['up-sel'] = function (t) { S.up.sel = +t.dataset.id; render(); };
  ACT['up-remove'] = function (t) {
    var id = +t.dataset.id;
    S.up.files = S.up.files.filter(function (f) { return f.id !== id; });
    if (S.up.sel === id) S.up.sel = S.up.files.length ? S.up.files[0].id : null;
    render();
  };
  ACT['up-clear'] = function () { S.up.files = []; S.up.sel = null; S.up.showMiss = false; render(); };
  ACT['up-submit'] = function () {
    var valid = S.up.files.filter(function (f) { return f.status !== 'error'; });
    if (!valid.length) return toast('Add at least one supported file first.', 'bad');
    if (valid.some(function (f) { return f.status === 'ocr'; })) return toast('Some files are still being read. Try again in a moment.', 'bad');
    var bad = valid.filter(function (f) { return missing(f).length; });
    if (bad.length) {
      S.up.showMiss = true; S.up.sel = bad[0].id; render();
      return toast(count(bad.length, 'file needs', 'files need') + ' required details before you can submit.', 'bad');
    }
    valid.forEach(function (f) { var d = docFromFile(f); DB.docs.push(d); log('Upload', d.id, d.fmt + ', ' + f.name); });
    var skipped = S.up.files.length - valid.length;
    S.up.files = []; S.up.sel = null; S.up.showMiss = false; S.up.done = valid.length;
    toast(count(valid.length, 'document') + ' submitted for approval.' + (skipped ? ' ' + count(skipped, 'unsupported file was', 'unsupported files were') + ' left out.' : ''), 'ok');
    render();
  };

  /* reports */
  CHG['rep-range'] = function (el) { S.rep.range = el.value; render(); };
  ACT['rep-print'] = function () { window.print(); };
  ACT['rep-csv'] = function () {
    var R = reportDef();
    csv('dedms-' + R.file + '-report.csv', R.cols.map(function (c) { return c.h; }), R.rows.map(function (r) { return r.map(function (v, i) { return R.cols[i].f ? R.cols[i].f(v) : v; }); }));
    log('Report export', '', R.file); toast('Report exported as CSV.', 'ok');
  };

  /* masters */
  function masterForm(x, isNew) {
    var M = MASTER[S.masterTab];
    formModal({title: (isNew ? 'Add ' : 'Edit ') + M.one, fields: M.fields(x), submit: isNew ? 'Add ' + M.one : 'Save changes', onSubmit: function (v) {
      if (isNew && v.code && M.list().some(function (y) { return y.code === v.code.toUpperCase(); })) return toast('The code ' + v.code.toUpperCase() + ' is already in use.', 'bad');
      M.apply(x, v);
      if (isNew) { x.active = true; M.list().push(x); }
      log('Master change', '', (isNew ? 'Added ' : 'Edited ') + M.one + ' "' + (x.name || x.label) + '"');
      toast((isNew ? 'Added ' : 'Saved ') + (x.name || x.label).replace(/\.$/, '') + '.', 'ok'); render();
    }});
  }
  ACT['master-add'] = function () { masterForm({}, true); };
  ACT['master-edit'] = function (t) { masterForm(MASTER[S.masterTab].list()[+t.dataset.i], false); };
  ACT['master-toggle'] = function (t) {
    var x = MASTER[S.masterTab].list()[+t.dataset.i];
    x.active = !x.active;
    log('Master change', '', (x.active ? 'Activated ' : 'Deactivated ') + MASTER[S.masterTab].one + ' "' + (x.name || x.label) + '"');
    toast((x.name || x.label) + (x.active ? ' activated.' : ' deactivated. Existing documents keep it; it is no longer offered for new uploads.')); render();
  };

  /* users */
  function userForm(u, isNew) {
    formModal({title: isNew ? 'Add user' : 'Edit user · ' + u.name, intro: isNew ? 'A temporary password is issued. The user must change it at first sign-in.' : '', fields: userFields(u), submit: isNew ? 'Add user' : 'Save changes', onSubmit: function (v) {
      if (DB.users.some(function (y) { return y !== u && y.username === v.username; })) return toast('The username ' + v.username + ' is already taken.', 'bad');
      u.name = v.name; u.username = v.username; u.role = v.role; u.dept = v.dept; u.mfa = v.mfa;
      if (isNew) { u.id = 'u' + (DB.users.length + 1); u.active = true; u.lastLogin = null; DB.users.push(u); }
      log('User change', '', (isNew ? 'Created user ' : 'Edited user ') + u.username + ' (' + ROLE[u.role] + ')');
      toast((isNew ? 'Added ' : 'Saved ') + u.name + '.', 'ok'); render();
    }});
  }
  ACT['user-add'] = function () { userForm({}, true); };
  ACT['user-edit'] = function (t) { userForm(DB.users[+t.dataset.i], false); };
  ACT['user-reset'] = function (t) { var u = DB.users[+t.dataset.i]; log('User change', '', 'Reset password for ' + u.username); toast('Temporary password issued for ' + u.name + '. It must be changed at next sign-in.'); };
  ACT['user-toggle'] = function (t) {
    var u = DB.users[+t.dataset.i];
    u.active = !u.active; log('User change', '', (u.active ? 'Activated ' : 'Deactivated ') + u.username);
    toast(u.name + (u.active ? ' can sign in again.' : ' can no longer sign in.')); render();
  };
  CHG.perm = function (el) {
    var label = PERMS.find(function (p) { return p[0] === el.dataset.perm; })[1];
    DB.perms[el.dataset.role][el.dataset.perm] = el.checked;
    log('Permission change', '', ROLE[el.dataset.role] + ': ' + label + (el.checked ? ' allowed' : ' removed'));
    toast(ROLE[el.dataset.role] + ' ' + (el.checked ? 'can now: ' : 'can no longer: ') + label.toLowerCase() + '.');
  };

  /* audit */
  CHG['audit-f'] = function (el) { S.audit[el.dataset.k] = el.value; S.audit.page = 1; render(); };
  ACT['audit-page'] = function (t) { S.audit.page = +t.dataset.p; render(); window.scrollTo(0, 0); };
  ACT['audit-csv'] = function () {
    csv('dedms-audit-log.csv', ['Time', 'User', 'Role', 'Action', 'Document', 'Details', 'IP address'],
      auditList().map(function (a) { var u = userOf(a.user); return [dtm(a.t), u.name, ROLE[u.role] || '', a.action, a.target, a.detail, a.ip]; }));
    toast('Audit log exported as CSV.', 'ok');
  };

  /* settings */
  FORM['set-storage'] = function (f, v) {
    DB.settings.storageMode = v.mode || DB.settings.storageMode; DB.settings.capacityGB = Math.max(1, +v.capacityGB || DB.settings.capacityGB);
    log('Settings change', '', 'Storage settings updated'); toast('Storage settings saved.', 'ok'); render();
  };
  FORM['set-backup'] = function (f, v) {
    var b = DB.settings.backup; b.time = v.time || b.time; b.keepDaily = +v.keepDaily || b.keepDaily; b.keepMonthly = +v.keepMonthly || b.keepMonthly;
    log('Settings change', '', 'Backup schedule updated'); toast('Backup settings saved.', 'ok'); render();
  };
  FORM['set-security'] = function (f, v) {
    var s = DB.settings.security; s.minLen = Math.max(8, +v.minLen || s.minLen); s.expiryDays = +v.expiryDays || 0; s.lockout = +v.lockout || s.lockout; s.sessionMin = +v.sessionMin || s.sessionMin; s.mfa = v.mfa; s.mixed = v.mixed;
    log('Settings change', '', 'Security policy updated'); toast('Security settings saved.', 'ok'); render();
  };
  ACT['backup-now'] = function () {
    DB.settings.backup.last = new Date(); DB.settings.backup.lastStatus = 'Completed';
    DB.audit.unshift({t: new Date(), user: 'system', action: 'Backup', target: '', detail: 'Manual backup started by ' + me().username, ip: ''});
    toast('Backup completed.', 'ok'); render();
  };
  FORM.modal = function (f, v) { var cb = modalCb; closeModal(); if (cb) cb(v); };

  /* ───────────── event wiring ───────────── */
  document.addEventListener('click', function (e) {
    if (!e.target.closest || e.target.closest('input, select, textarea, label')) return;
    var t = e.target.closest('[data-act]');
    if (!t || t.disabled) return;
    var fn = ACT[t.dataset.act];
    if (!fn) return;
    if (t.tagName === 'A') e.preventDefault();
    fn(t, e);
  });
  document.addEventListener('submit', function (e) {
    var f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    var fn = FORM[f.dataset.form];
    if (fn) fn(f, formVals(f));
  });
  document.addEventListener('change', function (e) {
    var t = e.target.closest && e.target.closest('[data-change]');
    if (t && CHG[t.dataset.change]) CHG[t.dataset.change](t, e);
  });
  // Upload metadata: write straight to state; only the status markers are refreshed, so typing never loses focus.
  document.addEventListener('input', function (e) {
    var el = e.target, f = el.dataset && el.dataset.f && S.route.name === 'upload' ? selFile() : null;
    if (!f) return;
    f.meta[el.dataset.f] = el.value;
    delete f.ocr[el.dataset.f];
    if (el.dataset.f === 'type') { $('#upform').innerHTML = uploadFormHTML(); var s = $('#u_type'); if (s) s.focus(); }
    uploadSync();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Enter' && e.target.matches && e.target.matches('tr[data-act], li[data-act]')) e.target.click();
  });
  ['dragover', 'drop'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (S.route.name !== 'upload') return;
      e.preventDefault();
      var z = e.target.closest && e.target.closest('.dropzone');
      if (type === 'dragover') { if (z) z.classList.add('over'); return; }
      $$('.dropzone.over').forEach(function (x) { x.classList.remove('over'); });
      if (z && e.dataTransfer) addFiles(Array.prototype.map.call(e.dataTransfer.files, function (f) { return {name: f.name, size: f.size}; }));
    });
  });
  document.addEventListener('dragleave', function (e) {
    var z = e.target.closest && e.target.closest('.dropzone');
    if (z && !z.contains(e.relatedTarget)) z.classList.remove('over');
  });

  /* chart tooltips: value first, label second; same details on keyboard focus */
  var tip = $('#tip');
  function showTip(el, x, y) {
    tip.firstChild.textContent = el.dataset.tv; tip.lastChild.textContent = el.dataset.tl; tip.hidden = false;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x + 12)) + 'px';
    tip.style.top = (y + 18 + h > window.innerHeight ? y - h - 10 : y + 18) + 'px';
  }
  document.addEventListener('pointermove', function (e) {
    var el = e.target.closest && e.target.closest('[data-tv]');
    if (el) showTip(el, e.clientX, e.clientY); else tip.hidden = true;
  });
  document.addEventListener('focusin', function (e) {
    var el = e.target.closest && e.target.closest('[data-tv]');
    if (el) { var r = el.getBoundingClientRect(); showTip(el, r.left + r.width / 2, r.bottom - 14); }
  });
  document.addEventListener('focusout', function () { tip.hidden = true; });

  window.addEventListener('hashchange', onRoute);
  if (!location.hash) location.hash = '#/login'; else onRoute();
})();
