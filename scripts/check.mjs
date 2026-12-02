import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../lib/password.js';

const h = await hashPassword('correct horse');
assert.match(h, /^pbkdf2\$100000\$/);
assert.equal(await verifyPassword('correct horse', h), true);
assert.equal(await verifyPassword('wrong horse', h), false);
assert.notEqual(h, await hashPassword('correct horse'), 'salt must differ');
assert.equal(await verifyPassword('x', 'garbage'), false);
console.log('password checks OK');

// question templates
import { calc, fill, parseVars, rollValues, variant } from '../public/template.js';
assert.equal(calc('bin(n)', { n: 10 }), '1010');
assert.equal(calc('hex(a*b)', { a: 15, b: 17 }), 'FF');
assert.equal(calc('2 + 3 * 4 ** 2 // 5 - -1', {}), '12');
assert.equal(calc('-7 % 3', {}), '2', 'Python-style modulo');
assert.equal(calc('10 / 4', {}), '2.5');
assert.throws(() => calc('n / 0', { n: 1 }), /zero/);
assert.throws(() => calc('constructor', {}), /Unknown variable/);
assert.throws(() => calc('alert(1)', {}), /Unknown function/);
assert.throws(() => calc('n; x', { n: 1 }));
assert.equal(fill('if (x) { y } {{a}}', { a: 3 }), 'if (x) { y } 3', 'single braces in code stay');
assert.deepEqual(parseVars('n = 5..60; b = 2, 8, 16\nlang = Python, Java'), { n: { lo: 5, hi: 60 }, b: [2, 8, 16], lang: ['Python', 'Java'] });
assert.throws(() => parseVars('n = 5'), /range/);
const t = { type: 'mcq', vars: 'a = 1..9; b = 1..9', text: 'What is {{a}} + {{b}}?', options: ['{{a+b}}', '{{a+b+1}}', '{{a*b}}'], answer: '0' };
for (let i = 0; i < 50; i++) {
  const v = variant(t, rollValues(t));
  assert.equal(new Set(v.options).size, 3, 'options never repeat');
  assert.equal(Number(v.options[0]), eval(v.text.match(/(\d+ \+ \d+)/)[1]));
}
assert.throws(() => rollValues({ type: 'mcq', vars: 'a = 1..2', text: '{{a}}', options: ['{{a}}', '{{a}}'] }), /two options the same/);
console.log('template checks OK');
