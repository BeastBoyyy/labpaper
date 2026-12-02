// Question templates: "Convert {{n}} to binary" with variables "n = 5..60" gives every student different numbers.
// Used by the server (papers, marking) and the teacher page (preview). No eval: a tiny calculator below.
// Inside {{ }}: numbers, variables, + - * / // % ** ( ) and the functions in FN.

const FN = {
  bin: (x) => Math.trunc(x).toString(2),
  oct: (x) => Math.trunc(x).toString(8),
  hex: (x) => Math.trunc(x).toString(16).toUpperCase(),
  abs: Math.abs, min: Math.min, max: Math.max,
  round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
};
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

export function calc(src, vars) {
  const bad = () => new Error(`Can't calculate {{${src}}}.`);
  const toks = src.match(/\d+(\.\d+)?|[A-Za-z_]\w*|\*\*|\/\/|[-+*/%(),]/g) || [];
  if (toks.join('') !== src.replace(/\s+/g, '')) throw bad();
  let i = 0;
  const peek = () => toks[i], next = () => toks[i++];
  const expr = () => { let v = term(); while (peek() === '+' || peek() === '-') v = next() === '+' ? v + term() : v - term(); return v; };
  const term = () => {
    let v = unary();
    while (['*', '/', '//', '%'].includes(peek())) {
      const op = next(), r = unary();
      v = op === '*' ? v * r : op === '/' ? v / r : op === '//' ? Math.floor(v / r) : ((v % r) + r) % r; // % works like Python
    }
    return v;
  };
  const unary = () => (peek() === '-' ? (next(), -unary()) : power());
  const power = () => { const b = atom(); return peek() === '**' ? (next(), b ** unary()) : b; };
  const atom = () => {
    const t = next() ?? '';
    if (t === '(') { const v = expr(); if (next() !== ')') throw bad(); return v; }
    if (/^\d/.test(t)) return Number(t);
    if (!/^[A-Za-z_]/.test(t)) throw bad();
    if (peek() === '(') {
      if (!has(FN, t)) throw new Error(`Unknown function ${t}() in {{${src}}}.`);
      next();
      const args = [expr()];
      while (peek() === ',') { next(); args.push(expr()); }
      if (next() !== ')') throw bad();
      return FN[t](...args);
    }
    if (!has(vars, t)) throw new Error(`Unknown variable "${t}" in {{${src}}}.`);
    return vars[t];
  };
  const v = expr();
  if (i < toks.length) throw bad();
  if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`{{${src}}} divides by zero.`);
  return typeof v === 'number' && !Number.isInteger(v) ? String(Math.round(v * 100) / 100) : String(v);
}

export const fill = (s, vars) => (s == null ? s : String(s).replace(/\{\{(.*?)\}\}/g, (_, e) => calc(e.trim(), vars)));

// "n = 5..60; b = 2, 8, 16; lang = Python, Java" (also one per line)
export function parseVars(spec) {
  const out = {};
  for (const part of String(spec ?? '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
    if (!m || has(FN, m[1])) throw new Error(`Write variables like "n = 5..60" or "b = 2, 8, 16" (problem: "${part}").`);
    const r = m[2].match(/^(-?\d+)\s*\.\.\s*(-?\d+)$/);
    if (r) {
      const lo = Number(r[1]), hi = Number(r[2]);
      if (!(lo < hi)) throw new Error(`In "${part}" the first number must be smaller.`);
      out[m[1]] = { lo, hi };
    } else {
      const list = m[2].split(',').map((s) => s.trim()).filter(Boolean).map((s) => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s));
      if (list.length < 2) throw new Error(`Give "${m[1]}" a range like 5..60 or at least two values like 2, 8, 16.`);
      out[m[1]] = list;
    }
  }
  if (!Object.keys(out).length) throw new Error('Write at least one variable, e.g. n = 5..60');
  return out;
}

// One student's version of a template question (options keep their order; the paper shuffles them).
export function variant(q, vars) {
  if (!q.vars || !vars) return q;
  return { ...q, text: fill(q.text, vars), options: q.options && q.options.map((o) => fill(o, vars)), answer: q.type === 'mcq' ? q.answer : fill(q.answer, vars) };
}

// Pick random values that give a working question (no calculation errors, no two MCQ options the same).
export function rollValues(q) {
  const spec = parseVars(q.vars);
  let last = new Error('This template keeps giving two options the same. Make the options more different.');
  for (let i = 0; i < 40; i++) {
    const vars = Object.fromEntries(Object.entries(spec).map(([k, d]) => [k, Array.isArray(d)
      ? d[Math.floor(Math.random() * d.length)] : d.lo + Math.floor(Math.random() * (d.hi - d.lo + 1))]));
    try {
      const v = variant(q, vars);
      if (!v.options || new Set(v.options).size === v.options.length) return vars;
    } catch (e) { last = e; }
  }
  throw last;
}
