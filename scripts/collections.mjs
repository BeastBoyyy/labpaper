// Collections and the photo/PDF import rules. Usage: node scripts/collections.mjs <base-url> <admin-username> <admin-password>
// (Run against local dev without the AI binding: the AI steps must then answer 503, never 500.)
import './target.mjs';
import assert from 'node:assert/strict';
const [base, user, pass] = process.argv.slice(2);
const client = () => { const jar = {}; return async (m, p, b) => {
  const r = await fetch(`${base}/api/${p}`, { method: m, headers: { ...(b ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: b ? JSON.stringify(b) : undefined });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) jar[k] = v; else delete jar[k]; }
  return { status: r.status, data: await r.json() }; }; };
const tag = Date.now().toString(36).slice(-5);
const admin = client();
assert.equal((await admin('POST', 'teacher/login', { username: user, password: pass })).status, 200);

// two fresh teachers (sign up + approve), so the checks don't depend on what's already in the database
async function teacher(name) {
  const me = { username: `${name}.${tag}`, password: 'collect-pass1', fullName: `${name} Test`, email: `${name}@school.example` };
  const anon = client();
  assert.equal((await anon('POST', 'teacher/register', me)).status, 200);
  const row = (await admin('GET', 'admin/teachers')).data.find((t) => t.username === me.username.toLowerCase());
  assert.equal((await admin('POST', `admin/teachers/${row.id}/approve`)).status, 200);
  assert.equal((await anon('POST', 'teacher/login', me)).status, 200);
  return anon;
}
const b = await teacher('colb'), c = await teacher('colc');

// import returns the new ids
const mk = (topic, n, type) => Array.from({ length: n }, (_, i) => type === 'mcq'
  ? { topic, question: `${topic} MCQ ${i + 1} ${tag}?`, options: ['one', 'two', 'three', 'four'], answer: 'B', marks: 1 }
  : { topic, question: `${topic} written ${i + 1} ${tag}?`, answer: 'model', marks: 2, type: 'short' });
const imp = await b('POST', 'questions/import', { questions: [...mk('Net', 4, 'mcq'), ...mk('Net', 2, 'short'), ...mk('Bin', 3, 'mcq')], save: true });
assert.equal(imp.status, 200);
assert.equal(imp.data.added, 9);
assert.equal(imp.data.ids.length, 9);
const [m1, m2, m3, m4, s1, s2, b1] = imp.data.ids;

// make + list
assert.equal((await b('POST', 'collections', { name: '' })).status, 400, 'name needed');
const made = await b('POST', 'collections', { name: 'Paper A', note: 'half-yearly', questionIds: [m1, m2, s1, s1, 999999] });
assert.equal(made.status, 200);
assert.equal(made.data.added, 3, 'duplicates and unknown ids ignored');
const A = made.data.id;
let list = (await b('GET', 'collections')).data;
assert.deepEqual(list.map((x) => [x.name, x.mcq, x.short, x.marks]), [['Paper A', 2, 1, 4]]);
assert.deepEqual((await c('GET', 'collections')).data, [], "another teacher sees none of them");

// the bank says which collections each question is in
const bank = (await b('GET', 'questions')).data;
assert.deepEqual(bank.find((q) => q.id === m1).cols, [A]);
assert.deepEqual(bank.find((q) => q.id === m3).cols, []);

// another teacher can't read, change or delete it, nor put B's questions in their own collection
assert.equal((await c('GET', `collections/${A}`)).status, 404);
assert.equal((await c('POST', `collections/${A}`, { questionIds: [m3] })).status, 404);
assert.equal((await c('DELETE', `collections/${A}`)).status, 404);
assert.equal((await c('POST', 'collections', { name: 'Stolen', questionIds: [m1, m2] })).data.added, 0);

// rename, take out, add again
assert.equal((await b('POST', `collections/${A}`, { name: 'Paper A (2025)', note: '' })).status, 200);
let r = await b('POST', `collections/${A}`, { remove: [m2] });
assert.equal(r.data.removed, 1);
r = await b('POST', `collections/${A}`, { questionIds: [m1, m2, m3] });
assert.equal(r.data.added, 2, 'm1 was already in');
let detail = (await b('GET', `collections/${A}`)).data;
assert.equal(detail.name, 'Paper A (2025)');
assert.equal(detail.note, null);
assert.deepEqual(detail.questions.map((q) => q.id).sort((x, y) => x - y), [m1, m2, m3, s1].sort((x, y) => x - y));
// deleted questions drop out of it
assert.equal((await b('DELETE', `questions/${m3}`)).status, 200);
detail = (await b('GET', `collections/${A}`)).data;
assert.equal(detail.questions.length, 3);

// tests draw only from the ticked collections
const cls = await b('POST', 'classes', { name: `Col ${tag}`, prefix: `C${tag}`.slice(0, 6) });
assert.equal(cls.status, 200);
const testBody = { title: 'From paper A', classId: cls.data.id, durationMin: 10, mcqCount: 3, shortCount: 1, collections: [A] };
let t = await b('POST', 'tests', testBody);
assert.equal(t.status, 400, 'only 2 MCQs in the collection');
assert.match(t.data.error, /collections/);
t = await b('POST', 'tests', { ...testBody, mcqCount: 2 });
assert.equal(t.status, 200);
const T = t.data.id;
let td = (await b('GET', `tests/${T}`)).data;
assert.deepEqual(td.pool, { mcq: 2, short: 1 });
assert.deepEqual(td.collections, [A]);
assert.deepEqual(td.collectionList.map((x) => x.name), ['Paper A (2025)']);
// with topics too: both must match
assert.equal((await b('POST', `tests/${T}`, { ...testBody, mcqCount: 1, shortCount: 0, topics: ['Bin'] })).status, 400, 'no Bin question is in the collection');
// someone else's collection id can't be used
const cc = (await c('POST', 'collections', { name: 'C own' })).data.id;
assert.equal((await b('POST', 'tests', { ...testBody, mcqCount: 1, collections: [cc] })).status, 400);
// a copy keeps the collection
const copy = await b('POST', `tests/${T}/copy`, {});
assert.equal(copy.status, 200);
assert.deepEqual((await b('GET', `tests/${copy.data.id}`)).data.collections, [A]);

// save a test's questions: nobody has a paper yet → every question it can draw from
const kept = await b('POST', 'collections', { name: 'Kept', testId: T });
assert.equal(kept.data.added, 3);
assert.equal((await c('POST', `collections/${cc}`, { testId: T })).status, 404, "can't collect another teacher's test");

// delete: refused while an open test uses it; unopened ones go back to the whole bank
assert.equal((await b('POST', `tests/${T}/open`)).status, 200);
assert.equal((await b('DELETE', `collections/${A}`)).status, 409);
assert.equal((await b('POST', `tests/${T}/end`)).status, 200);
const del = await b('DELETE', `collections/${A}`);
assert.equal(del.status, 200);
assert.equal(del.data.tests, 1, 'the unopened copy');
assert.deepEqual((await b('GET', `tests/${copy.data.id}`)).data.collections, []);
assert.equal((await b('GET', `collections/${A}`)).status, 404);
assert.equal((await b('GET', 'questions')).data.length, 8, 'its questions stay in the bank');

// photo/PDF import: checked before the AI is asked
assert.equal((await b('POST', 'ai/read', { image: 'http://example.com/x.png' })).status, 400);
assert.equal((await b('POST', 'ai/scan', { topic: '', text: 'x'.repeat(100) })).status, 400);
assert.equal((await b('POST', 'ai/scan', { topic: 'Net', text: '  ..  ' })).status, 422);
assert.equal((await b('POST', 'ai/scan', { topic: 'Net', mode: 'make', mcqCount: 0, shortCount: 0, text: 'A network joins computers together. '.repeat(3) })).status, 400);
const noAI = (await b('POST', 'ai/read', { image: 'data:image/png;base64,iVBORw0KGgo=' })).status;
assert.ok([503, 502, 200].includes(noAI), `ai/read gave ${noAI}`);
assert.equal((await client()('POST', 'ai/scan', { topic: 'x', text: 'y'.repeat(50) })).status, 401, 'teachers only');
assert.equal((await client()('GET', 'collections')).status, 401);

console.log('collections checks passed');
