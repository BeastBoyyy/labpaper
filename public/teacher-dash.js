// Teacher pages: dashboard, profile, and (admins) the teachers list and each teacher's page.
// Uses app, call, me, flash, takeFlash, timer, gen from teacher.html and helpers from teacher-exams.js.

const sum = (list, k) => list.reduce((a, x) => a + (Number(x[k]) || 0), 0);
const initials = (p) => (p.fullName || p.username).split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const ROLE = { admin: 'Admin', teacher: 'Teacher' };

// ---------- dashboard (own, or a teacher's page for admins) ----------

function dashStats(d) {
  const done = d.tests.filter((t) => t.status === 'running' || t.status === 'ended');
  const papers = sum(done, 'sat');
  const avg = papers ? done.reduce((a, t) => a + (t.avg_pct || 0) * t.sat, 0) / papers : null;
  return [['Classes', d.classes.length], ['Students', sum(d.classes, 'students')], ['Tests given', done.length], ['Papers written', papers],
    ['Average', pct(avg)], ['To mark', sum(done, 'to_mark'), sum(done, 'to_mark') > 0], ['Questions', d.bank.questions || 0]];
}

// Horizontal bars, 0–100%.
const bars = (rows) => rows.length ? `<div class="bars">${rows.map(([label, v, sub]) => `
  <div class="bar-row"><span class="bar-label">${label}</span>
    <span class="bar-track"><i style="width:${Math.max(0, Math.min(100, v ?? 0))}%"></i></span>
    <span class="bar-val">${pct(v)}${sub ? ` <span class="muted small">${sub}</span>` : ''}</span></div>`).join('')}</div>` : '<p class="muted small">No marks yet.</p>';

function profileStrip(p, link) {
  return `<section class="card profile-strip">
    <div class="avatar" aria-hidden="true">${esc(initials(p))}</div>
    <div class="grow">
      <span class="eyebrow">${p.owner ? 'Owner' : ROLE[p.role]}${p.subject ? ` · ${esc(p.subject)}` : ''}</span>
      <h2>${esc(p.fullName || p.username)}</h2>
      <p class="small muted">@${esc(p.username)}${p.email ? ` · ${esc(p.email)}` : ''}${p.phone ? ` · ${esc(p.phone)}` : ''}
        · member since ${day(p.createdAt)} · ${p.lastLogin ? `last login ${when(p.lastLogin)}` : 'never logged in'}</p>
      ${p.bio ? `<p class="small">${esc(p.bio)}</p>` : ''}
    </div>
    ${link}
  </section>`;
}

// The whole dashboard for data d. own = the logged-in teacher's own (can schedule tests).
function dashboardHtml(d, own) {
  const live = d.tests.filter((t) => t.status === 'open' || t.status === 'running');
  const sched = d.tests.filter((t) => t.status === 'draft' && t.scheduled_at).sort((a, b) => a.scheduled_at - b.scheduled_at);
  const drafts = d.tests.filter((t) => t.status === 'draft' && !t.scheduled_at);
  const given = d.tests.filter((t) => t.status === 'running' || t.status === 'ended');
  const chart = given.filter((t) => t.sat).slice(0, 12).reverse();
  return `
    <div class="stats">${dashStats(d).map(([k, v, hot]) => `<div class="${hot ? 'hot' : ''}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}</div>
    <div class="grid2">
      <section class="card">
        <div class="row between"><h2>Live and upcoming</h2>${own ? '<button class="small" id="schedBtn">Schedule a test</button>' : ''}</div>
        ${live.length || sched.length ? `<ul class="plain">
          ${live.map((t) => `<li><a href="#test/${t.id}"><b>${esc(t.title)}</b></a> · ${esc(t.class_name)} ${statusTag(t.status)}
            <br><span class="small muted">Code <code>${t.code}</code> · ${t.waiting} waiting · ${t.writing} writing · ${t.sat} submitted</span></li>`).join('')}
          ${sched.map((t) => `<li><a href="#test/${t.id}"><b>${esc(t.title)}</b></a> · ${esc(t.class_name)} ${tag(`Opens ${when(t.scheduled_at)}`, 'warn')}
            <br><span class="small muted">Code <code>${t.code}</code> · ${t.duration_min} min each</span></li>`).join('')}
        </ul>` : '<p class="muted small">Nothing open or scheduled.</p>'}
        ${drafts.length ? `<p class="small muted">${plural(drafts.length, 'test')} not opened yet: ${drafts.slice(0, 5).map((t) => `<a href="#test/${t.id}">${esc(t.title)}</a>`).join(', ')}${drafts.length > 5 ? '…' : ''}</p>` : ''}
        ${own ? '<div id="schedBox" hidden></div>' : ''}
      </section>
      <section class="card">
        <h2>Class averages</h2>
        ${bars(d.classes.map((c) => [`<a href="#class/${c.id}">${esc(c.name)}</a>`, c.avg_pct, `${plural(c.tests_done, 'test')} · ${plural(c.students, 'student')}`]))}
      </section>
    </div>
    <section class="card">
      <h2>Results by test <span class="muted small">average mark, last ${chart.length || ''}</span></h2>
      ${chart.length ? `<div class="cols">${chart.map((t) => `<a class="col" href="#test/${t.id}" title="${esc(t.title)} · ${esc(t.class_name)}: average ${pct(t.avg_pct)}, ${t.sat} papers">
        <span class="col-val">${pct(t.avg_pct)}</span><span class="col-bar"><i style="height:${Math.round(t.avg_pct || 0)}%"></i></span>
        <span class="col-label">${esc(t.title)}<br><span class="muted">${esc(t.class_name)}</span></span></a>`).join('')}</div>`
        : '<p class="muted small">Results appear here once students have taken a test.</p>'}
    </section>
    <section class="card">
      <h2>Tests given <span class="muted small">${plural(given.length, 'test')}</span></h2>
      ${given.length ? `<div class="table-wrap"><table>
        <tr><th>Date</th><th>Test</th><th>Class</th><th>Status</th><th>Wrote</th><th>Average</th><th>Highest</th><th>Lowest</th><th>Passed</th><th>To mark</th><th></th></tr>
        ${given.map((t) => `<tr><td class="small">${day(t.started_at)}</td><td><b>${esc(t.title)}</b></td><td>${esc(t.class_name)}</td><td>${statusTag(t.status)}</td>
          <td>${t.sat}/${t.class_size}</td><td>${pct(t.avg_pct)}</td><td>${pct(t.best_pct)}</td><td>${pct(t.low_pct)}</td>
          <td>${t.pass_pct != null && t.sat ? `${t.passed}/${t.sat} <span class="muted small">(${t.pass_pct}%+)</span>` : '—'}</td>
          <td>${t.to_mark ? tag(t.to_mark, 'warn') : '—'}</td>
          <td class="actions"><a class="btn small" href="#test/${t.id}">Open</a>
            ${t.sat ? `<a class="btn small secondary" href="/sheets?test=${t.id}" target="_blank">Sheets</a>` : ''}</td></tr>`).join('')}
      </table></div>` : '<p class="muted small">No tests given yet.</p>'}
    </section>
    <section class="card">
      <div class="row between"><h2>Marks book</h2>
        ${d.classes.length ? `<label style="flex:0 1 260px">Class <select id="mbClass">${d.classes.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>` : ''}</div>
      <div id="marksBook">${d.classes.length ? '<p class="muted small">Loading…</p>' : '<p class="muted small">No classes yet.</p>'}</div>
    </section>`;
}

function wireDashboard(d, own) {
  const sel = document.getElementById('mbClass');
  if (sel) { sel.onchange = () => marksBook(Number(sel.value)); marksBook(Number(sel.value)); }
  if (!own) return;
  document.getElementById('schedBtn').onclick = async () => {
    const box = document.getElementById('schedBox');
    box.hidden = !box.hidden;
    if (box.hidden || box.firstChild) return;
    let classes, qs;
    [classes, qs, cols] = await Promise.all([call('GET', 'classes'), call('GET', 'questions'), call('GET', 'collections')]);
    box.innerHTML = '<h3>Schedule a test</h3><div></div>';
    testForm(box.lastChild, { classes, qs, schedule: true, onSaved: (id) => { flash = 'Test scheduled. Give students the code before it opens.'; location.hash = `#test/${id}`; } });
  };
}

// Every student × every test of one class, as percentages; downloadable for Excel.
async function marksBook(classId) {
  const box = document.getElementById('marksBook');
  const m = await call('GET', `classes/${classId}/marks`);
  if (!box.isConnected) return;
  if (!m.tests.length) { box.innerHTML = '<p class="muted small">This class has not taken a test yet.</p>'; return; }
  const at = new Map(m.marks.map((x) => [`${x.student_id}:${x.test_id}`, x]));
  const p = (x) => (x && x.max_score ? (x.score / x.max_score) * 100 : null);
  const avg = (vals) => { const v = vals.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const rows = m.students.map((s) => {
    const cells = m.tests.map((t) => at.get(`${s.id}:${t.id}`));
    return { s, cells, avg: avg(cells.map(p)) };
  });
  const testAvg = m.tests.map((t, i) => avg(rows.map((r) => p(r.cells[i]))));
  const cls = (v, t) => (v == null ? '' : t.pass_pct != null && v < t.pass_pct ? 'low' : '');
  box.innerHTML = `<div class="table-wrap"><table class="marks">
    <tr><th>Roll</th><th>Name</th>${m.tests.map((t) => `<th title="${esc(t.title)}"><a href="#test/${t.id}">${esc(t.title.length > 16 ? t.title.slice(0, 15) + '…' : t.title)}</a><br><span class="muted">${day(t.date)}</span></th>`).join('')}<th>Average</th></tr>
    ${rows.map((r) => `<tr><td>${esc(r.s.roll)}</td><td>${esc(r.s.name)}</td>
      ${r.cells.map((x, i) => `<td class="${cls(p(x), m.tests[i])}">${x ? `<a href="#attempt/${x.id}" title="${x.score}/${x.max_score}${!x.reviewed && m.tests[i].short_count ? ' (written answers not marked yet)' : ''}">${pct(p(x))}</a>` : '<span class="muted">absent</span>'}</td>`).join('')}
      <td><b>${pct(r.avg)}</b></td></tr>`).join('')}
    <tr class="total"><td></td><td><b>Class average</b></td>${testAvg.map((v) => `<td><b>${pct(v)}</b></td>`).join('')}<td><b>${pct(avg(rows.map((r) => r.avg)))}</b></td></tr>
  </table></div>
  <p class="small muted">Red = below that test's pass mark. Click a mark to see the paper.</p>
  <button class="secondary small" id="mbCsv">Download marks book (Excel)</button>`;
  document.getElementById('mbCsv').onclick = () => {
    const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const out = [['Roll', 'Name', 'Student ID', ...m.tests.map((t) => `${t.title} (${day(t.date)}) %`), 'Average %'],
      ...rows.map((r) => [r.s.roll, r.s.name, r.s.login_id, ...r.cells.map((x) => (x ? Math.round(p(x)) : 'absent')), r.avg == null ? '' : Math.round(r.avg)]),
      ['', 'Class average', '', ...testAvg.map((v) => (v == null ? '' : Math.round(v))), ''],
    ];
    download(`Marks book - ${m.name}.csv`, '﻿' + out.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv');
  };
}

async function showDashboard() {
  const g = gen;
  const [d, list] = await Promise.all([call('GET', 'dashboard'), me.role === 'admin' ? call('GET', 'admin/teachers') : []]);
  if (g !== gen) return;
  const waiting = list.filter((t) => t.status === 'pending').length;
  app.innerHTML = `${takeFlash()}${waiting ? `<p class="note">${plural(waiting, 'teacher')} signed up and ${waiting === 1 ? 'is' : 'are'} waiting for approval. <a href="#teachers">Review sign-ups</a></p>` : ''}${profileStrip(d.profile, '<a class="btn small secondary" href="#profile">Edit profile</a>')}${dashboardHtml(d, true)}`;
  wireDashboard(d, true);
}

// ---------- own profile ----------

function profileFields(p, extra = '') {
  return `<div class="row">
      <label>Username <span class="muted small">(used to log in)</span> <input name="username" value="${esc(p.username)}" autocapitalize="off" required></label>
      <label>Full name <input name="fullName" value="${esc(p.fullName || '')}" maxlength="60" placeholder="e.g. Priya Sharma"></label>
    </div>
    <div class="row">
      <label>Subject <input name="subject" value="${esc(p.subject || '')}" maxlength="60" placeholder="e.g. Computer Science"></label>
      <label>Email <input name="email" type="email" value="${esc(p.email || '')}" maxlength="100"></label>
      <label>Phone <input name="phone" value="${esc(p.phone || '')}" maxlength="30"></label>
      ${extra}
    </div>
    <label>About <textarea name="bio" rows="3" maxlength="600" placeholder="Classes you teach, room, anything other teachers should know">${esc(p.bio || '')}</textarea></label>`;
}

async function showProfile() {
  const [p, d] = await Promise.all([call('GET', 'teacher/profile'), call('GET', 'dashboard')]);
  app.innerHTML = `${takeFlash()}${profileStrip(p, '<a class="btn small secondary" href="#">Dashboard</a>')}
    <div class="stats">${dashStats(d).map(([k, v]) => `<div><div class="k">${k}</div><div class="v">${v}</div></div>`).join('')}</div>
    <section class="card">
      <h2>My details</h2>
      <form id="prof">${profileFields(p)}<p class="error"></p><button>Save details</button></form>
    </section>
    <section class="card">
      <h2>Signature <span class="muted small">printed at the foot of every answer sheet, and on the sheets emailed to parents</span></h2>
      <div class="sig-box" id="sigPreview">${p.signature ? `<img src="${esc(p.signature)}" alt="Your signature">` : '<span class="muted small">No signature yet.</span>'}</div>
      <p class="small muted">Sign in dark ink on white paper and take a photo, or use a scan. The white background is removed and the picture is cropped to the ink.</p>
      <div class="row" style="align-items:center">
        <input type="file" id="sigFile" accept="image/png,image/jpeg,image/webp">
        ${p.signature ? '<button type="button" class="small danger" id="sigDel" data-hold="removes your signature from answer sheets">Remove</button>' : ''}
      </div>
      <p class="error" id="sigErr"></p>
    </section>
    <section class="card" id="pwBox"></section>`;
  onSubmit('prof', async (x) => {
    await call('POST', 'teacher/profile', x);
    me.username = x.username.trim().toLowerCase();
    flash = 'Details saved.';
    render();
  });
  document.getElementById('sigFile').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      await call('POST', 'teacher/signature', { image: await signatureImage(f) });
      flash = 'Signature saved. It now prints on your answer sheets.';
      render();
    } catch (x) { document.getElementById('sigErr').textContent = x.message; }
  };
  const del = document.getElementById('sigDel');
  if (del) del.onclick = async () => { await call('POST', 'teacher/signature', { image: null }); flash = 'Signature removed.'; render(); };
  passwordForm(document.getElementById('pwBox'));
}

// Photo of a signature → small transparent PNG: near-white paper becomes see-through, then it is cropped to the ink and shrunk.
// ponytail: a fixed brightness cut-off; a photo in dim light may keep a grey haze, so sign on white paper in good light.
async function signatureImage(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('That file is not a picture. Choose a PNG or JPEG.'); });
  const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), px = d.data;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let i = 0; i < px.length; i += 4) {
    const light = (px[i] + px[i + 1] + px[i + 2]) / 3;
    px[i + 3] = light > 185 ? 0 : Math.min(px[i + 3], Math.round(((185 - light) / 60) * 255)); // soft edge between ink and paper
    if (px[i + 3] > 40) {
      const x = (i / 4) % c.width, y = Math.floor(i / 4 / c.width);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  if (x1 < 0) throw new Error('No ink found in that picture. Sign in dark ink on white paper.');
  g.putImageData(d, 0, 0);
  const pad = 6, w = x1 - x0 + 1 + pad * 2, hgt = y1 - y0 + 1 + pad * 2;
  const fit = Math.min(1, 480 / w, 160 / hgt);
  const out = Object.assign(document.createElement('canvas'), { width: Math.round(w * fit), height: Math.round(hgt * fit) });
  out.getContext('2d').drawImage(c, x0 - pad, y0 - pad, w, hgt, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

// ---------- teachers (admins) ----------

function loginDetails(username, pw) {
  flash = `Give these login details to <b>${esc(username)}</b>:<br>
    Website: <b>${esc(location.host)}/teacher</b><br>Username: <b>${esc(username)}</b><br>
    Temporary password: <code>${esc(pw)}</code><br><span class="small">They must change it when they first log in.</span>`;
  render();
}

const teacherState = (t) => (t.locked ? tag('Locked', 'hot') : t.must_change_password ? tag('Not logged in yet', 'warn')
  : t.last_login ? `<span class="small">last login ${day(t.last_login)}</span>` : '');

async function showTeachers() {
  const all = await call('GET', 'admin/teachers');
  const waiting = all.filter((t) => t.status === 'pending');
  const list = all.filter((t) => t.status !== 'pending');
  const noAdmins = !me.owner && list.some((t) => t.owner); // only the owner makes admins
  app.innerHTML = `${takeFlash()}
    ${waiting.length ? `<section class="card">
      <h2>Waiting for approval <span class="muted small">${plural(waiting.length, 'sign-up')}</span></h2>
      <div class="table-wrap"><table>
        <tr><th>Name</th><th>Username</th><th>Email</th><th>Phone</th><th>Subject</th><th>About</th><th>Signed up</th><th></th></tr>
        ${waiting.map((t) => `<tr><td><b>${esc(t.full_name)}</b></td><td><code>${esc(t.username)}</code></td><td>${esc(t.email || '')}</td><td>${esc(t.phone || '')}</td>
          <td>${esc(t.subject || '')}</td><td class="small">${esc(t.bio || '')}</td><td class="small">${esc(day(t.created_at))}</td>
          <td class="actions"><button class="small" data-approve="${t.id}">Approve</button>
            <button class="small danger" data-reject="${t.id}" data-hold="refuses and deletes this sign-up">Refuse</button></td></tr>`).join('')}
      </table></div>
      <p class="small muted">Approve only people you know are teachers here. Once approved they can log in with the username and password they chose. Refusing deletes the sign-up.</p>
    </section>` : ''}
    <section class="card">
      <h2>Teachers <span class="muted small">${plural(list.length, 'teacher')}</span></h2>
      <div class="table-wrap"><table>
        <tr><th>Name</th><th>Username</th><th>Subject</th><th>Role</th><th>Classes</th><th>Tests</th><th>Questions</th><th>Status</th><th></th></tr>
        ${list.map((t) => `<tr><td><b>${esc(t.full_name || '—')}</b>${t.id === me.id ? ' <span class="muted small">(you)</span>' : ''}</td>
          <td><code>${esc(t.username)}</code></td><td>${esc(t.subject || '')}</td><td>${t.owner ? tag('Owner', 'hot') : t.role === 'admin' ? tag('Admin', 'done') : 'Teacher'}</td>
          <td>${t.classes}</td><td>${t.tests}</td><td>${t.questions}</td><td>${teacherState(t)}</td>
          <td class="actions"><a class="btn small" href="#teacher/${t.id}">Manage</a></td></tr>`).join('')}
      </table></div>
      <p class="small muted">Manage a teacher to see their dashboard, change their details, username, role or password, unlock them, or delete them.</p>
    </section>
    <section class="card">
      <h2>Add a teacher</h2>
      <form id="newTeacher">
        <div class="row">
          <label>Username <input name="username" placeholder="e.g. priya.sharma" autocapitalize="off" required></label>
          <label>Full name <input name="fullName" placeholder="e.g. Priya Sharma" maxlength="60"></label>
          <label>Subject <input name="subject" placeholder="e.g. Computer Science" maxlength="60"></label>
        </div>
        <div class="row">
          <label>Email <span class="muted small">(optional)</span> <input name="email" type="email" maxlength="100"></label>
          <label>Role <select name="role"><option value="teacher">Teacher</option><option value="admin" ${noAdmins ? 'disabled' : ''}>Admin (can manage teachers)${noAdmins ? ': only the owner can' : ''}</option></select></label>
        </div>
        <p class="error"></p>
        <button>Add teacher</button>
      </form>
      <p class="muted small">A temporary password is made for them. They must choose their own password at first login.
        Or send them the sign-up page, <code>${esc(location.host)}/register</code>, and approve them here.</p>
    </section>`;
  const who = (id) => esc(waiting.find((t) => t.id === id)?.full_name || '');
  app.querySelectorAll('[data-approve]').forEach((b) => b.onclick = async () => {
    const id = Number(b.dataset.approve);
    try { await call('POST', `admin/teachers/${id}/approve`); } catch (e) { return alert(e.message); }
    flash = `Approved ${who(id)}. They can log in now.`;
    render();
  });
  app.querySelectorAll('[data-reject]').forEach((b) => b.onclick = async () => {
    const id = Number(b.dataset.reject);
    try { await call('DELETE', `admin/teachers/${id}`); } catch (e) { return alert(e.message); }
    flash = `Refused the sign-up from ${who(id)}.`;
    render();
  });
  onSubmit('newTeacher', async (d) => { const r = await call('POST', 'admin/teachers', d); loginDetails(r.username, r.tempPassword); });
}

async function showTeacher(id) {
  const g = gen;
  id = Number(id);
  const [p, d, list] = await Promise.all([call('GET', `admin/teachers/${id}`), call('GET', `admin/teachers/${id}/dashboard`), call('GET', 'admin/teachers')]);
  if (g !== gen) return;
  const self = id === me.id;
  const others = list.filter((t) => t.id !== id && t.status !== 'pending');
  const row = list.find((t) => t.id === id) || {};
  const name = esc(p.fullName || p.username);
  // Only the owner may change the owner or another admin (the server checks this too).
  const hands = !self && !me.owner && (p.owner || (p.role === 'admin' && list.some((t) => t.owner)));
  if (hands) {
    app.innerHTML = `<p><a href="#teachers">← All teachers</a></p>${profileStrip(p, '')}
      <p class="note">${p.owner ? 'This is the owner account.' : `${name} is an admin.`} Only the owner can change it.</p>
      <h2 class="section-head">${name}'s dashboard</h2>${dashboardHtml(d, false)}`;
    wireDashboard(d, false);
    return;
  }
  app.innerHTML = `<p><a href="#teachers">← All teachers</a></p>${takeFlash()}
    ${profileStrip(p, `<div class="actions">${p.locked ? tag('Locked: too many wrong passwords', 'hot') : ''}${p.mustChangePassword ? tag('Has not chosen a password yet', 'warn') : ''}</div>`)}
    <div class="grid2">
      <section class="card">
        <h2>Details</h2>
        <form id="tDetails">${profileFields(p, `<label>Role <select name="role" ${self || p.owner ? 'disabled title="This role cannot be changed here"' : ''}>
          <option value="teacher" ${p.role === 'teacher' ? 'selected' : ''}>Teacher</option><option value="admin" ${p.role === 'admin' ? 'selected' : ''}>Admin</option></select></label>`)}
          <p class="error"></p><button>Save details</button></form>
      </section>
      <section class="card">
        <h2>Password and access</h2>
        <form id="tPw">
          <label>Set a new password for ${name} <input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
          <label class="check"><input type="checkbox" name="mustChange" value="1" checked> They must choose their own password at next login</label>
          <p class="error"></p><button>Set password</button>
        </form>
        <div class="actions" style="margin-top:16px">
          ${self ? '' : `<button class="secondary small" id="tReset" data-hold="makes a temporary password and logs ${name} out everywhere">Make a temporary password</button>`}
          ${p.locked ? '<button class="small" id="tUnlock">Unlock</button>' : ''}
          ${self ? '' : `<button class="secondary small" id="tOut">Log out everywhere${row.sessions ? ` (${row.sessions})` : ''}</button>`}
        </div>
      </section>
    </div>
    ${self || p.owner ? '' : `<section class="card">
      <h2>Delete ${name}</h2>
      <form id="tDel">
        <p class="small muted">${plural(row.classes || 0, 'class')}, ${plural(row.tests || 0, 'test')} and ${plural(row.questions || 0, 'question')} belong to ${name}.</p>
        <label class="check"><input type="radio" name="keep" value="transfer" checked> Move them to
          <select name="transferTo" style="width:auto">${others.map((t) => `<option value="${t.id}">${esc(t.full_name || t.username)}</option>`).join('')}</select></label>
        <label class="check"><input type="radio" name="keep" value="none"> Delete them too (students, papers and marks are lost)</label>
        <p class="error"></p>
        <button type="button" class="danger" id="tDelBtn" data-hold="deletes ${name}'s account for good">Hold to delete teacher</button>
      </form>
    </section>`}
    <h2 class="section-head">${name}'s dashboard</h2>
    ${dashboardHtml(d, false)}`;
  wireDashboard(d, false);

  onSubmit('tDetails', async (x) => {
    await call('POST', `admin/teachers/${id}`, x);
    if (self) me.username = x.username.trim().toLowerCase();
    flash = 'Details saved.';
    render();
  });
  onSubmit('tPw', async (x) => {
    await call('POST', `admin/teachers/${id}/password`, { password: x.password, mustChange: !!x.mustChange });
    flash = `New password set for ${name}.${x.mustChange ? ' They must change it when they next log in.' : ''} They were logged out everywhere.`;
    render();
  });
  const on = (elId, fn) => { const b = document.getElementById(elId); if (b) b.onclick = async () => { try { await fn(); } catch (e) { alert(e.message); } }; };
  on('tReset', async () => { const r = await call('POST', `admin/teachers/${id}/reset`); loginDetails(p.username, r.tempPassword); });
  on('tUnlock', async () => { await call('POST', `admin/teachers/${id}/unlock`); flash = `${name} is unlocked.`; render(); });
  on('tOut', async () => { await call('POST', `admin/teachers/${id}/sign-out`); flash = `${name} is logged out on every computer.`; render(); });
  on('tDelBtn', async () => {
    const f = document.getElementById('tDel');
    const keep = f.keep.value;
    await call('DELETE', `admin/teachers/${id}`, { keep, transferTo: Number(f.transferTo.value) });
    flash = `Deleted ${name}.` + (keep === 'transfer' ? ` Their classes, tests and questions now belong to ${esc(f.transferTo.selectedOptions[0]?.text || '')}.` : '');
    location.hash = '#teachers';
  });
}
