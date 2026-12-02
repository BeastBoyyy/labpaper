// Teacher sign-up rules. Usage: node scripts/signup.mjs <base-url> <admin-username> <admin-password>
import './target.mjs';
import assert from 'node:assert/strict';
const [base, user, pass] = process.argv.slice(2);
const client = () => { const jar = {}; return async (m, p, b) => {
  const r = await fetch(`${base}/api/${p}`, { method: m, headers: { ...(b ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: b ? JSON.stringify(b) : undefined });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v) jar[k] = v; else delete jar[k]; }
  return { status: r.status, data: await r.json() }; }; };
const tag = Date.now().toString(36).slice(-5);
const anon = client();
const me = { username: `New.${tag}`, password: 'signup-pass1', fullName: 'Neha Verma', email: 'neha@school.example', subject: 'Maths', bio: 'Class 7 and 8' };

// validation
assert.equal((await anon('POST', 'teacher/register', { ...me, fullName: '' })).status, 400);
assert.equal((await anon('POST', 'teacher/register', { ...me, email: '' })).status, 400);
assert.equal((await anon('POST', 'teacher/register', { ...me, email: 'nope' })).status, 400);
assert.equal((await anon('POST', 'teacher/register', { ...me, password: 'short' })).status, 400);
assert.equal((await anon('POST', 'teacher/register', { ...me, username: 'a b' })).status, 400);
assert.equal((await anon('POST', 'teacher/register', { ...me, role: 'admin' })).status, 200, 'sign-up works');
assert.equal((await anon('POST', 'teacher/register', me)).status, 409, 'username taken');

// pending: can't log in, wrong password still says wrong password
assert.equal((await anon('POST', 'teacher/login', { username: me.username, password: 'wrong-pass' })).status, 401);
const pend = await anon('POST', 'teacher/login', { username: me.username, password: me.password });
assert.equal(pend.status, 403);
assert.match(pend.data.error, /approve/);
assert.equal((await anon('GET', 'teacher/me')).status, 401);

// admin sees it, a plain teacher can't approve
const admin = client();
assert.equal((await admin('POST', 'teacher/login', { username: user, password: pass })).status, 200);
const row = (await admin('GET', 'admin/teachers')).data.find((t) => t.username === me.username.toLowerCase());
assert.equal(row.status, 'pending');
assert.equal(row.role, 'teacher', 'sign-up can never pick its own role');
assert.equal(row.full_name, 'Neha Verma');
assert.equal((await anon('POST', `admin/teachers/${row.id}/approve`)).status, 401);
// can't be handed classes while pending
const cls = (await admin('GET', 'classes')).data[0];
if (cls) assert.equal((await admin('POST', `classes/${cls.id}`, { name: cls.name, teacherId: row.id })).status, 400);

// approve → logs in, no forced password change
assert.equal((await admin('POST', `admin/teachers/${row.id}/approve`)).status, 200);
assert.equal((await admin('POST', `admin/teachers/${row.id}/approve`)).status, 404, 'approving twice');
const t = client();
const ok = await t('POST', 'teacher/login', { username: me.username, password: me.password });
assert.equal(ok.status, 200);
assert.equal(ok.data.mustChangePassword, false);
assert.equal(ok.data.role, 'teacher');
assert.equal((await t('GET', 'teacher/profile')).data.subject, 'Maths');

// refuse = delete
assert.equal((await anon('POST', 'teacher/register', { ...me, username: `ref${tag}` })).status, 200);
const ref = (await admin('GET', 'admin/teachers')).data.find((x) => x.username === `ref${tag}`);
assert.equal((await admin('DELETE', `admin/teachers/${ref.id}`)).status, 200);
assert.equal((await anon('POST', 'teacher/login', { username: `ref${tag}`, password: me.password })).status, 401);

// cleanup
assert.equal((await admin('DELETE', `admin/teachers/${row.id}`)).status, 200);
console.log('sign-up rules OK');
