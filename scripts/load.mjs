// Load test: a whole class takes a test at the same time, squeezed into ~1 minute.
// Usage: node scripts/load.mjs <url> <admin-username> <admin-password> [students=40]
// Everyone logs in, joins, opens the paper, saves 6 times, some leave the tab, all submit — while the teacher's board refreshes.
// Then it checks every mark, how different the papers are, and how fast the server answered. Deletes everything after.

const [base, adminUser, adminPass, nArg] = process.argv.slice(2);
if (!adminPass) { console.error('Usage: node scripts/load.mjs <url> <admin-user> <admin-pass> [students]'); process.exit(1); }
const N = Number(nArg) || 40;
const timings = {}, errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

import './target.mjs';

function client() {
  const jar = {};
  return async (method, path, body) => {
    const key = `${method} ${path.replace(/\d+/g, ':id')}`;
    const t = performance.now();
    let res;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetch(`${base}/api/${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: body ? JSON.stringify(body) : undefined });
        break;
      } catch (e) { if (attempt === 2) { errors.push(`${key}: network ${e.message}`); return { status: 0, data: {} }; } await sleep(300); }
    }
    (timings[key] ??= []).push(performance.now() - t);
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) jar[k] = v; else delete jar[k]; }
    const data = await res.json().catch(() => ({}));
    if (res.status >= 500 || res.status === 429) errors.push(`${key}: ${res.status} ${data.error ?? ''}`);
    return { status: res.status, data };
  };
}

const t0 = Date.now();
const tag = Date.now().toString(36).slice(-4).toUpperCase();
const admin = client();
if ((await admin('POST', 'teacher/login', { username: adminUser, password: adminPass })).status !== 200) { console.error('admin login failed'); process.exit(1); }
const made = (await admin('POST', 'admin/teachers', { username: `load${tag}`.toLowerCase() })).data;
const teacher = client();
await teacher('POST', 'teacher/login', { username: made.username, password: made.tempPassword });
await teacher('POST', 'teacher/password', { currentPassword: made.tempPassword, newPassword: 'LoadTest12345' });
const cls = (await teacher('POST', 'classes', { name: `Load ${tag}`, prefix: `L${tag}` })).data;
await teacher('POST', `classes/${cls.id}/students`, { rows: Array.from({ length: N }, (_, i) => ({ roll: String(i + 1), name: `Student ${i + 1}` })) });
const students = (await teacher('GET', `classes/${cls.id}`)).data.students;
const topic = `Load ${tag}`;
const bank = [];
for (let i = 0; i < 30; i++) bank.push({ topic, question: `MCQ ${i}: pick yes`, options: [`no ${i}`, `yes ${i}`, `nope ${i}`, `nah ${i}`], answer: 'B', marks: 1 });
for (let i = 0; i < 8; i++) bank.push({ topic, question: `Written ${i}`, answer: `ans${i}`, marks: 2 });
bank.push({ topic, question: 'Convert {{n}} to binary', answer: '{{bin(n)}}', marks: 2, vars: 'n = 5..99' });
const drafts = (await teacher('POST', 'questions/import', { questions: bank })).data.drafts;
await teacher('POST', 'questions/import', { questions: drafts, save: true });
const test = (await teacher('POST', 'tests', { title: `Load ${tag}`, classId: cls.id, durationMin: 30, mcqCount: 10, shortCount: 3, maxStrikes: 3, topics: [topic] })).data;
const code = (await teacher('POST', `tests/${test.id}/open`)).data.code;
console.log(`setup: ${N} students, 39 questions, test code ${code} (${Math.round((Date.now() - t0) / 1000)} s)`);

// Teacher's board refreshes every 3 s for the whole run, like the real page.
let boardOn = true, boardPolls = 0;
const boardLoop = (async () => { while (boardOn) { await teacher('GET', `tests/${test.id}`); boardPolls++; await sleep(3000); } })();

// Everyone logs in and joins at once
const kids = students.map((s) => ({ s, c: client() }));
await Promise.all(kids.map(async (k, i) => {
  const r = await k.c('POST', 'student/login', { loginId: k.s.login_id, code: k.s.code, pc: `PC-${i + 1}` });
  if (r.status !== 200) errors.push(`login ${k.s.login_id}: ${r.status}`);
  k.attempt = (await k.c('POST', 'exam/join', { code })).data.attemptId;
}));
console.log(`all logged in and joined (${Math.round((Date.now() - t0) / 1000)} s)`);
await Promise.all(kids.map((k) => k.c('GET', `exam/${k.attempt}`))); // waiting-room poll
await teacher('POST', `tests/${test.id}/admit-all`);

// Everyone opens the paper at once, then works: 6 saves each, a few leave the tab, then submit.
await Promise.all(kids.map(async (k, i) => {
  const p = (await k.c('GET', `exam/${k.attempt}/paper`)).data;
  if (!p.items) { errors.push(`paper ${k.s.login_id}: ${JSON.stringify(p).slice(0, 100)}`); return; }
  k.items = p.items;
  const answers = {};
  k.expected = 0;
  const wrongOnPurpose = i % 5 === 0; // every 5th student gets the first MCQ wrong
  p.items.forEach((q, n) => {
    if (q.type === 'mcq') {
      const right = q.options.findIndex((o) => o.startsWith('yes'));
      answers[q.id] = wrongOnPurpose && n === 0 ? (right + 1) % 4 : right;
      if (!(wrongOnPurpose && n === 0)) k.expected += 1;
    } else {
      const m = q.text.match(/^Written (\d+)/), b = q.text.match(/^Convert (\d+)/);
      answers[q.id] = m ? `ans${m[1]}` : b ? Number(b[1]).toString(2) : '';
      k.expected += 2;
    }
  });
  const ids = Object.keys(answers);
  for (let round = 1; round <= 6; round++) {
    await sleep(500 + Math.random() * 1500);
    const part = Object.fromEntries(ids.slice(0, Math.ceil((ids.length * round) / 6)).map((id) => [id, answers[id]]));
    await k.c('POST', `exam/${k.attempt}/save`, { answers: part });
    if (round === 3 && i % 4 === 0) await k.c('POST', `exam/${k.attempt}/strike`, { what: 'switched tab or minimised the window' });
  }
  const sub = (await k.c('POST', `exam/${k.attempt}/submit`, { answers })).data;
  if (sub.status !== 'submitted') errors.push(`submit ${k.s.login_id}: ${sub.status}`);
}));
boardOn = false;
await boardLoop;
console.log(`all submitted (${Math.round((Date.now() - t0) / 1000)} s); board refreshed ${boardPolls} times`);

// Burst: every student saves at the very same moment (worst case for the database)
await Promise.all(kids.map((k) => k.c('POST', `exam/${k.attempt}/save`, { answers: {} })));

// ---------- checks ----------
const board = (await teacher('GET', `tests/${test.id}`)).data.board;
let markOk = 0;
for (const k of kids) {
  const r = board.find((b) => b.attempt_id === k.attempt);
  if (r?.status === 'submitted' && r.score === k.expected && r.max_score === 16) markOk++;
  else errors.push(`marks ${k.s.login_id}: got ${r?.score}/${r?.max_score} (${r?.status}), expected ${k.expected}/16`);
}
const strikes = board.filter((b) => b.strikes === 1).length;
const sets = kids.filter((k) => k.items).map((k) => new Set(k.items.map((q) => q.id)));
let pairs = 0, shared = 0, identical = 0;
for (let a = 0; a < sets.length; a++) for (let b = a + 1; b < sets.length; b++) {
  pairs++;
  const same = [...sets[a]].filter((x) => sets[b].has(x)).length;
  shared += same;
  if (same === sets[a].size) identical++;
}
const firstOptIsYes = kids.flatMap((k) => k.items?.filter((q) => q.type === 'mcq').map((q) => q.options[0].startsWith('yes')) ?? []);
const binNums = new Set(kids.flatMap((k) => k.items?.filter((q) => q.text.startsWith('Convert')).map((q) => q.text) ?? []));

console.log('\n— results');
console.log(`marks correct for ${markOk}/${N} students`);
console.log(`strikes recorded: ${strikes} (expected ${kids.filter((_, i) => i % 4 === 0).length})`);
console.log(`papers: ${identical} identical pairs out of ${pairs}; on average two students share ${(shared / pairs).toFixed(1)} of 13 questions`);
const use = {};
for (const s of sets) for (const id of s) use[id] = (use[id] || 0) + 1;
const counts = Object.values(use);
console.log(`questions used: ${counts.length} of 39; each on ${Math.min(...counts)}–${Math.max(...counts)} papers (even spread ≈ ${(N * 13 / 39).toFixed(0)})`);
console.log(`MCQ shuffle: correct option shown first ${(100 * firstOptIsYes.filter(Boolean).length / firstOptIsYes.length).toFixed(0)}% of the time (≈25% expected)`);
console.log(`template: ${binNums.size} different "Convert n to binary" versions handed out`);
console.log('\n— server response times (ms)');
const pct = (arr, p) => arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(arr.length * p))];
for (const [k, arr] of Object.entries(timings).sort()) {
  console.log(`${k.padEnd(34)} n=${String(arr.length).padStart(4)}  median ${pct(arr, 0.5).toFixed(0).padStart(5)}  95% ${pct(arr, 0.95).toFixed(0).padStart(5)}  max ${Math.max(...arr).toFixed(0).padStart(5)}`);
}
const total = Object.values(timings).reduce((s, a) => s + a.length, 0);
console.log(`total requests: ${total}`);

// cleanup
await teacher('DELETE', `classes/${cls.id}`);
const id = (await admin('GET', 'admin/teachers')).data.find((t) => t.username === made.username).id;
await admin('DELETE', `admin/teachers/${id}`);
console.log(errors.length ? `\nERRORS (${errors.length}):\n - ${errors.slice(0, 30).join('\n - ')}` : '\nno errors');
const pass = !errors.length && markOk === N && identical === 0 && strikes === kids.filter((_, i) => i % 4 === 0).length;
console.log(pass ? 'load test OK' : 'load test FAILED');
process.exit(pass ? 0 : 1);
