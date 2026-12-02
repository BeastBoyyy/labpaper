// Parent emails, the strictness dial, the answer sheet emailed when a paper is marked, teachers' signatures, and "Student ID only" tests.
// Usage: node scripts/parents.mjs http://127.0.0.1:8788 <admin-username> <admin-password>
// The site must run with BREVO_URL=http://127.0.0.1:8899/ (plus any BREVO_API_KEY and MAIL_FROM) in .dev.vars:
// this script answers on that port in Brevo's place and keeps every email instead of sending it.
import './target.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const [base, user, pass] = process.argv.slice(2);
const mails = [];
const brevo = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const m = JSON.parse(body);
    const refuse = m.to[0].email.startsWith('bounce');
    if (!refuse) mails.push({ key: req.headers['api-key'], ...m });
    res.writeHead(refuse ? 400 : 201, { 'content-type': 'application/json' });
    res.end(refuse ? '{"message":"invalid email"}' : '{"messageId":"x"}');
  });
}).listen(8899, '127.0.0.1');

const client = () => { const jar = {}; return async (m, p, b) => {
  const r = await fetch(`${base}/api/${p}`, { method: m, headers: { ...(b ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: b ? JSON.stringify(b) : undefined });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) jar[k] = v; else delete jar[k]; }
  return { status: r.status, data: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.arrayBuffer() }; }; };
const until = async (fn, what) => { for (let i = 0; i < 50; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 200)); } assert.fail(`timed out waiting for ${what}`); };
const tag = Date.now().toString(36).slice(-5).toUpperCase();

const admin = client();
assert.equal((await admin('POST', 'teacher/login', { username: user, password: pass })).status, 200);
const me = { username: `par.${tag}`.toLowerCase(), password: 'parents-pass1', fullName: 'Parent Test', email: 'teacher@school.example', subject: 'Computer Science' };
const T = client();
assert.equal((await T('POST', 'teacher/register', me)).status, 200);
const tid = (await admin('GET', 'admin/teachers')).data.find((x) => x.username === me.username).id;
await admin('POST', `admin/teachers/${tid}/approve`);
assert.equal((await T('POST', 'teacher/login', me)).status, 200);

// ---------- parent emails on the class ----------
const cls = (await T('POST', 'classes', { name: `Par ${tag}`, prefix: `P${tag}`.slice(0, 6) })).data.id;
let r = await T('POST', `classes/${cls}/students`, { rows: [
  { roll: '1', name: 'One', email: 'one.parent@example.com' }, { roll: '2', name: 'Two' }, { roll: '3', name: 'Three', email: 'bounce@example.com' },
  { roll: '4', name: 'Four', email: 'not-an-email' }] });
assert.equal(r.data.added, 3);
assert.match(r.data.skipped.join(), /4 \(the parent email/);
r = await T('POST', `classes/${cls}/students`, { rows: [{ roll: '2', name: 'Two', email: 'two.parent@example.com' }] }); // already there: sets the email
assert.deepEqual([r.data.added, r.data.updated], [0, 1]);
let studs = (await T('GET', `classes/${cls}`)).data.students;
const S = (roll) => studs.find((s) => s.roll === roll);
assert.equal(S('1').parent_email, 'one.parent@example.com');
assert.equal(S('2').parent_email, 'two.parent@example.com');
assert.equal((await T('POST', `students/${S('2').id}`, { parentEmail: 'nope' })).status, 400);
assert.equal((await T('POST', `students/${S('2').id}`, { parentEmail: '' })).status, 200); // cleared
studs = (await T('GET', `classes/${cls}`)).data.students;
assert.equal(S('2').parent_email, null);

// ---------- signature ----------
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
assert.equal((await T('POST', 'teacher/signature', { image: 'data:text/html;base64,PGI+' })).status, 400);
assert.equal((await T('POST', 'teacher/signature', { image: png })).status, 200);
assert.equal((await T('GET', 'teacher/profile')).data.signature, png);
assert.equal((await client()('GET', `signature/${tid}?k=wrong`)).status, 404, 'the public link needs the key');

// ---------- strictness dial ----------
const mcq = (await T('POST', 'questions', { topic: 'Par', type: 'mcq', marks: 1, text: 'Pick right', options: ['right', 'wrong'], answer: 0 })).data.id;
const short = (await T('POST', 'questions', { topic: 'Par', type: 'short', marks: 2, text: 'Explain RAM', answer: 'temporary memory' })).data.id;
const form = { title: `Par ${tag}`, classId: cls, durationMin: 10, mcqCount: 1, shortCount: 1, topics: ['Par'] };
assert.equal((await T('POST', 'tests', { ...form, strictness: 9 })).status, 400);
const test = (await T('POST', 'tests', { ...form, strictness: 2 })).data.id;
assert.equal((await T('GET', `tests/${test}`)).data.strictness, 2);
assert.equal((await T('GET', `tests/${test}`)).data.emailParents, true, 'emails parents unless switched off');

// ---------- everyone writes and submits ----------
const code = (await T('POST', `tests/${test}/open`)).data.code;
const attempt = {};
for (const roll of ['1', '2', '3']) {
  const s = S(roll), c = client();
  await c('POST', 'student/login', { loginId: s.login_id, code: s.code });
  attempt[roll] = (await c('POST', 'exam/join', { code })).data.attemptId;
  c.a = attempt[roll]; attempt[`c${roll}`] = c;
}
await T('POST', `tests/${test}/admit-all`);
for (const roll of ['1', '2', '3']) {
  const c = attempt[`c${roll}`], items = (await c('GET', `exam/${c.a}/paper`)).data.items;
  const m = items.find((i) => i.type === 'mcq');
  await c('POST', `exam/${c.a}/submit`, { answers: { [mcq]: m.options.indexOf('right'), [short]: 'It is <script>alert(1)</script> memory' } });
}
await T('POST', `tests/${test}/end`);
const review = (await T('GET', `attempts/${attempt[1]}`)).data;
assert.equal(review.strictness, 2);
assert.equal(review.student.parent_email, 'one.parent@example.com');

// ---------- marking sends the answer sheet once, and only when every question has a mark ----------
r = await T('POST', `attempts/${attempt[1]}/marks`, { marks: { [mcq]: 1 } });
assert.equal(r.data.reviewed, false);
assert.equal(r.data.emailing, null, 'not fully marked: no email');
assert.equal((await T('POST', `attempts/${attempt[1]}/email`)).status, 400, 'the button needs every mark too');
r = await T('POST', `attempts/${attempt[1]}/marks`, { marks: { [short]: 1.5 } });
assert.equal(r.data.emailing, 'one.parent@example.com');
await until(() => mails.length === 1, 'the answer sheet email');
const mail = mails[0];
assert.equal(mail.to[0].email, 'one.parent@example.com');
assert.equal(mail.replyTo.email, 'teacher@school.example', 'parents can reply to the teacher');
assert.match(mail.subject, new RegExp(`Par ${tag}: One's answer sheet`));
assert.match(mail.htmlContent, /2\.5 <span[^>]*>\/ 3<\/span>/, 'score');
assert.match(mail.htmlContent, /&#60;script&#62;alert\(1\)&#60;\/script&#62;/, "the student's answer is escaped");
assert.doesNotMatch(mail.htmlContent, /<script>/);
assert.match(mail.htmlContent, /Model answer: temporary memory/);
const sig = mail.htmlContent.match(/src="(http[^"]+\/api\/signature\/[^"]+)"/)?.[1]?.replace(/&#38;/g, '&');
assert.ok(sig, 'the signature is in the email');
const img = await fetch(sig);
assert.equal(img.status, 200);
assert.equal(img.headers.get('content-type'), 'image/png');
let board = (await T('GET', `tests/${test}`)).data.board;
assert.ok(board.find((b) => b.attempt_id === attempt[1]).mailed_at, 'the board shows it was emailed');
await T('POST', `attempts/${attempt[1]}/marks`, { marks: { [short]: 2 } });
await new Promise((res) => setTimeout(res, 1500));
assert.equal(mails.length, 1, 'saving again does not send a second email');
assert.equal((await T('POST', `attempts/${attempt[1]}/email`)).status, 200, 'Email again');
assert.equal(mails.length, 2);
assert.match(mails[1].htmlContent, /3 <span[^>]*>\/ 3<\/span>/, 'the new email has the new marks');

// no parent email, a refused address
assert.equal((await T('POST', `attempts/${attempt[2]}/marks`, { marks: { [mcq]: 1, [short]: 0 } })).data.emailing, null);
assert.match((await T('POST', `attempts/${attempt[2]}/email`)).data.error, /no parent email/);
r = await T('POST', `attempts/${attempt[3]}/marks`, { marks: { [mcq]: 1, [short]: 1 } });
assert.equal(r.data.emailing, 'bounce@example.com');
for (let i = 0; i < 30 && !board.find((b) => b.attempt_id === attempt[3])?.mail_error; i++) {
  await new Promise((res) => setTimeout(res, 200));
  board = (await T('GET', `tests/${test}`)).data.board;
}
const b3 = board.find((b) => b.attempt_id === attempt[3]);
assert.match(b3.mail_error, /email service said no/, 'a refused email is recorded');
assert.equal(b3.mailed_at, null);

// ---------- the dial can change after the test ended; emails can be switched off ----------
assert.equal((await T('POST', `tests/${test}`, { title: `Par ${tag}`, strictness: 1, emailParents: '' })).status, 200);
const after = (await T('GET', `tests/${test}`)).data;
assert.deepEqual([after.strictness, after.emailParents], [1, false]);
await T('POST', `students/${S('2').id}`, { parentEmail: 'two.parent@example.com' });
assert.equal((await T('POST', `attempts/${attempt[2]}/marks`, { marks: { [short]: 1 } })).data.emailing, null, 'emails off for this test');

// ---------- printed sheets carry the signature ----------
assert.equal((await T('GET', `tests/${test}/sheets`)).data.signature, png);
assert.equal((await T('POST', 'teacher/signature', { image: null })).status, 200);
assert.equal((await T('GET', `tests/${test}/sheets`)).data.signature, null);
assert.equal((await client()('GET', sig.replace(base + '/api/', ''))).status, 404, 'a removed signature is gone from the link too');

// ---------- "Student ID only" tests: the link plus a Student ID, no secret code ----------
await T('POST', `classes/${cls}/students`, { rows: [{ roll: '5', name: 'Five' }, { roll: '6', name: 'Six' }] });
studs = (await T('GET', `classes/${cls}`)).data.students;
const easy = (await T('POST', 'tests', { ...form, title: `Easy ${tag}`, idOnly: '1' })).data.id;
const plain = (await T('POST', 'tests', { ...form, title: `Plain ${tag}` })).data.id;
assert.equal((await T('GET', `tests/${easy}`)).data.idOnly, true);
assert.equal((await T('GET', `tests/${plain}`)).data.idOnly, false, 'secret code unless switched on');
const easyCode = (await T('POST', `tests/${easy}/open`)).data.code;
const plainCode = (await T('POST', `tests/${plain}/open`)).data.code;
const anon = client();
assert.equal((await anon('GET', `exam/entry/${easyCode}`)).data.idOnly, true);
assert.equal((await anon('GET', `exam/entry/${plainCode}`)).data.idOnly, false);
assert.equal((await anon('POST', 'student/login', { loginId: S('5').login_id })).status, 401, 'no link: the secret code is still needed');
assert.equal((await anon('POST', 'student/login', { loginId: S('5').login_id, test: plainCode })).status, 401, 'a normal test still needs the secret code');
assert.equal((await anon('POST', 'student/login', { loginId: 'NOBODY-1', test: easyCode })).status, 401);
const five = client();
assert.equal((await five('POST', 'student/login', { loginId: S('5').login_id, test: easyCode })).status, 200, 'Student ID alone, from the link');
assert.ok((await five('POST', 'exam/join', { code: easyCode })).data.status, 'joins the test');
assert.equal((await five('POST', 'exam/join', { code: plainCode })).status, 403, 'that login only works for its own test');
assert.equal((await T('POST', `tests/${easy}`, { title: `Easy ${tag}`, idOnly: '' })).status, 200);
assert.equal((await client()('POST', 'student/login', { loginId: S('6').login_id, test: easyCode })).status, 401, 'switched off: secret code again');
const six = client();
assert.equal((await six('POST', 'student/login', { loginId: S('6').login_id, code: S('6').code })).status, 200);
assert.equal((await six('POST', 'exam/join', { code: plainCode })).status, 200, 'a normal login joins any test of the class');
await T('POST', `tests/${easy}/end`);
await T('POST', `tests/${plain}/end`);

// ---------- a teacher with a signature can be deleted ----------
await T('POST', 'teacher/signature', { image: png });
assert.equal((await admin('DELETE', `admin/teachers/${tid}`, { keep: 'none' })).status, 200);

brevo.close();
console.log('parent email checks passed');
