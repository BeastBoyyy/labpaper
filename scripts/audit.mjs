// Security + edge-case audit against a running site. Records every failure instead of stopping at the first.
// Usage: node scripts/audit.mjs <url> <admin-username> <admin-password>
// Creates two throwaway teachers with classes/tests, attacks them from each other, then deletes everything.
// Takes ~75 s (waits for a 1-minute test to run out on its own).

const [base, adminUser, adminPass] = process.argv.slice(2);
if (!adminPass) { console.error('Usage: node scripts/audit.mjs <url> <admin-user> <admin-pass>'); process.exit(1); }

const results = [];
const ok = (label, cond, detail = '') => { results.push({ label, pass: !!cond, detail }); if (!cond) console.log(`  ✘ ${label} ${detail}`); };
const section = (s) => console.log(`— ${s}`);

import './target.mjs';

function client(extraHeaders = {}) {
  const jar = {};
  const c = async (method, path, body, headers = {}) => {
    const res = await fetch(`${base}/api/${path}`, {
      method, redirect: 'manual',
      headers: { ...extraHeaders, ...headers, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const setCookies = res.headers.getSetCookie();
    for (const sc of setCookies) { const [kv] = sc.split(';'); const [k, v] = kv.split('='); if (v) jar[k] = v; else delete jar[k]; }
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, setCookies, headers: res.headers };
  };
  c.jar = jar;
  return c;
}
const raw = (path, init) => fetch(`${base}${path}`, { redirect: 'manual', ...init });
const tag = Date.now().toString(36).slice(-4).toUpperCase();
const t0 = Date.now();

// ---------- setup ----------
section('setup');
const admin = client();
const loginRes = await admin('POST', 'teacher/login', { username: adminUser, password: adminPass });
if (loginRes.status !== 200) { console.error('admin login failed', loginRes); process.exit(1); }
ok('teacher cookie is HttpOnly; Secure; SameSite=Strict', /HttpOnly/.test(loginRes.setCookies[0]) && /Secure/.test(loginRes.setCookies[0]) && /SameSite=Strict/.test(loginRes.setCookies[0]), loginRes.setCookies[0]);

async function makeTeacher(name) {
  const t = (await admin('POST', 'admin/teachers', { username: name })).data;
  const c = client();
  await c('POST', 'teacher/login', { username: t.username, password: t.tempPassword });
  const pw = await c('POST', 'teacher/password', { currentPassword: t.tempPassword, newPassword: 'AuditPass123' });
  ok(`${name}: change password`, pw.status === 200, JSON.stringify(pw.data));
  return { c, username: t.username, temp: t.tempPassword };
}
const A = await makeTeacher(`audita${tag}`.toLowerCase());
const B = await makeTeacher(`auditb${tag}`.toLowerCase());
const classA = (await A.c('POST', 'classes', { name: `Audit A ${tag}`, prefix: `A${tag}` })).data;
const classB = (await B.c('POST', 'classes', { name: `Audit B ${tag}`, prefix: `B${tag}` })).data;
const evilName = `<img src=x onerror=alert(1)> Robert'); DROP TABLE students;--`;
await A.c('POST', `classes/${classA.id}/students`, { rows: [{ roll: '1', name: 'Asha' }, { roll: '2', name: evilName }, { roll: '3', name: 'Chetan' }] });
await B.c('POST', `classes/${classB.id}/students`, { rows: [{ roll: '1', name: 'Bina' }] });
const studsA = (await A.c('GET', `classes/${classA.id}`)).data.students;
const studB = (await B.c('GET', `classes/${classB.id}`)).data.students[0];
ok('SQL-looking name stored literally (cut to 60 chars)', studsA.some((s) => s.name === evilName.slice(0, 60)));
const topic = `Audit ${tag}`;
const qA = [];
for (let i = 0; i < 4; i++) qA.push((await A.c('POST', 'questions', { topic, type: 'mcq', marks: 1, text: `A${i} <script>alert(1)</script>`, options: [`no${i}`, `yes${i}`, `nah${i}`], answer: 1 })).data.id);
const shortA = (await A.c('POST', 'questions', { topic, type: 'short', marks: 3, text: 'Name the brain of the computer', answer: 'CPU' })).data.id;
const qB = (await B.c('POST', 'questions', { topic: 'B topic', type: 'mcq', marks: 1, text: 'B secret question', options: ['x', 'y'], answer: 0 })).data.id;
const testA = (await A.c('POST', 'tests', { title: `Audit A ${tag}`, classId: classA.id, durationMin: 5, mcqCount: 2, shortCount: 1, maxStrikes: 2, topics: [topic] })).data;
const testB = (await B.c('POST', 'tests', { title: `Audit B ${tag}`, classId: classB.id, durationMin: 5, mcqCount: 1, shortCount: 0, maxStrikes: 2, topics: ['B topic'] })).data;
ok('setup created tests', testA.id && testB.id, JSON.stringify([testA, testB]));

// A 1-minute test that nobody ends: checks the "time's up" path at the very end.
const quick = (await A.c('POST', 'tests', { title: `Quick ${tag}`, classId: classA.id, durationMin: 1, mcqCount: 1, shortCount: 1, maxStrikes: 0, topics: [topic] })).data;

// ---------- 1. nothing works without logging in ----------
section('no login');
const anon = client();
const teacherRoutes = [
  ['GET', 'teacher/me'], ['POST', 'teacher/password'], ['GET', 'admin/teachers'], ['POST', 'admin/teachers'], ['POST', 'admin/teachers/1/reset'],
  ['DELETE', 'admin/teachers/1'], ['GET', 'classes'], ['POST', 'classes'], ['GET', `classes/${classA.id}`], ['DELETE', `classes/${classA.id}`],
  ['POST', `classes/${classA.id}/students`], ['POST', `classes/${classA.id}/seats`], ['POST', `students/${studsA[0].id}/new-code`],
  ['POST', `students/${studsA[0].id}/sign-out`], ['DELETE', `students/${studsA[0].id}`], ['GET', 'questions'], ['POST', 'questions'],
  ['POST', `questions/${qA[0]}`], ['DELETE', `questions/${qA[0]}`], ['POST', 'questions/import'], ['POST', 'ai/questions'],
  ['GET', 'tests'], ['POST', 'tests'], ['GET', `tests/${testA.id}`], ['POST', `tests/${testA.id}/open`], ['POST', `tests/${testA.id}/admit-all`],
  ['POST', `tests/${testA.id}/end`], ['DELETE', `tests/${testA.id}`], ['POST', `tests/${testA.id}/offline`], ['POST', `tests/${testA.id}/offline-answers`],
  ['POST', 'attempts/1/approve'], ['POST', 'attempts/1/unlock'], ['GET', 'attempts/1'], ['POST', 'attempts/1/marks'], ['POST', 'attempts/1/suggest'],
  ['GET', 'dashboard'], ['GET', 'teacher/profile'], ['POST', 'teacher/profile'], ['GET', 'admin/teachers/1'], ['POST', 'admin/teachers/1'],
  ['GET', 'admin/teachers/1/dashboard'], ['POST', 'admin/teachers/1/password'], ['POST', 'admin/teachers/1/unlock'], ['POST', 'admin/teachers/1/sign-out'],
  ['POST', `classes/${classA.id}`], ['GET', `classes/${classA.id}/marks`], ['POST', `students/${studsA[0].id}`], ['POST', 'topics'],
  ['POST', `tests/${testA.id}`], ['POST', `tests/${testA.id}/copy`], ['GET', `tests/${testA.id}/sheets`], ['POST', `tests/${testA.id}/admit-all`],
  ['POST', `tests/${testA.id}/extra`], ['POST', 'attempts/1/submit'], ['POST', 'attempts/1/reset'],
];
const studentRoutes = [['GET', 'student/me'], ['GET', 'exam/current'], ['POST', 'exam/join'], ['GET', 'exam/1'], ['GET', 'exam/1/paper'],
  ['POST', 'exam/1/save'], ['POST', 'exam/1/strike'], ['POST', 'exam/1/submit']];
for (const [m, p] of [...teacherRoutes, ...studentRoutes]) {
  const r = await anon(m, p, m === 'GET' ? undefined : {});
  ok(`no login: ${m} ${p} → 401`, r.status === 401, `got ${r.status}`);
}
const fake = client();
fake.jar.ct_t = 'a'.repeat(64);
fake.jar.ct_s = 'b'.repeat(64);
ok('made-up teacher cookie → 401', (await fake('GET', 'classes')).status === 401);
ok('made-up student cookie → 401', (await fake('GET', 'student/me')).status === 401);
ok('unknown route → 404', (await anon('GET', 'nope/nothing')).status === 404);
ok('id with letters → 404', (await A.c('GET', 'classes/abc')).status === 404);
ok('huge id → 404 not crash', (await A.c('GET', 'classes/999999999')).status === 404);
ok('health is public', (await anon('GET', 'health')).data.ok === true);

// ---------- 2. teacher B can't touch teacher A's things ----------
section('teacher isolation');
const Bc = B.c;
const beforeA = JSON.stringify((await A.c('GET', `classes/${classA.id}`)).data.students.map((s) => [s.code, s.name]));
ok("B can't list A's classes", !(await Bc('GET', 'classes')).data.some((c) => c.id === classA.id));
ok("B can't open A's class", (await Bc('GET', `classes/${classA.id}`)).status === 404);
ok("B can't add students to A's class", (await Bc('POST', `classes/${classA.id}/students`, { rows: [{ roll: '9', name: 'x' }] })).status === 404);
ok("B can't set seats in A's class", (await Bc('POST', `classes/${classA.id}/seats`, { fromLogins: true })).status === 404);
ok("B can't new-code A's student", (await Bc('POST', `students/${studsA[0].id}/new-code`)).status === 404);
ok("B can't sign out A's student", (await Bc('POST', `students/${studsA[0].id}/sign-out`)).status === 404);
ok("B can't delete A's student", (await Bc('DELETE', `students/${studsA[0].id}`)).status === 404);
ok("B can't delete A's class", (await Bc('DELETE', `classes/${classA.id}`)).status === 404);
ok("B can't rename A's class", (await Bc('POST', `classes/${classA.id}`, { name: 'hacked' })).status === 404);
ok("B can't see A's marks book", (await Bc('GET', `classes/${classA.id}/marks`)).status === 404);
ok("B can't edit A's student", (await Bc('POST', `students/${studsA[0].id}`, { name: 'hacked' })).status === 404);
ok("B's topic rename can't touch A's questions", (await Bc('POST', 'topics', { from: topic, to: 'hacked' })).data.changed === 0);
ok("B doesn't see A's questions", !(await Bc('GET', 'questions')).data.some((q) => q.id === qA[0]));
ok("B can't edit A's question", (await Bc('POST', `questions/${qA[0]}`, { topic: 'x', type: 'mcq', marks: 1, text: 'hacked', options: ['a', 'b'], answer: 0 })).status === 404);
await Bc('DELETE', `questions/${qA[0]}`);
ok("B can't delete A's question", (await A.c('GET', 'questions')).data.some((q) => q.id === qA[0]));
ok("B doesn't list A's tests", !(await Bc('GET', 'tests')).data.some((t) => t.id === testA.id));
ok("B can't read A's answer sheets", (await Bc('GET', `tests/${testA.id}/sheets`)).status === 404);
for (const p of ['', '/open', '/admit-all', '/extra', '/copy', '/end', '/offline', '/offline-answers']) {
  const r = p ? await Bc('POST', `tests/${testA.id}${p}`, {}) : await Bc('GET', `tests/${testA.id}`);
  ok(`B can't ${p || 'view'} A's test`, r.status === 404, `got ${r.status}`);
}
ok("B can't delete A's test", (await Bc('DELETE', `tests/${testA.id}`)).status === 404);
ok("B can't make a test for A's class", (await Bc('POST', 'tests', { title: 'x', classId: classA.id, durationMin: 5, mcqCount: 1, shortCount: 0, maxStrikes: 2 })).status === 400);
ok("B's test can't use A's questions (B's pool only)", (await Bc('POST', 'tests', { title: 'x', classId: classB.id, durationMin: 5, mcqCount: 3, shortCount: 0, maxStrikes: 2, topics: [topic] })).status === 400);
ok("teacher isn't admin", (await Bc('GET', 'admin/teachers')).status === 403);
ok("teacher can't create teachers", (await Bc('POST', 'admin/teachers', { username: 'sneaky' })).status === 403);
ok("teacher can't see another teacher's dashboard", (await Bc('GET', 'admin/teachers/1/dashboard')).status === 403);
ok("teacher can't set another teacher's password", (await Bc('POST', 'admin/teachers/1/password', { password: 'hackhack1' })).status === 403);
ok("teacher can't make themselves admin via profile", (await Bc('POST', 'teacher/profile', { username: B.username, role: 'admin' })).status === 200 && (await Bc('GET', 'teacher/me')).data.role === 'teacher');
ok('A unchanged after attacks', JSON.stringify((await A.c('GET', `classes/${classA.id}`)).data.students.map((s) => [s.code, s.name])) === beforeA);
ok('admin sees every class', (await admin('GET', 'classes')).data.filter((c) => [classA.id, classB.id].includes(c.id)).length === 2);
ok('admin can open any class', (await admin('GET', `classes/${classB.id}`)).status === 200);

// ---------- 3. forged requests from other websites ----------
section('cross-site');
ok('POST from another website blocked', (await A.c('POST', 'classes', { name: 'x', prefix: 'XX' }, { Origin: 'https://evil.example' })).status === 403);
ok('DELETE from another website blocked', (await A.c('DELETE', `classes/${classA.id}`, undefined, { Origin: 'https://evil.example' })).status === 403);
ok('class survives forged delete', (await A.c('GET', `classes/${classA.id}`)).status === 200);
ok('same-site POST allowed', (await A.c('POST', 'questions/import', { questions: [{ topic: 'x', question: 'q', answer: 'a' }] }, { Origin: base })).status === 200);

// ---------- 4. bad input ----------
section('bad input');
ok('broken JSON body → handled', [400, 401, 404].includes((await A.c('POST', 'classes', '{not json')).status));
ok('class name required', (await A.c('POST', 'classes', { name: '', prefix: 'Q1' })).status === 400);
ok('prefix rules', (await A.c('POST', 'classes', { name: 'x', prefix: 'TOOLONGPREFIX' })).status === 400);
ok('duplicate prefix → 409', (await A.c('POST', 'classes', { name: 'x', prefix: `A${tag}` })).status === 409);
ok('question marks > 20 refused', (await A.c('POST', 'questions', { topic: 't', type: 'short', marks: 21, text: 'q' })).status === 400);
ok('MCQ with 1 option refused', (await A.c('POST', 'questions', { topic: 't', type: 'mcq', marks: 1, text: 'q', options: ['a'], answer: 0 })).status === 400);
ok('MCQ answer out of range refused', (await A.c('POST', 'questions', { topic: 't', type: 'mcq', marks: 1, text: 'q', options: ['a', 'b'], answer: 5 })).status === 400);
ok('MCQ with 7 options refused', (await A.c('POST', 'questions', { topic: 't', type: 'mcq', marks: 1, text: 'q', options: [1, 2, 3, 4, 5, 6, 7].map(String), answer: 0 })).status === 400);
ok('MCQ with duplicate options refused', (await A.c('POST', 'questions', { topic: 't', type: 'mcq', marks: 1, text: 'q', options: ['Yes', 'yes'], answer: 0 })).status === 400);
ok('MCQ ticking a blank option refused', (await A.c('POST', 'questions', { topic: 't', type: 'mcq', marks: 1, text: 'q', options: ['a', '', 'c'], answer: 1 })).status === 400);
{ // a blank option before the tick must not shift the answer key
  const id = (await A.c('POST', 'questions', { topic: 'blank gap', type: 'mcq', marks: 1, text: 'gap q', options: ['a', '', 'c', 'd'], answer: 2 })).data.id;
  const q = (await A.c('GET', 'questions')).data.find((x) => x.id === id);
  ok('blank option does not shift the answer key', q && q.options[Number(q.answer)] === 'c');
  await A.c('DELETE', `questions/${id}`);
}
ok('template with bad function refused', (await A.c('POST', 'questions', { topic: 't', type: 'short', marks: 1, text: '{{eval(n)}}', vars: 'n = 1..5' })).status === 400);
ok('template "constructor" refused', (await A.c('POST', 'questions', { topic: 't', type: 'short', marks: 1, text: '{{constructor}}', vars: 'n = 1..5' })).status === 400);
const longQ = await A.c('POST', 'questions', { topic: 'Long', type: 'short', marks: 1, text: 'x'.repeat(50000) });
const longText = (await A.c('GET', 'questions')).data.find((q) => q.id === longQ.data.id)?.text ?? '';
ok('very long question cut to 2000 chars', longText.length === 2000, `len ${longText.length}`);
await A.c('DELETE', `questions/${longQ.data.id}`);
for (const [label, body] of [
  ['time 0', { durationMin: 0 }], ['time 301', { durationMin: 301 }], ['no questions', { mcqCount: 0, shortCount: 0 }],
  ['negative count', { mcqCount: -5 }], ['strikes 9', { maxStrikes: 9 }], ['too many MCQs for bank', { mcqCount: 50 }], ['no title', { title: '' }],
]) {
  const r = await A.c('POST', 'tests', { title: 'x', classId: classA.id, durationMin: 5, mcqCount: 1, shortCount: 0, maxStrikes: 2, topics: [topic], ...body });
  ok(`new test refused: ${label}`, r.status === 400, `got ${r.status}`);
}
ok('500 students max per paste (no crash on 600)', (await A.c('POST', `classes/${classA.id}/students`, { rows: Array.from({ length: 600 }, () => ({ roll: '', name: '' })) })).status === 200);
ok('students: roll over 10 chars skipped', (await A.c('POST', `classes/${classA.id}/students`, { rows: [{ roll: '12345678901', name: 'Long' }] })).data.added === 0);
ok('weak new password refused', (await A.c('POST', 'teacher/password', { currentPassword: 'AuditPass123', newPassword: 'short' })).status === 400);
ok('wrong current password refused', (await A.c('POST', 'teacher/password', { currentPassword: 'nope', newPassword: 'LongEnough1' })).status === 400);
ok('bad username refused', (await admin('POST', 'admin/teachers', { username: 'a b' })).status === 400);
ok('duplicate username refused', (await admin('POST', 'admin/teachers', { username: A.username })).status === 409);
ok("admin can't delete self", (await admin('DELETE', `admin/teachers/${(await admin('GET', 'teacher/me')).data.id}`)).status === 400);
ok("can't delete a teacher who has classes", (await admin('DELETE', `admin/teachers/${(await admin('GET', 'admin/teachers')).data.find((t) => t.username === A.username).id}`)).status === 400);
ok('import: nothing → 400', (await A.c('POST', 'questions/import', { questions: [] })).status === 400);
ok('import: garbage items survive', (await A.c('POST', 'questions/import', { questions: [null, 5, 'x', {}, { options: 'notarray' }] })).data.drafts.every((d) => d.error));
ok('seats: nothing → 400', (await A.c('POST', `classes/${classA.id}/seats`, { rows: [] })).status === 400);

// ---------- 5. students ----------
section('students');
const s1 = studsA[0], s2 = studsA[1], s3 = studsA[2];
const p1 = client(), p2 = client(), p3 = client(), pB = client();
const sl = await p1('POST', 'student/login', { loginId: s1.login_id, code: s1.code, pc: 'PC-01' });
ok('student login', sl.status === 200);
ok('student cookie flags', /HttpOnly/.test(sl.setCookies[0]) && /Secure/.test(sl.setCookies[0]) && /SameSite=Strict/.test(sl.setCookies[0]));
ok('student login response has no code', !JSON.stringify(sl.data).includes(s1.code));
ok('bad pc value ignored (not stored)', (await p2('POST', 'student/login', { loginId: s2.login_id, code: s2.code, pc: '<script>' })).status === 200);
ok('class page shows no pc for junk value', !(await A.c('GET', `classes/${classA.id}`)).data.students.find((s) => s.id === s2.id).pc);
await p3('POST', 'student/login', { loginId: s3.login_id, code: s3.code });
await pB('POST', 'student/login', { loginId: studB.login_id, code: studB.code });
ok("student can't call teacher routes", (await p1('GET', 'classes')).status === 401);
ok('wrong code → 401', (await client()('POST', 'student/login', { loginId: s1.login_id, code: 'ZZZZZZ' })).status === 401);
ok('unknown student → 401 (same message)', (await client()('POST', 'student/login', { loginId: 'NOPE-1', code: 'ZZZZZZ' })).data.error === 'Wrong Student ID or secret code.');
ok('second computer blocked while first is online', (await client()('POST', 'student/login', { loginId: s1.login_id, code: s1.code })).status === 409);

const codeA = (await A.c('POST', `tests/${testA.id}/open`)).data.code;
const codeB = (await B.c('POST', `tests/${testB.id}/open`)).data.code;
ok('test code is 5 digits', /^\d{5}$/.test(codeA));
ok('opening twice refused', (await A.c('POST', `tests/${testA.id}/open`)).status === 400);
ok('wrong class test refused', (await pB('POST', 'exam/join', { code: codeA })).status === 403);
ok('made-up code refused', (await p1('POST', 'exam/join', { code: '00000' })).status === 404);
ok('code with junk characters still works', (await p1('POST', 'exam/join', { code: ` ${codeA.slice(0, 2)}-${codeA.slice(2)} ` })).status === 200);
// two joins at once from the same student → one attempt
const [j2a, j2b] = await Promise.all([p2('POST', 'exam/join', { code: codeA }), p2('POST', 'exam/join', { code: codeA })]);
ok('double join → same attempt', j2a.data.attemptId && j2a.data.attemptId === j2b.data.attemptId, JSON.stringify([j2a.data, j2b.data]));
const a1 = (await p1('GET', 'exam/current')).data.attemptId, a2 = j2a.data.attemptId;
await p3('POST', 'exam/join', { code: codeA });
const bJoin = (await pB('POST', 'exam/join', { code: codeB })).data.attemptId;
ok('paper not served before START', (await p1('GET', `exam/${a1}/paper`)).data.items === null);
ok("student can't see another's attempt", (await p1('GET', `exam/${a2}`)).status === 404);
ok("student can't open another's paper", (await p1('GET', `exam/${a2}/paper`)).status === 404);
ok("student can't save into another's paper", (await p1('POST', `exam/${a2}/save`, { answers: {} })).status === 404);
ok("student can't strike another", (await p1('POST', `exam/${a2}/strike`, { what: 'x' })).status === 404);
ok("student can't submit another's paper", (await p1('POST', `exam/${a2}/submit`, { answers: {} })).status === 404);
ok("student can't approve themselves", (await p1('POST', `attempts/${a1}/approve`)).status === 401);
ok("B can't approve A's student", (await Bc('POST', `attempts/${a1}/approve`)).status === 404);
ok("B can't view A's attempt", (await Bc('GET', `attempts/${a1}`)).status === 404);
ok("B can't mark A's attempt", (await Bc('POST', `attempts/${a1}/marks`, { marks: {} })).status === 404);
ok("B can't unlock A's attempt", (await Bc('POST', `attempts/${a1}/unlock`)).status === 404);
ok("B can't submit A's student's paper", (await Bc('POST', `attempts/${a1}/submit`)).status === 404);
ok("B can't reset A's student's paper", (await Bc('POST', `attempts/${a1}/reset`)).status === 404);
ok('no clock before being let in', (await p1('GET', `exam/${a1}`)).data.endsAt === null);

await A.c('POST', `tests/${testA.id}/admit-all`);
ok('approve all twice lets nobody in twice', (await A.c('POST', `tests/${testA.id}/admit-all`)).data.admitted === 0);
const paper1 = await p1('GET', `exam/${a1}/paper`);
const pj = JSON.stringify(paper1.data);
ok('paper served after being let in', paper1.data.items?.length === 3, pj.slice(0, 200));
ok('paper has no correct answers', !/"correct"/.test(pj) && !pj.includes('"CPU"') && !/"answer":\s*1\b/.test(pj), pj);
ok('question HTML is sent as plain text (page escapes it)', pj.includes('<script>alert(1)</script>'));
ok('reopening paper locks it', (await p1('GET', `exam/${a1}/paper`)).data.status === 'locked');
ok('locked student cannot save', (await p1('POST', `exam/${a1}/save`, { answers: { [paper1.data.items[0].id]: 0 } })).data.status === 'locked');
await A.c('POST', `attempts/${a1}/unlock`);
const again = await p1('GET', `exam/${a1}/paper`);
ok('unlocked → paper opens once more', again.data.items?.length === 3);
// answers: weird values are cleaned
const it = again.data.items;
const mcqs = it.filter((q) => q.type === 'mcq'), sq = it.find((q) => q.type === 'short');
const good = Object.fromEntries(mcqs.map((q) => [q.id, q.options.findIndex((o) => o.startsWith('yes'))]));
await p1('POST', `exam/${a1}/save`, { answers: { ...good, [sq.id]: 'cpu', 99999: 'not on my paper', [mcqs[0].id]: 77 } });
let rev = (await A.c('GET', `attempts/${a1}`)).data;
ok('out-of-range option dropped', rev.items.find((q) => q.id === mcqs[0].id).answer === null);
ok('answer for a question not on the paper ignored', !rev.items.some((q) => q.id === 99999));
await p1('POST', `exam/${a1}/save`, { answers: { ...good, [sq.id]: 'x'.repeat(9000) } });
rev = (await A.c('GET', `attempts/${a1}`)).data;
ok('long answer cut to 5000', rev.items.find((q) => q.id === sq.id).answer.length === 5000);
// concurrent saves + submit
await Promise.all([1, 2, 3, 4, 5].map((n) => p1('POST', `exam/${a1}/save`, { answers: { ...good, [sq.id]: `cpu${n > 4 ? '' : n}` } })));
const subs = await Promise.all([p1('POST', `exam/${a1}/submit`, { answers: { ...good, [sq.id]: ' CPU ' } }), p1('POST', `exam/${a1}/submit`, { answers: { ...good, [sq.id]: ' CPU ' } })]);
ok('double submit → submitted once', subs.every((s) => s.data.status === 'submitted'));
rev = (await A.c('GET', `attempts/${a1}`)).data;
ok('auto-marked: 2 MCQ + written exact match (case/space-insensitive)', rev.score === 5 && rev.maxScore === 5, `${rev.score}/${rev.maxScore}`);
ok('no saving after submit', (await p1('POST', `exam/${a1}/save`, { answers: {} })).data.status === 'submitted');
ok('strike after submit ignored', (await p1('POST', `exam/${a1}/strike`, { what: 'x' })).data.strikes === (await p1('GET', `exam/${a1}`)).data.strikes);
// strike text is cut and stored as text
await p2('GET', `exam/${a2}/paper`);
await p2('POST', `exam/${a2}/strike`, { what: '<b>' + 'y'.repeat(500) });
const ev = (await A.c('GET', `attempts/${a2}`)).data.events.at(-1).what;
ok('strike reason cut to 80 chars', ev.length === 80);
const s2b = (await p2('POST', `exam/${a2}/strike`, { what: 'left fullscreen' })).data;
ok('2nd strike auto-submits', s2b.status === 'submitted' && s2b.submitReason === 'strikes');
// marking
const shortItem = (await A.c('GET', `attempts/${a2}`)).data.items.find((q) => q.type === 'short');
ok('marks above full refused', (await A.c('POST', `attempts/${a2}/marks`, { marks: { [shortItem.id]: 4 } })).status === 400);
ok('negative marks refused', (await A.c('POST', `attempts/${a2}/marks`, { marks: { [shortItem.id]: -1 } })).status === 400);
ok('half marks rounded', (await A.c('POST', `attempts/${a2}/marks`, { marks: { [shortItem.id]: 1.3 } })).status === 200
  && (await A.c('GET', `attempts/${a2}`)).data.items.find((q) => q.type === 'short').awarded === 1.5);
ok('marking before submit refused', (await A.c('POST', `attempts/${(await p3('GET', 'exam/current')).data.attemptId}/marks`, { marks: {} })).status === 400);
ok('AI marking before submit refused', (await A.c('POST', `attempts/${(await p3('GET', 'exam/current')).data.attemptId}/suggest`)).status === 400);

// late joiner needs approval; logout
const late = client();
await A.c('POST', `students/${s1.id}/sign-out`);
await late('POST', 'student/login', { loginId: s1.login_id, code: s1.code });
ok('submitted student re-joining sees submitted', (await late('POST', 'exam/join', { code: codeA })).data.status === 'submitted');
ok('student logout works', (await late('POST', 'student/logout', {})).status === 200 && (await late('GET', 'student/me')).status === 401);

// ---------- 6. teacher accounts ----------
section('teacher accounts');
const T2 = client();
for (let i = 0; i < 5; i++) await T2('POST', 'teacher/login', { username: B.username, password: 'wrong' });
ok('teacher locked after 5 wrong passwords (even right one refused)', (await T2('POST', 'teacher/login', { username: B.username, password: 'AuditPass123' })).status === 429);
ok("locked teacher's existing session still works", (await Bc('GET', 'classes')).status === 200);
const bId = (await admin('GET', 'admin/teachers')).data.find((t) => t.username === B.username).id;
ok('admin list shows locked', (await admin('GET', 'admin/teachers')).data.find((t) => t.id === bId).locked === true);
const reset = (await admin('POST', `admin/teachers/${bId}/reset`)).data;
ok('reset ends their sessions', (await Bc('GET', 'classes')).status === 401);
const B2 = client();
ok('reset password works and unlocks', (await B2('POST', 'teacher/login', { username: B.username, password: reset.tempPassword })).status === 200);
ok('must change password before anything', (await B2('GET', 'classes')).status === 403);
await B2('POST', 'teacher/password', { currentPassword: reset.tempPassword, newPassword: 'AuditPass456' });
ok('after change, works', (await B2('GET', 'classes')).status === 200);
const B3 = client();
await B3('POST', 'teacher/login', { username: B.username, password: 'AuditPass456' });
await B2('POST', 'teacher/password', { currentPassword: 'AuditPass456', newPassword: 'AuditPass789' });
ok('changing password logs out other sessions', (await B3('GET', 'classes')).status === 401);
ok('…but keeps this one', (await B2('GET', 'classes')).status === 200);
ok('logout works', (await B2('POST', 'teacher/logout', {})).status === 200 && (await B2('GET', 'teacher/me')).status === 401);
await B2('POST', 'teacher/login', { username: B.username, password: 'AuditPass789' });
ok('username is case-insensitive', (await client()('POST', 'teacher/login', { username: B.username.toUpperCase(), password: 'AuditPass789' })).status === 200);

// ---------- 7. short links & pages ----------
section('pages & short links');
const sh = await raw(`/${codeA}`);
ok('short link redirects', sh.status === 302 && sh.headers.get('location').endsWith(`/?t=${codeA}`), `${sh.status} ${sh.headers.get('location')}`);
for (const p of ['/', '/teacher', '/slips', '/seb-quit', '/offline.html', '/style.css', '/app.js', '/teacher-exams.js', '/template.js']) {
  const r = await raw(p);
  ok(`page ${p} loads`, r.status === 200 || (r.status === 308 && (await raw(r.headers.get('location'))).status === 200), `got ${r.status}`);
}
ok('4-digit path is not a short link', (await raw('/1234')).status !== 302);
ok('/functions source not served', !(await (await raw('/functions/api/[[path]].js')).text()).includes('hashPassword'));
ok('/migrations not served', !(await (await raw('/migrations/0001_init.sql')).text()).includes('CREATE TABLE'));
ok('/wrangler.toml not served', !(await (await raw('/wrangler.toml')).text()).includes('database_id'));
ok('/scripts not served', !(await (await raw('/scripts/admin.mjs')).text()).includes('wrangler'));

// ---------- 8. ending, deleting, offline/seat edge cases ----------
section('ending & deleting');
await A.c('POST', `tests/${testA.id}/end`);
const endB = (await A.c('GET', `tests/${testA.id}`)).data;
ok('end submits everyone still writing', endB.board.filter((r) => r.attempt_id).every((r) => r.status === 'submitted'), JSON.stringify(endB.board.map((r) => r.status)));
ok('ended test frees its code', !endB.code && (await p3('POST', 'exam/join', { code: codeA })).status === 404);
ok("can't start an ended test", (await A.c('POST', `tests/${testA.id}/admit-all`)).status === 400);
ok("can't make offline pack for an ended test", (await A.c('POST', `tests/${testA.id}/offline`, { studentIds: [s3.id] })).status === 400);
ok('offline answers for wrong test ignored', (await A.c('POST', `tests/${testA.id}/offline-answers`, { files: [{ testId: testB.id, attemptId: bJoin }] })).data.added === 0);
// question deleted after it was used: old papers still show it
await A.c('DELETE', `questions/${shortA}`);
ok('deleted question still shows on old papers', (await A.c('GET', `attempts/${a1}`)).data.items.some((q) => q.text.startsWith('Name the brain')));
ok("can't delete a test while it's running", await (async () => {
  const t = (await A.c('POST', 'tests', { title: 'run', classId: classA.id, durationMin: 5, mcqCount: 1, shortCount: 0, maxStrikes: 2, topics: [topic] })).data;
  await A.c('POST', `tests/${t.id}/open`);
  const r = await A.c('DELETE', `tests/${t.id}`);
  await A.c('POST', `tests/${t.id}/end`);
  return r.status === 400 && (await A.c('DELETE', `tests/${t.id}`)).status === 200;
})());

// ---------- 9. time runs out on its own (no teacher action) ----------
section('time limit');
const qc = (await A.c('POST', `tests/${quick.id}/open`)).data.code;
await A.c('POST', `students/${s3.id}/sign-out`);
const p3b = client();
await p3b('POST', 'student/login', { loginId: s3.login_id, code: s3.code });
const qa = (await p3b('POST', 'exam/join', { code: qc })).data.attemptId;
await A.c('POST', `tests/${quick.id}/admit-all`);
const qp = (await p3b('GET', `exam/${qa}/paper`)).data;
const qmcq = qp.items.find((q) => q.type === 'mcq');
await p3b('POST', `exam/${qa}/save`, { answers: { [qmcq.id]: qmcq.options.findIndex((o) => o.startsWith('yes')) } });
ok('server clock gives ~60 s', qp.endsAt - qp.serverNow <= 60 && qp.endsAt - qp.serverNow >= 50, `${qp.endsAt - qp.serverNow}`);
const wait = Math.max(0, qp.endsAt * 1000 - Date.now() + 17500); // + the 15 s grace for a slow network
console.log(`  waiting ${Math.round(wait / 1000)} s for the 1-minute test to run out…`);
await new Promise((r) => setTimeout(r, wait));
ok('late save after time is refused', (await p3b('POST', `exam/${qa}/save`, { answers: { [qmcq.id]: 0 } })).data.status === 'submitted');
const qd = (await A.c('GET', `tests/${quick.id}`)).data;
const qrow = qd.board.find((r) => r.attempt_id === qa);
ok('time ran out → paper submitted with saved answer (test stays open for late students)', qd.status === 'running' && qrow.status === 'submitted' && qrow.submit_reason === 'time' && qrow.score === 1, JSON.stringify(qrow));

await A.c('POST', `tests/${quick.id}/end`);

// ---------- cleanup ----------
section('cleanup');
for (const [c, cls] of [[A.c, classA], [B2, classB]]) ok('delete class', (await c('DELETE', `classes/${cls.id}`)).status === 200);
const list = (await admin('GET', 'admin/teachers')).data;
for (const u of [A.username, B.username]) ok(`delete teacher ${u}`, (await admin('DELETE', `admin/teachers/${list.find((t) => t.username === u).id}`)).status === 200);
ok('deleted students cannot log in', (await client()('POST', 'student/login', { loginId: s1.login_id, code: s1.code })).status === 401);
ok("deleted teacher's questions gone", !(await admin('GET', 'questions')).data.some((q) => q.id === qB));

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed in ${Math.round((Date.now() - t0) / 1000)} s`);
if (failed.length) { console.log('FAILED:'); for (const f of failed) console.log(` - ${f.label} ${f.detail}`); process.exit(1); }
console.log('audit OK');
