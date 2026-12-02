// Create or reset an admin account. Also the recovery tool if you forget your password.
// Usage: npm run admin                  (live site)
//        npm run admin -- --owner       (make this account the owner: above every other admin; only one owner)
//        npm run admin -- --local       (local test database)
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../lib/password.js';

const owner = process.argv.includes('--owner');
const args = process.argv.slice(2).filter((a) => a !== '--owner'); // e.g. --local, --persist-to <dir>
const where = args.includes('--local') ? [] : ['--remote'];
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
let muted = false;
rl._writeToOutput = (s) => rl.output.write(muted && s !== '\r\n' && s !== '\n' ? '*'.repeat(s.length) : s);
const ask = async (q, hidden = false) => {
  rl.output.write(q);
  muted = hidden;
  const { value = '' } = await lines.next();
  muted = false;
  if (hidden) rl.output.write('\n');
  return value;
};

const username = (await ask('Admin username: ')).trim().toLowerCase();
if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
  console.error('Username: 3-32 characters, letters/numbers/_ . - only.'); process.exit(1);
}
const pw = await ask('Password (min 8 characters): ', true);
if (pw.length < 8) { console.error('Password too short.'); process.exit(1); }
if (pw !== await ask('Type password again: ', true)) { console.error('Passwords do not match.'); process.exit(1); }
rl.close();

// Safe to inline: username is validated above, hash is only [A-Za-z0-9+/=$].
const hash = await hashPassword(pw);
const sql = `INSERT INTO teachers (username, pass_hash, role) VALUES ('${username}', '${hash}', 'admin')
  ON CONFLICT(username) DO UPDATE SET pass_hash = excluded.pass_hash, role = 'admin',
  failed_logins = 0, locked_until = NULL, must_change_password = 0, status = 'active';`
  + (owner ? ` UPDATE teachers SET owner = (username = '${username}');` : '');
execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'ctest-db', ...where, ...args, '--command', sql], { stdio: 'inherit' });
console.log(`\n${owner ? 'Owner' : 'Admin'} account "${username}" is ready.`);
