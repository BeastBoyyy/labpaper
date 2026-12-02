// End-to-end check of logins & accounts against a running site.
// Usage: node scripts/smoke.mjs http://127.0.0.1:8788 <admin-username> <admin-password>
// Creates a throwaway teacher + class, checks the rules, then deletes them.
import './target.mjs';
import assert from 'node:assert/strict';

const [base, adminUser, adminPass] = process.argv.slice(2);
if (!adminPass) { console.error('Usage: node scripts/smoke.mjs <url> <admin-user> <admin-pass>'); process.exit(1); }

// Tiny client with its own cookie jar (one per simulated browser).
function client(extraHeaders = {}) {
  const jar = {};
  return async (method, path, body) => {
    const res = await fetch(`${base}/api/${path}`, {
      method,
      headers: { ...extraHeaders, ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) jar[k] = v; else delete jar[k]; }
    return { status: res.status, data: await res.json() };
  };
}

const admin = client(), teacher = client(), pcA = client(), pcB = client(), stranger = client();
const tag = Date.now().toString(36).slice(-4).toUpperCase();

// Teacher login rules
assert.equal((await admin('POST', 'teacher/login', { username: adminUser, password: 'wrong' })).status, 401);
const login = await admin('POST', 'teacher/login', { username: adminUser, password: adminPass });
assert.equal(login.status, 200, JSON.stringify(login.data));
assert.equal(login.data.role, 'admin');

// Admin creates a teacher, who must change password before anything else
const t = await admin('POST', 'admin/teachers', { username: `smoke${tag}`.toLowerCase() });
assert.equal(t.status, 200);
assert.equal((await teacher('POST', 'teacher/login', { username: t.data.username, password: t.data.tempPassword })).data.mustChangePassword, true);
assert.equal((await teacher('GET', 'classes')).status, 403, 'must change password first');
assert.equal((await teacher('POST', 'teacher/password', { currentPassword: t.data.tempPassword, newPassword: 'newpass123' })).status, 200);
assert.equal((await teacher('GET', 'admin/teachers')).status, 403, 'teachers are not admins');

// Teacher makes a class and adds students
const cls = await teacher('POST', 'classes', { name: `Smoke ${tag}`, prefix: `Z${tag}` });
assert.equal(cls.status, 200, JSON.stringify(cls.data));
const add = await teacher('POST', `classes/${cls.data.id}/students`, { rows: [{ roll: '1', name: 'Aarav' }, { roll: '2', name: 'Diya' }, { roll: '1', name: 'Dup' }, { roll: '', name: 'Bad' }] });
assert.deepEqual([add.data.added, add.data.skipped.length], [2, 2]);
const detail = (await teacher('GET', `classes/${cls.data.id}`)).data;
const aarav = detail.students.find((s) => s.roll === '1');
assert.equal(aarav.login_id, `Z${tag}-1`);
assert.equal((await stranger('GET', `classes/${cls.data.id}`)).status, 401, 'not logged in');

// Student login: lowercase / no dash still works; second computer is blocked and flagged
const ok = await pcA('POST', 'student/login', { loginId: `z${tag.toLowerCase()} 1`, code: aarav.code.toLowerCase() });
assert.equal(ok.status, 200, JSON.stringify(ok.data));
assert.equal((await pcA('GET', 'student/me')).data.name, 'Aarav');
assert.equal((await pcB('POST', 'student/login', { loginId: aarav.login_id, code: aarav.code })).status, 409, 'one computer at a time');
let a = (await teacher('GET', `classes/${cls.data.id}`)).data.students.find((s) => s.id === aarav.id);
assert.ok(a.online && a.flagged_at, 'teacher sees online + flagged');

// Teacher signs the student out → the other computer can log in; old session dies
assert.equal((await teacher('POST', `students/${aarav.id}/sign-out`)).status, 200);
assert.equal((await pcA('GET', 'student/me')).status, 401);
assert.equal((await pcB('POST', 'student/login', { loginId: aarav.login_id, code: aarav.code })).status, 200);

// New code: old code stops working
const nc = await teacher('POST', `students/${aarav.id}/new-code`);
assert.equal((await pcA('POST', 'student/login', { loginId: aarav.login_id, code: aarav.code })).status, 401);
assert.equal((await pcA('POST', 'student/login', { loginId: aarav.login_id, code: nc.data.code })).status, 200);

// ---------- exam flow ----------
const diya = detail.students.find((s) => s.roll === '2');
const topic = `Smoke topic ${tag}`;
const mcqs = [];
for (let i = 0; i < 6; i++) {
  const r = await teacher('POST', 'questions', { topic, type: 'mcq', difficulty: 'easy', marks: 1, text: `Q${i}: pick R${i}`, options: [`W${i}a`, `R${i}`, `W${i}b`, `W${i}c`], answer: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  mcqs.push(r.data.id);
}
for (let i = 0; i < 2; i++) await teacher('POST', 'questions', { topic, type: 'short', marks: 2, text: `S${i}: type binary`, answer: 'Binary' });
assert.equal((await teacher('POST', 'questions', { topic, type: 'mcq', marks: 1, text: 'no answer', options: ['a', 'b'] })).status, 400);

const tooBig = await teacher('POST', 'tests', { title: 'x', classId: cls.data.id, durationMin: 10, mcqCount: 7, shortCount: 0, maxStrikes: 2, topics: [topic] });
assert.equal(tooBig.status, 400, 'bank too small is refused');
const test = await teacher('POST', 'tests', { title: `Smoke ${tag}`, classId: cls.data.id, durationMin: 10, mcqCount: 3, shortCount: 1, maxStrikes: 2, topics: [topic] });
assert.equal(test.status, 200, JSON.stringify(test.data));
const tid = test.data.id;
const { code } = (await teacher('POST', `tests/${tid}/open`)).data;
assert.match(code, /^\d{5}$/);

// short link redirects; other pages still load
const short = await fetch(`${base}/${code}`, { redirect: 'manual' });
assert.equal(short.status, 302);
assert.ok(short.headers.get('location').endsWith(`/?t=${code}`));
assert.equal((await fetch(`${base}/teacher`)).status, 200);

const aJoin = await pcA('POST', 'exam/join', { code });
assert.deepEqual([aJoin.data.status, aJoin.data.endsAt], ['waiting', null], JSON.stringify(aJoin.data));
const aid = aJoin.data.attemptId;
assert.equal((await pcA('GET', `exam/${aid}/paper`)).data.items, null, 'no paper before START');
assert.equal((await pcA('POST', 'exam/join', { code: '00000' })).status, 404);

assert.equal((await teacher('POST', `tests/${tid}/admit-all`)).status, 200);
const paper = (await pcA('GET', `exam/${aid}/paper`)).data;
assert.equal(paper.status, 'writing');
assert.ok(paper.endsAt - paper.serverNow >= 595, 'own 10-minute clock');
assert.equal(paper.items.length, 4);
assert.ok(!JSON.stringify(paper.items).includes('"correct"'), 'answers are not sent to students');

// late joiner waits to be let in, then gets the full time
await pcB('POST', 'student/login', { loginId: diya.login_id, code: diya.code });
const dJoin = await pcB('POST', 'exam/join', { code });
assert.equal(dJoin.data.status, 'waiting');
const did = dJoin.data.attemptId;
assert.equal((await teacher('POST', `attempts/${did}/approve`)).status, 200);
const dSt = (await pcB('GET', `exam/${did}`)).data;
assert.equal(dSt.status, 'writing');
assert.ok(dSt.endsAt - dSt.serverNow >= 595, 'late joiner gets the full time');

// Aarav answers everything right (options are shuffled, so find "R…" by text)
const answers = {};
for (const q of paper.items) answers[q.id] = q.type === 'mcq' ? q.options.findIndex((o) => o.startsWith('R')) : ' binary ';
assert.equal((await pcA('POST', `exam/${aid}/save`, { answers })).data.status, 'writing');

// reopening the paper locks it; teacher unlock lets it open once more with answers kept
assert.equal((await pcA('GET', `exam/${aid}/paper`)).data.status, 'locked');
assert.equal((await pcA('POST', `exam/${aid}/save`, { answers: {} })).data.status, 'locked', 'locked papers cannot be changed');
await teacher('POST', `attempts/${aid}/unlock`);
const again = (await pcA('GET', `exam/${aid}/paper`)).data;
assert.deepEqual(Object.fromEntries(again.items.map((q) => [q.id, q.answer])), answers, 'saved answers survive the lock');

// Diya leaves the page twice → auto-submitted
await pcB('GET', `exam/${did}/paper`);
assert.equal((await pcB('POST', `exam/${did}/strike`, { what: 'switched tab' })).data.strikes, 1);
const s2 = (await pcB('POST', `exam/${did}/strike`, { what: 'left fullscreen' })).data;
assert.deepEqual([s2.status, s2.submitReason], ['submitted', 'strikes']);

// Aarav submits; marked automatically (one-word written answer matches the model answer)
const sub = (await pcA('POST', `exam/${aid}/submit`, { answers })).data;
assert.deepEqual([sub.status, sub.submitReason], ['submitted', 'student']);
let board = (await teacher('GET', `tests/${tid}`)).data.board;
const aRow = board.find((r) => r.student_id === aarav.id);
assert.deepEqual([aRow.score, aRow.max_score, aRow.answered, aRow.total], [5, 5, 4, 4]);

// teacher marks Diya's written answer by hand
const review = (await teacher('GET', `attempts/${did}`)).data;
assert.deepEqual(review.events.map((e) => e.what), ['switched tab', 'left fullscreen']);
const sq = review.items.find((q) => q.type === 'short');
assert.equal((await teacher('POST', `attempts/${did}/marks`, { marks: { [sq.id]: 9 } })).status, 400, 'cannot give more than full marks');
assert.equal((await teacher('POST', `attempts/${did}/marks`, { marks: { [sq.id]: 1.5 } })).data.score, 1.5);

// different students, different question sets where the bank allows (6 MCQs, 3 each → no overlap)
const dPaper = (await teacher('GET', `attempts/${did}`)).data.items.filter((q) => q.type === 'mcq').map((q) => q.id);
const aPaper = again.items.filter((q) => q.type === 'mcq').map((q) => q.id);
assert.equal(dPaper.filter((id) => aPaper.includes(id)).length, 0, 'papers do not overlap');

// end: code is freed
assert.equal((await teacher('POST', `tests/${tid}/end`)).status, 200);
assert.equal((await pcA('POST', 'exam/join', { code })).status, 404);
assert.equal((await stranger('GET', `tests/${tid}`)).status, 401);
console.log('exam flow OK');

// ---------- lockdown mode: only Safe Exam Browser may take the test ----------
const sebPc = client({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 SEB/3.10.3.960' });
const lt = await teacher('POST', 'tests', { title: `Lock ${tag}`, classId: cls.data.id, durationMin: 5, mcqCount: 2, shortCount: 0, maxStrikes: 2, topics: [topic], mode: 'lockdown' });
assert.equal(lt.status, 200, JSON.stringify(lt.data));
const lcode = (await teacher('POST', `tests/${lt.data.id}/open`)).data.code;
assert.equal((await teacher('GET', `tests/${lt.data.id}`)).data.mode, 'lockdown');
const blocked = await pcA('POST', 'exam/join', { code: lcode });
assert.equal(blocked.status, 403, 'normal browser is refused');
assert.match(blocked.data.error, /Lockdown/);
await teacher('POST', `students/${aarav.id}/sign-out`);
assert.equal((await sebPc('POST', 'student/login', { loginId: aarav.login_id, code: nc.data.code, pc: 'LAB-07' })).status, 200);
const lj = (await sebPc('POST', 'exam/join', { code: lcode })).data;
assert.deepEqual([lj.status, lj.lockdown], ['waiting', true]);
await teacher('POST', `tests/${lt.data.id}/admit-all`);
assert.equal((await sebPc('GET', `exam/${lj.attemptId}/paper`)).data.items.length, 2);
const lrow = (await teacher('GET', `tests/${lt.data.id}`)).data.board.find((r) => r.student_id === aarav.id);
assert.deepEqual([lrow.pc, lrow.seb], ['LAB-07', 1], 'board shows seat and lockdown app');
assert.equal((await teacher('POST', `tests/${lt.data.id}/end`)).status, 200);
console.log('lockdown OK');

// ---------- Phase 4: Excel import, chatbot paste, templates, AI ----------
const t4 = `Smoke four ${tag}`;
const xl = await teacher('POST', 'questions/import', { questions: [
  { topic: t4, question: 'How many bits in a byte?', answer: 'B', marks: '1', difficulty: '', options: ['4', '8', '16', '', '', ''] },
  { topic: t4, question: 'Full form of ALU?', answer: 'Arithmetic Logic Unit', marks: '2', difficulty: 'easy', options: ['', '', '', '', '', ''] },
  { topic: t4, question: 'Bad MCQ', answer: 'Z', marks: '1', options: ['a', 'b'] },
  { topic: t4, question: 'How many bits in a byte?', answer: 'b', options: ['4', '8'] },
] });
assert.equal(xl.status, 200, JSON.stringify(xl.data));
const [d0, d1, d2, d3] = xl.data.drafts;
assert.deepEqual([d0.type, d0.answer, d0.error, d0.warnings.length], ['mcq', 1, null, 0]);
assert.deepEqual([d1.type, d1.answer, d1.difficulty, d1.error], ['short', 'Arithmetic Logic Unit', 'easy', null]);
assert.ok(d2.error, 'letter Z is not an option');
assert.match(d3.warnings.join(), /Already/);
const saved = await teacher('POST', 'questions/import', { questions: [d0, d1, d2], save: true });
assert.deepEqual([saved.data.added, saved.data.skipped], [2, 1]);
assert.equal((await teacher('POST', 'questions', { topic: t4, type: 'short', marks: 1, text: 'Convert {{n}}', answer: '{{bin(n)}}', vars: 'n = 5' })).status, 400);
assert.equal((await teacher('POST', 'questions', { topic: t4, type: 'short', marks: 1, text: 'Convert {{n}} to binary', answer: '{{bin(n)}}', vars: 'n = 5..60' })).status, 200);
const pasted = await teacher('POST', 'questions/import', { topic: t4, syllabus: 'Input devices: keyboard, mouse, scanner. Output devices: monitor, printer.',
  text: 'Sure! Here you go:\n```json\n[{"type":"mcq","question":"Which is an input device?","options":["Monitor","Keyboard","Printer","Speaker"],"answer":"Keyboard","syllabus_line":"Input devices: keyboard, mouse, scanner"}]\n```' });
assert.deepEqual([pasted.data.drafts[0].answer, pasted.data.drafts[0].warnings], [1, []]);
const outside = await teacher('POST', 'questions/import', { topic: t4, syllabus: 'Input devices: keyboard.', text: '[{"question":"What is a qubit?","answer":"quantum bit","syllabus_line":""}]' });
assert.match(outside.data.drafts[0].warnings.join(), /syllabus/);
assert.equal((await teacher('POST', 'questions/import', { text: 'Sorry, I cannot help with that.' })).status, 400);
const pr = await teacher('POST', 'ai/questions', { topic: t4, count: 3, type: 'mcq', syllabus: 'Input devices', promptOnly: true });
assert.match(pr.data.prompt, /bits in a byte|Full form of ALU/, 'bank questions are the examples');

const tt = await teacher('POST', 'tests', { title: `T4 ${tag}`, classId: cls.data.id, durationMin: 5, mcqCount: 1, shortCount: 2, maxStrikes: 0, topics: [t4] });
assert.equal(tt.status, 200, JSON.stringify(tt.data));
const tcode = (await teacher('POST', `tests/${tt.data.id}/open`)).data.code;
const tj = (await sebPc('POST', 'exam/join', { code: tcode })).data;
await teacher('POST', `tests/${tt.data.id}/admit-all`);
const items = (await sebPc('GET', `exam/${tj.attemptId}/paper`)).data.items;
const tq = items.find((q) => /^Convert \d+ to binary$/.test(q.text));
assert.ok(tq, 'template filled in: ' + JSON.stringify(items.map((q) => q.text)));
const num = Number(tq.text.match(/\d+/)[0]);
const mq = items.find((q) => q.type === 'mcq'), aq = items.find((q) => /ALU/.test(q.text));
await sebPc('POST', `exam/${tj.attemptId}/submit`, { answers: { [tq.id]: num.toString(2), [mq.id]: mq.options.indexOf('8'), [aq.id]: 'arithmetic and logic unit' } });
const rev = (await teacher('GET', `attempts/${tj.attemptId}`)).data;
const rq = rev.items.find((q) => q.id === tq.id);
assert.deepEqual([rq.text, rq.awarded, rq.correct, rev.score], [tq.text, 1, num.toString(2), 2], 'teacher sees the same numbers; template auto-marked');
if (!process.env.SKIP_AI) {
  const sg = await teacher('POST', `attempts/${tj.attemptId}/suggest`);
  assert.equal(sg.status, 200, JSON.stringify(sg.data));
  const s = sg.data.suggestions[aq.id];
  assert.ok(s && s.marks >= 0 && s.marks <= 2 && s.reason, JSON.stringify(sg.data));
  const gen = await teacher('POST', 'ai/questions', { topic: t4, count: 2, type: 'mcq', marks: 1, syllabus: 'Input devices: keyboard, mouse, scanner. Output devices: monitor, printer, speaker.' });
  assert.equal(gen.status, 200, JSON.stringify(gen.data));
  assert.ok(gen.data.drafts.length >= 1 && gen.data.drafts.every((d) => d.type === 'mcq'), JSON.stringify(gen.data));
  console.log('AI marks:', JSON.stringify(s), '\nAI question:', JSON.stringify(gen.data.drafts[0]));
}
console.log('phase 4 OK');

// ---------- Phase 5: seat lock ----------
// Aarav is logged in on sebPc at PC "LAB-07": "use the PCs they are on now" makes that his seat.
assert.equal((await teacher('POST', `classes/${cls.data.id}/seats`, { fromLogins: true })).data.updated, 1);
assert.deepEqual((await teacher('POST', `classes/${cls.data.id}/seats`, { rows: [{ roll: '2', seat: '08' }, { roll: '99', seat: '1' }] })).data.missing, ['99']);
const seats = Object.fromEntries((await teacher('GET', `classes/${cls.data.id}`)).data.students.map((s) => [s.roll, s.seat]));
assert.deepEqual(seats, { 1: 'LAB-07', 2: '08' });
const sl = await teacher('POST', 'tests', { title: `Seat ${tag}`, classId: cls.data.id, durationMin: 5, mcqCount: 1, shortCount: 0, maxStrikes: 0, topics: [topic], seatLock: true });
const scode = (await teacher('POST', `tests/${sl.data.id}/open`)).data.code;
await teacher('POST', `students/${diya.id}/sign-out`);
const pcC = client();
assert.equal((await pcC('POST', 'student/login', { loginId: diya.login_id, code: diya.code, pc: 'lab-7' })).status, 200);
const dj = (await pcC('POST', 'exam/join', { code: scode })).data;
assert.equal(dj.status, 'pending', 'wrong seat needs the teacher');
const aj = (await sebPc('POST', 'exam/join', { code: scode })).data;
assert.equal(aj.status, 'waiting', 'LAB-07 is his seat');
assert.match((await teacher('GET', `tests/${sl.data.id}`)).data.board.find((r) => r.student_id === diya.id).last_event, /lab-7 but their seat is 08/);
await teacher('POST', `attempts/${dj.attemptId}/approve`);
await teacher('POST', `tests/${sl.data.id}/admit-all`);
assert.ok((await pcC('GET', `exam/${dj.attemptId}/paper`)).data.items, 'approved: paper opens on the PC she is on');
await teacher('POST', `students/${aarav.id}/sign-out`);
const pcD = client();
assert.equal((await pcD('POST', 'student/login', { loginId: aarav.login_id, code: nc.data.code, pc: 'LAB-09' })).status, 200);
assert.equal((await pcD('GET', `exam/${aj.attemptId}/paper`)).data.status, 'locked', 'his paper is tied to his seat');
await teacher('POST', `tests/${sl.data.id}/end`);
console.log('seat lock OK');

// ---------- Phase 5: offline pack ----------
const ot = await teacher('POST', 'tests', { title: `Off ${tag}`, classId: cls.data.id, durationMin: 5, mcqCount: 2, shortCount: 1, maxStrikes: 2, topics: [topic] });
const opack = await teacher('POST', `tests/${ot.data.id}/offline`, { studentIds: [diya.id, aarav.id] });
assert.equal(opack.status, 200, JSON.stringify(opack.data));
assert.match(opack.data.pin, /^\d{6}$/);
const dpaper = opack.data.students.find((s) => s.loginId === diya.login_id);
assert.equal(opack.data.students.length, 2);
assert.ok(dpaper.items.every((q) => q.answer === null || q.answer === '') && !JSON.stringify(opack.data).includes('"correct"'), 'no answers in the pack');
const packAgain = await teacher('POST', `tests/${ot.data.id}/offline`, { studentIds: [diya.id] });
assert.deepEqual(packAgain.data.students[0].items.map((q) => q.text), dpaper.items.map((q) => q.text), 'downloading again gives the same papers');
const ocode = (await teacher('POST', `tests/${ot.data.id}/open`)).data.code;
assert.equal((await pcD('POST', 'exam/join', { code: ocode })).data.status, 'waiting', 'offline student who came online instead');
await teacher('POST', `tests/${ot.data.id}/admit-all`);
const opin = (await teacher('GET', `tests/${ot.data.id}`)).data.offlinePin;
assert.equal(opin, opack.data.pin);
await teacher('POST', `tests/${ot.data.id}/end`);
assert.equal((await teacher('GET', `tests/${ot.data.id}`)).data.board.find((r) => r.student_id === diya.id).status, 'offline', 'ending the test waits for her file');
const right = Object.fromEntries(dpaper.items.map((q) => [q.id, q.type === 'mcq' ? q.options.findIndex((o) => /^R\d/.test(o)) : 'Binary']));
const file = { kind: 'classtest-answers', testId: ot.data.id, attemptId: dpaper.attemptId, answers: right, strikes: 1, events: [{ t: 1, what: 'left fullscreen' }], reason: 'time', fileName: 'answers-x.json' };
const upl = await teacher('POST', `tests/${ot.data.id}/offline-answers`, { files: [file, { testId: 999, attemptId: 1, fileName: 'other.json' }] });
assert.deepEqual([upl.data.added, upl.data.problems.length], [1, 1]);
const drow = (await teacher('GET', `tests/${ot.data.id}`)).data.board.find((r) => r.student_id === diya.id);
assert.deepEqual([drow.status, drow.offline, drow.score, drow.max_score, drow.strikes, drow.submit_reason], ['submitted', 1, 4, 4, 1, 'time']);
assert.equal((await teacher('POST', `tests/${ot.data.id}/offline-answers`, { files: [file] })).data.added, 0, 'same file twice is ignored');
console.log('offline pack OK');

// Lockout after 5 wrong codes, even with the right code afterwards
for (let i = 0; i < 5; i++) await stranger('POST', 'student/login', { loginId: diya.login_id, code: 'AAAAAA' });
assert.equal((await stranger('POST', 'student/login', { loginId: diya.login_id, code: diya.code })).status, 429);

// ---------- own clocks, test controls, scheduling, profiles, teacher management ----------
{
  const full = (st) => st.endsAt - st.serverNow;
  const ct = await teacher('POST', 'tests', { title: `Clock ${tag}`, classId: cls.data.id, durationMin: 2, mcqCount: 1, shortCount: 0, maxStrikes: 0, topics: [topic],
    showScore: '1', passPct: 50, instructions: 'Read carefully', shuffleQuestions: '', shuffleOptions: '', difficulty: ['easy'] });
  assert.equal(ct.status, 200, JSON.stringify(ct.data));
  const cd = (await teacher('GET', `tests/${ct.data.id}`)).data;
  assert.deepEqual([cd.showScore, cd.passPct, cd.shuffleOptions, cd.difficulty], [true, 50, false, ['easy']]);
  const ccode = (await teacher('POST', `tests/${ct.data.id}/open`)).data.code;
  // edit while open: title and time change, the paper does not
  assert.equal((await teacher('POST', `tests/${ct.data.id}`, { title: `Clock2 ${tag}`, durationMin: 3, mcqCount: 5 })).status, 200);
  const ce = (await teacher('GET', `tests/${ct.data.id}`)).data;
  assert.deepEqual([ce.title, ce.durationMin, ce.mcqCount], [`Clock2 ${tag}`, 3, 1], 'paper fixed once open');
  await teacher('POST', `students/${aarav.id}/sign-out`);
  const p1 = client(), p2 = client();
  await p1('POST', 'student/login', { loginId: aarav.login_id, code: nc.data.code });
  await teacher('POST', `students/${diya.id}/sign-out`);
  await p2('POST', 'student/login', { loginId: diya.login_id, code: diya.code });
  const j1 = (await p1('POST', 'exam/join', { code: ccode })).data;
  assert.deepEqual([j1.status, j1.endsAt, j1.instructions], ['waiting', null, 'Read carefully'], 'no clock in the waiting room');
  assert.equal((await teacher('POST', `tests/${ct.data.id}/admit-all`)).data.admitted, 1);
  const w1 = (await p1('GET', `exam/${j1.attemptId}/paper`)).data;
  assert.ok(full(w1) >= 175 && full(w1) <= 180, `own clock: ${full(w1)}`);
  await new Promise((r) => setTimeout(r, 2200));
  const j2 = (await p2('POST', 'exam/join', { code: ccode })).data; // joins late
  assert.equal(j2.status, 'waiting');
  await teacher('POST', `attempts/${j2.attemptId}/approve`);
  const w2 = (await p2('GET', `exam/${j2.attemptId}`)).data;
  assert.ok(full(w2) >= 178 && w2.endsAt > w1.endsAt, 'late student still gets the full time');
  // extra time: one student, then everyone
  assert.equal((await teacher('POST', `tests/${ct.data.id}/extra`, { minutes: 5, attemptId: j1.attemptId })).data.changed, 1);
  assert.equal((await p1('GET', `exam/${j1.attemptId}`)).data.endsAt, w1.endsAt + 300);
  assert.equal((await teacher('POST', `tests/${ct.data.id}/extra`, { minutes: 1 })).data.changed, 2);
  assert.equal((await teacher('POST', `tests/${ct.data.id}/extra`, { minutes: 500 })).status, 400);
  // retake: Diya's paper is thrown away, she joins again for a new one
  assert.equal((await teacher('POST', `attempts/${j2.attemptId}/reset`)).status, 200);
  assert.equal((await p2('GET', `exam/${j2.attemptId}`)).status, 404);
  const j3 = (await p2('POST', 'exam/join', { code: ccode })).data;
  assert.equal(j3.status, 'waiting');
  // teacher takes Aarav's paper in; he sees his marks (show score is on)
  await p1('POST', `exam/${j1.attemptId}/save`, { answers: {} });
  assert.equal((await teacher('POST', `attempts/${j1.attemptId}/submit`)).status, 200);
  const s1 = (await p1('GET', `exam/${j1.attemptId}`)).data;
  assert.deepEqual([s1.status, s1.submitReason, s1.score, s1.maxScore], ['submitted', 'teacher', 0, 1]);
  // auto-admit: no waiting room
  await teacher('POST', `tests/${ct.data.id}`, { autoAdmit: '1' });
  await teacher('POST', `attempts/${j3.attemptId}/reset`);
  const j4 = (await p2('POST', 'exam/join', { code: ccode })).data;
  assert.equal(j4.status, 'writing', 'auto-admit starts the clock on join');
  assert.ok(full(j4) >= 175);
  await teacher('POST', `tests/${ct.data.id}/end`);
  // answer sheets
  const sh = (await teacher('GET', `tests/${ct.data.id}/sheets`)).data;
  assert.equal(sh.sheets.length, 2);
  assert.ok(sh.sheets[0].items[0].text && sh.className === `Smoke ${tag}` && sh.date, JSON.stringify(sh).slice(0, 200));
  assert.equal((await teacher('GET', `tests/${ct.data.id}/sheets?attempt=${j1.attemptId}`)).data.sheets.length, 1);
  assert.equal((await stranger('GET', `tests/${ct.data.id}/sheets`)).status, 401);
  // copy
  const cp = await teacher('POST', `tests/${ct.data.id}/copy`, {});
  const cpd = (await teacher('GET', `tests/${cp.data.id}`)).data;
  assert.deepEqual([cpd.status, cpd.title, cpd.durationMin, cpd.passPct, cpd.code], ['draft', `Clock2 ${tag} (copy)`, 3, 50, null]);
  // scheduled: the code is made now; the test opens by itself when the time comes
  const soon = Math.floor(Date.now() / 1000) + 3;
  assert.equal((await teacher('POST', `tests/${cp.data.id}`, { scheduledAt: soon })).status, 200);
  const sd = (await teacher('GET', `tests/${cp.data.id}`)).data;
  assert.ok(sd.status === 'draft' && /^\d{5}$/.test(sd.code), 'scheduled test has its code early');
  assert.equal((await p2('POST', 'exam/join', { code: sd.code })).status, 400, 'too early');
  assert.equal((await teacher('POST', `tests/${cp.data.id}`, { scheduledAt: 1000 })).status, 400, 'time in the past');
  await new Promise((r) => setTimeout(r, 4500));
  assert.equal((await p2('POST', 'exam/join', { code: sd.code })).data.status, 'writing', 'opened by itself (the copy kept auto-admit)');
  assert.equal((await teacher('GET', `tests/${cp.data.id}`)).data.status, 'running');
  await teacher('POST', `tests/${cp.data.id}/end`);
  // dashboard and marks book
  const dash = (await teacher('GET', 'dashboard')).data;
  const dt = dash.tests.find((x) => x.id === ct.data.id);
  assert.deepEqual([dt.sat, dash.classes[0].students], [2, 2]);
  const mb = (await teacher('GET', `classes/${cls.data.id}/marks`)).data;
  assert.ok(mb.tests.some((x) => x.id === ct.data.id) && mb.students.length === 2 && mb.marks.length >= 2);
  console.log('own clocks + test controls OK');
}
{
  // classes, students, topics
  assert.equal((await teacher('POST', `classes/${cls.data.id}`, { name: `Renamed ${tag}` })).status, 200);
  assert.equal((await teacher('GET', `classes/${cls.data.id}`)).data.name, `Renamed ${tag}`);
  const ed = await teacher('POST', `students/${diya.id}`, { name: 'Diya S', roll: '22', seat: '08' });
  assert.equal(ed.data.loginId, `Z${tag}-22`);
  assert.equal((await teacher('POST', `students/${diya.id}`, { roll: '1' })).status, 409, 'roll already used');
  await teacher('POST', `students/${diya.id}/sign-out`);
  assert.equal((await client()('POST', 'student/login', { loginId: `Z${tag}-22`, code: diya.code })).status, 200, 'new Student ID works');
  assert.equal((await teacher('POST', 'topics', { from: topic, to: `${topic} R` })).data.changed, 8);
  assert.ok((await teacher('GET', 'questions')).data.every((q) => q.topic !== topic));
  // own profile
  const uname = `smk${tag}`.toLowerCase();
  assert.equal((await teacher('POST', 'teacher/profile', { username: uname, fullName: 'Smoke Teacher', email: 'not-an-email' })).status, 400);
  assert.equal((await teacher('POST', 'teacher/profile', { username: uname, fullName: 'Smoke Teacher', subject: 'CS' })).status, 200);
  const pr = (await teacher('GET', 'teacher/profile')).data;
  assert.deepEqual([pr.username, pr.fullName, pr.subject], [uname, 'Smoke Teacher', 'CS']);
  t.data.username = uname;
  // admin: details, role, password, delete with transfer / delete everything
  const tid2 = (await admin('GET', 'admin/teachers')).data.find((x) => x.username === uname).id;
  assert.equal((await admin('GET', `admin/teachers/${tid2}/dashboard`)).data.profile.fullName, 'Smoke Teacher');
  assert.equal((await admin('POST', `admin/teachers/${tid2}`, { username: uname, fullName: 'Smoke T', subject: 'CS' })).status, 200);
  assert.equal((await admin('POST', `admin/teachers/${tid2}/password`, { password: 'short' })).status, 400);
  assert.equal((await admin('POST', `admin/teachers/${tid2}/password`, { password: 'chosen-by-admin', mustChange: false })).status, 200);
  assert.equal((await teacher('GET', 'classes')).status, 401, 'setting a password logs them out');
  const t2 = client();
  assert.equal((await t2('POST', 'teacher/login', { username: uname, password: 'chosen-by-admin' })).data.mustChangePassword, false);
  const helper = (await admin('POST', 'admin/teachers', { username: `hlp${tag}`.toLowerCase() })).data;
  const hid = (await admin('GET', 'admin/teachers')).data.find((x) => x.username === helper.username).id;
  assert.equal((await admin('DELETE', `admin/teachers/${tid2}`, { keep: 'transfer', transferTo: hid })).status, 200);
  const moved = (await admin('GET', `admin/teachers/${hid}/dashboard`)).data;
  assert.ok(moved.classes.some((c) => c.id === cls.data.id) && moved.bank.questions >= 8, 'class and questions moved to the other teacher');
  assert.equal((await admin('DELETE', `admin/teachers/${hid}`, { keep: 'none' })).status, 200);
  assert.equal((await admin('GET', `classes/${cls.data.id}`)).status, 404, 'delete everything removes their class');
  console.log('management OK');
}

// (the management checks above deleted the teacher, the class and everything in it)
console.log('smoke test OK');
