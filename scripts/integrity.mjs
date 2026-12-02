// Data integrity: frozen papers, races between requests, time-outs seen everywhere, marking state, deletes and moves.
// Usage: node scripts/integrity.mjs http://127.0.0.1:8788 <admin-username> <admin-password>   (takes ~20 s: one paper has to time out)
import './target.mjs';
import assert from 'node:assert/strict';

const [base, user, pass] = process.argv.slice(2);
const client = () => { const jar = {}; return async (m, p, b) => {
  const r = await fetch(`${base}/api/${p}`, { method: m, headers: { ...(b ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: b ? JSON.stringify(b) : undefined });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) jar[k] = v; else delete jar[k]; }
  return { status: r.status, data: await r.json() }; }; };
const tag = Date.now().toString(36).slice(-5).toUpperCase();
const admin = client();
assert.equal((await admin('POST', 'teacher/login', { username: user, password: pass })).status, 200);

async function teacher(name) {
  const me = { username: `${name}.${tag}`.toLowerCase(), password: 'integrity-pass1', fullName: `${name} Test`, email: `${name}@school.example` };
  const t = client();
  assert.equal((await t('POST', 'teacher/register', me)).status, 200);
  const row = (await admin('GET', 'admin/teachers')).data.find((x) => x.username === me.username);
  assert.equal((await admin('POST', `admin/teachers/${row.id}/approve`)).status, 200);
  assert.equal((await t('POST', 'teacher/login', me)).status, 200);
  t.id = row.id;
  return t;
}
const T = await teacher('intg'), U = await teacher('intu');

// one class of three students, a small bank
const cls = (await T('POST', 'classes', { name: `Int ${tag}`, prefix: `I${tag}`.slice(0, 6) })).data.id;
await T('POST', `classes/${cls}/students`, { rows: [{ roll: '1', name: 'One' }, { roll: '2', name: 'Two' }, { roll: '3', name: 'Three' }] });
const studs = (await T('GET', `classes/${cls}`)).data.students;
const student = async (roll) => {
  const s = studs.find((x) => x.roll === roll), c = client();
  assert.equal((await c('POST', 'student/login', { loginId: s.login_id, code: s.code })).status, 200);
  return c;
};
const mcq = (await T('POST', 'questions', { topic: 'Int', type: 'mcq', marks: 1, text: 'Original question', options: ['right', 'wrong'], answer: 0 })).data.id;
const short = (await T('POST', 'questions', { topic: 'Int', type: 'short', marks: 3, text: 'Explain RAM', answer: 'memory' })).data.id;
const newTest = async (extra = {}) => {
  const r = await T('POST', 'tests', { title: `Int ${tag}`, classId: cls, durationMin: 10, mcqCount: 1, shortCount: 1, maxStrikes: 0, topics: ['Int'], ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const code = (await T('POST', `tests/${r.data.id}/open`)).data.code;
  return { id: r.data.id, code };
};

// ---------- 1. a paper is frozen when it is given ----------
const t1 = await newTest();
const s1 = await student('1');
const a1 = (await s1('POST', 'exam/join', { code: t1.code })).data.attemptId;
await T('POST', `tests/${t1.id}/admit-all`);
const paper = (await s1('GET', `exam/${a1}/paper`)).data.items;
const pm = paper.find((q) => q.type === 'mcq');
assert.equal(pm.text, 'Original question');
// the teacher edits the question while the test runs: new text, and the other option is now "correct"
assert.equal((await T('POST', `questions/${mcq}`, { topic: 'Int', type: 'mcq', marks: 1, text: 'Edited question', options: ['right', 'wrong'], answer: 1 })).status, 200);
const pick = pm.options.indexOf('right');
// ---------- 2. two submits at once: the stored answers are the ones that were marked ----------
const [x, y] = await Promise.all([
  s1('POST', `exam/${a1}/submit`, { answers: { [mcq]: pick, [short]: 'it is memory' } }),
  s1('POST', `exam/${a1}/submit`, { answers: { [mcq]: 1 - pick, [short]: '' } }),
]);
assert.equal(x.data.status, 'submitted');
assert.equal(y.data.status, 'submitted');
let review = (await T('GET', `attempts/${a1}`)).data;
const rm = review.items.find((i) => i.type === 'mcq'), rs = review.items.find((i) => i.type === 'short');
assert.equal(rm.text, 'Original question', 'review shows the question as it was given, not the edit');
assert.equal(rm.correct, '0', 'marked against the answer key at the time');
assert.equal(rm.awarded, rm.answer === 0 ? 1 : 0, 'the MCQ mark matches the stored answer');
assert.equal(rs.awarded, rs.answer ? null : 0, 'a written answer stays unmarked for the teacher; a blank one gets 0');

// ---------- 3. saving marks with a written answer still blank keeps it on the to-mark list ----------
if (rs.answer) {
  let r = await T('POST', `attempts/${a1}/marks`, { marks: { [rm.id]: rm.awarded, [rs.id]: '' } });
  assert.equal(r.data.reviewed, false, 'blank written mark: not marked yet');
  r = await T('POST', `attempts/${a1}/marks`, { marks: { [rs.id]: 2.5 } });
  assert.equal(r.data.reviewed, true);
  assert.equal(r.data.score, rm.awarded + 2.5);
}

// ---------- 4. strikes sent at the same moment are all counted ----------
const s2 = await student('2');
const a2 = (await s2('POST', 'exam/join', { code: t1.code })).data.attemptId;
await T('POST', `attempts/${a2}/approve`);
await s2('GET', `exam/${a2}/paper`);
await Promise.all(Array.from({ length: 6 }, (_, i) => s2('POST', `exam/${a2}/strike`, { what: `left ${i}` })));
review = (await T('GET', `attempts/${a2}`)).data;
assert.equal(review.strikes, 6, 'every strike counted');
assert.equal(review.events.filter((e) => e.what.startsWith('left ')).length, 6, 'every strike logged');

// ---------- 5. a class with a test open can't change teacher ----------
assert.equal((await admin('POST', `classes/${cls}`, { name: `Int ${tag}`, teacherId: U.id })).status, 409);

// ---------- 6. a timed-out paper counts on the dashboard and marks book without anyone opening the test ----------
await s2('POST', `exam/${a2}/save`, { answers: {} });
assert.equal((await T('POST', `tests/${t1.id}/extra`, { minutes: -60, attemptId: a2 })).status, 200); // time is up now
await new Promise((r) => setTimeout(r, 17000)); // + the 15 s grace for a last save on a slow network
const dash = (await T('GET', 'dashboard')).data.tests.find((t) => t.id === t1.id);
assert.equal(dash.sat, 2, 'dashboard counts the paper that ran out of time');
const book = (await T('GET', `classes/${cls}/marks`)).data.marks.filter((m) => m.test_id === t1.id);
assert.equal(book.length, 2);
assert.equal((await T('GET', `attempts/${a2}`)).data.submitReason, 'time');

// ---------- 7. after the test ends the class can move; draft tests drop the old teacher's collections ----------
await T('POST', `tests/${t1.id}/end`);
const col = (await T('POST', 'collections', { name: `Int ${tag}`, questionIds: [mcq, short] })).data.id;
const draft = (await T('POST', 'tests', { title: 'Draft', classId: cls, durationMin: 5, mcqCount: 1, shortCount: 0, collections: [col] })).data.id;
assert.equal((await admin('POST', `classes/${cls}`, { name: `Int ${tag}`, teacherId: U.id })).status, 200);
assert.deepEqual((await U('GET', `tests/${draft}`)).data.collections, []);
assert.equal((await U('GET', `attempts/${a1}`)).data.items.find((i) => i.type === 'mcq').text, 'Original question', 'old papers still review the same');

// ---------- 8. deleting a teacher who owns collections (keep: none / transfer) ----------
const V = await teacher('intv');
await V('POST', 'collections', { name: 'V own', questionIds: [(await V('POST', 'questions', { topic: 'V', type: 'short', marks: 1, text: 'v?' })).data.id] });
assert.equal((await admin('DELETE', `admin/teachers/${V.id}`, { keep: 'transfer', transferTo: U.id })).status, 200);
assert.ok((await U('GET', 'collections')).data.some((c) => c.name === 'V own'), 'collections move with a transfer');
assert.equal((await admin('DELETE', `admin/teachers/${T.id}`, { keep: 'none' })).status, 200, 'owner of a collection can be deleted');
assert.equal((await admin('DELETE', `admin/teachers/${U.id}`, { keep: 'none' })).status, 200);

// ---------- 9. the old /start alias is gone ----------
assert.equal((await admin('POST', `tests/${t1.id}/start`)).status, 404);

console.log('integrity checks passed');
