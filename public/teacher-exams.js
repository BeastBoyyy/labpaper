// Teacher pages for the question bank, tests, the live board and marking.
// Uses app, call, flash, takeFlash, timer from teacher.html.

const TYPE_NAME = { mcq: 'MCQ', short: 'Written' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('s') ? 'es' : 's'}`; // class → classes

// ---------- question bank ----------

let editing = null;  // question being edited
let lastForm = { topic: '', type: 'mcq', difficulty: 'medium', marks: 1 };
let topicFilter = '';
let bankTab = 'one'; // one | scan | excel | ai
let drafts = null;   // questions waiting for the teacher to check: { from, list, text?, collection? }
let aiForm = { type: 'mcq', difficulty: 'medium', count: 5, marks: 1, notes: '' };
let scanForm = { mode: 'copy', mcqCount: 5, shortCount: 2, difficulty: 'medium', mcqMarks: 1, shortMarks: 2, notes: '' };
let cols = [];        // the teacher's collections, loaded by the pages that show them
let testPreset = null; // "Use in a new test" on a collection: { collections, mcqCount, shortCount, title }

// ---------- collections: picker used by the bank, the import check and the test page ----------

// A <select> of collections with a name box for a new one. none = label of a "don't" choice; pick = preselected value.
const colPicker = (name, { none = '', pick = '', suggest = '' } = {}) => `<span class="row col-picker">
  <select name="${name}">${none ? `<option value="">${none}</option>` : ''}<option value="new" ${pick === 'new' ? 'selected' : ''}>New collection…</option>
    ${cols.map((c) => `<option value="${c.id}" ${String(pick) === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
  <input name="${name}Name" placeholder="Name, e.g. Term 1 paper 2025" value="${esc(suggest)}" maxlength="80"></span>`;

function wirePicker(root, name) {
  const sel = root.querySelector(`[name=${name}]`), box = root.querySelector(`[name=${name}Name]`);
  const sync = () => { box.hidden = sel.value !== 'new'; };
  sel.addEventListener('change', sync);
  sync();
}

// Puts questions ({ questionIds } or { testId }) into the picked collection. Returns { id, name, added }, or null for "don't".
async function putInCollection(root, name, what) {
  const v = root.querySelector(`[name=${name}]`).value;
  if (!v) return null;
  if (v === 'new') {
    const n = root.querySelector(`[name=${name}Name]`).value.trim();
    if (!n) throw new Error('Type a name for the new collection.');
    const r = await call('POST', 'collections', { name: n, ...what });
    return { id: r.id, name: n, added: r.added };
  }
  const r = await call('POST', `collections/${v}`, what);
  return { id: Number(v), name: cols.find((c) => c.id === Number(v))?.name || 'the collection', added: r.added };
}
const inCollectionMsg = (c) => (c ? ` ${plural(c.added, 'question')} put in collection “${esc(c.name)}”.` : '');

// ---------- photos / PDF → page images or text (read in the browser; only the images go to the AI) ----------

const MAX_PAGES = 10;
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let pdfjsLib = null;

function canvasFor(w, h, grow = false, max = 1600) { // long side 1600 px: sharp enough to read, small enough to send
  const k = grow ? max / Math.max(w, h) : Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  return { c, g };
}
const jpeg = (c) => c.toDataURL('image/jpeg', 0.82);

async function photoPage(file) {
  const img = await createImageBitmap(file).catch(() => null); // follows the photo's rotation (EXIF)
  if (!img) throw new Error(`${file.name} could not be opened. Use a JPEG or PNG photo (on an iPhone: Settings → Camera → Formats → Most Compatible).`);
  const { c, g } = canvasFor(img.width, img.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return { image: jpeg(c) };
}

async function pdfPages(file, room) {
  if (!pdfjsLib) {
    await new Promise((ok, no) => { const s = document.createElement('script'); s.src = PDFJS + 'pdf.min.js'; s.onload = ok; s.onerror = () => no(new Error('Could not load the PDF reader. Check the internet and try again.')); document.head.append(s); });
    pdfjsLib = window.pdfjsLib;
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
  }
  const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise.catch(() => { throw new Error(`${file.name} could not be opened as a PDF.`); });
  const pages = [];
  for (let i = 1; i <= Math.min(doc.numPages, room); i++) {
    const page = await doc.getPage(i);
    const text = (await page.getTextContent()).items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('');
    if (text.replace(/\s/g, '').length > 100) { pages.push({ text }); continue; } // typed PDF: its own text, no AI needed to read it
    const v = page.getViewport({ scale: 1 });
    const { c, g } = canvasFor(v.width, v.height, true);
    await page.render({ canvasContext: g, viewport: page.getViewport({ scale: c.width / v.width }) }).promise; // scanned page: send a picture
    pages.push({ image: jpeg(c) });
  }
  return { pages, more: doc.numPages > room };
}

const store = { // remembered syllabus per topic, on this computer only
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};

// Excel copy (tabs) or a .csv file (commas), with "quoted" cells that may hold commas, quotes and line breaks.
function parseTable(text) {
  text = text.replace(/^﻿/, '');
  const sep = text.includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows.map((r) => r.map((s) => s.trim())).filter((r) => r.some(Boolean));
}

const EXCEL_COLS = ['Topic', 'Question', 'Answer', 'Marks', 'Difficulty', 'Option A', 'Option B', 'Option C', 'Option D', 'Option E', 'Option F', 'Variables'];

// With a heading row, columns are matched by name (any order); without one, EXCEL_COLS order is assumed.
function excelRows(text) {
  const rows = parseTable(text);
  const head = rows[0] && rows[0].some((c) => /^\s*question/i.test(c)) ? rows.shift().map((c) => c.trim().toLowerCase()) : null;
  const at = (re) => head ? head.findIndex((c) => re.test(c)) : -1;
  const col = head
    ? { topic: at(/topic|chapter|subject/), question: Math.max(at(/^question( text)?$/), at(/^question/)), answer: at(/answer|correct|key/), marks: at(/mark|point/),
        difficulty: at(/difficult|level/), vars: at(/variable/),
        options: head.map((c, i) => /^(option|choice)?\s*[a-f1-6]$/.test(c) ? i : -1).filter((i) => i >= 0) }
    : { topic: 0, question: 1, answer: 2, marks: 3, difficulty: 4, options: [5, 6, 7, 8, 9, 10], vars: 11 };
  const get = (r, i) => (i >= 0 ? r[i] : undefined);
  return rows.map((r) => ({
    topic: get(r, col.topic), question: get(r, col.question), answer: get(r, col.answer), marks: get(r, col.marks),
    difficulty: get(r, col.difficulty), options: col.options.map((i) => r[i]), vars: get(r, col.vars),
  }));
}

function excelTemplate() {
  const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = [EXCEL_COLS,
    ['Binary numbers', 'How many bits are in one byte?', 'B', 1, 'easy', '4', '8', '16', '32', '', '', ''],
    ['Binary numbers', 'What is the full form of ALU?', 'Arithmetic Logic Unit', 2, 'easy', '', '', '', '', '', '', ''],
    ['Binary numbers', 'Convert {{n}} to binary.', '{{bin(n)}}', 2, 'medium', '', '', '', '', '', '', 'n = 5..60']];
  download('question-bank-template.csv', '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv');
}

function drawDrafts() {
  const box = document.getElementById('drafts');
  if (!drafts) { box.innerHTML = ''; return; }
  const list = drafts.list;
  const good = list.filter((d) => !d.error && !d.warnings.length).length;
  box.innerHTML = `<section class="card">
    <div class="row between"><h2>Check these questions <span class="muted small">${esc(drafts.from)}</span></h2>
      <button type="button" class="small secondary" id="dropDrafts">Discard all</button></div>
    <p class="small muted">${list.length} found · ${good} look fine · <b>Check</b> = please look at it (left unticked) · <b>Cannot save</b> = fix it first.
      Tick the ones you want, then add them. You can still edit any question afterwards.</p>
    <div class="table-wrap"><table>
      <tr><th><input type="checkbox" id="allDrafts" style="width:auto"></th><th>Question</th><th>Answer</th><th>Check</th></tr>
      ${list.map((d, i) => `<tr class="${d.error ? 'warn' : ''}">
        <td><input type="checkbox" data-i="${i}" style="width:auto" ${d.error ? 'disabled' : d.warnings.length ? '' : 'checked'}></td>
        <td><span class="small muted">${esc(d.topic)} · ${TYPE_NAME[d.type]} · ${esc(d.difficulty || 'medium')} · ${plural(Number(d.marks) || 0, 'mark')}${d.vars ? ' · template' : ''}</span><br>
          <span style="white-space:pre-wrap">${esc(d.text)}</span>${d.syllabus_line ? `<br><span class="small muted">Syllabus: “${esc(d.syllabus_line)}”</span>` : ''}</td>
        <td>${d.type === 'mcq' ? d.options.map((o, k) => `<div class="small">${k === d.answer ? '<b>' : ''}${String.fromCharCode(65 + k)}. ${esc(o)}${k === d.answer ? ' (correct)</b>' : ''}</div>`).join('')
          : `<span class="small">${esc(d.answer) || '<span class="muted">no model answer</span>'}</span>`}</td>
        <td class="small">${d.error ? `<span class="error">Cannot save: ${esc(d.error)}</span>` : ''}${d.warnings.map((w) => `<div>${tag('Check', 'warn')} ${esc(w)}</div>`).join('')}${!d.error && !d.warnings.length ? tag('Fine', 'go') : ''}</td>
      </tr>`).join('')}
    </table></div>
    ${drafts.text ? `<details style="margin-top:12px"><summary class="small"><b>Text the AI read from the pages</b> (look here if a question came out wrong)</summary>
      <pre class="small read-text">${esc(drafts.text)}</pre></details>` : ''}
    <p class="field-head">Also put them in a collection <span class="muted small">(optional)</span></p>
    ${colPicker('dcol', { none: "Don't put them in a collection", pick: drafts.collection ? 'new' : '', suggest: drafts.collection || '' })}
    <p class="error" id="draftErr"></p>
    <button type="button" id="saveDrafts">Add ticked questions to the bank</button>
  </section>`;
  wirePicker(box, 'dcol');
  const boxes = () => [...box.querySelectorAll('[data-i]:not(:disabled)')];
  document.getElementById('allDrafts').onchange = (e) => boxes().forEach((b) => (b.checked = e.target.checked));
  document.getElementById('dropDrafts').onclick = () => { drafts = null; drawDrafts(); };
  document.getElementById('saveDrafts').onclick = async (e) => {
    const picked = boxes().filter((b) => b.checked).map((b) => list[Number(b.dataset.i)]);
    if (!picked.length) { document.getElementById('draftErr').textContent = 'Tick at least one question.'; return; }
    e.target.disabled = true;
    try {
      const r = await call('POST', 'questions/import', { questions: picked, save: true });
      flash = `Added ${plural(r.added, 'question')} to your bank.`;
      try { flash += inCollectionMsg(await putInCollection(box, 'dcol', { questionIds: r.ids })); }
      catch (x) { flash += ` They could not be put in the collection: ${esc(x.message)}`; } // already saved: don't offer to save them twice
      drafts = null;
      render();
    } catch (x) { document.getElementById('draftErr').textContent = x.message; e.target.disabled = false; }
  };
}

async function showQuestions() {
  let qs;
  [qs, cols] = await Promise.all([call('GET', 'questions'), call('GET', 'collections')]);
  const topics = [...new Set(qs.map((q) => q.topic))].sort();
  if (topicFilter && !topics.includes(topicFilter)) topicFilter = '';
  const shown = qs.filter((q) => !topicFilter || q.topic === topicFilter);
  const count = (t, type) => qs.filter((q) => q.topic === t && q.type === type).length;
  const f = editing || lastForm;
  if (editing) bankTab = 'one';
  const tab = (k, label) => `<a href="#questions" data-tab="${k}" class="${bankTab === k ? 'active' : ''}">${label}</a>`;
  const aiTopic = aiForm.topic ?? (topicFilter || lastForm.topic || topics[0] || '');

  app.innerHTML = `${takeFlash()}
    <nav class="tabs" style="margin:0 0 12px">${tab('one', editing ? 'Edit question' : 'Add one')}${tab('scan', 'From photo / PDF')}${tab('excel', 'From Excel')}${tab('ai', 'Make with AI')}</nav>
    <section class="card" ${bankTab === 'scan' ? '' : 'hidden'}>
      <h2>Questions from photos or a PDF</h2>
      <p class="small muted">Photos of a question paper, a book exercise or a chapter (on a phone you can take them with the camera), or a PDF.
        The AI reads the pages and turns them into questions. Nothing is added until you check and tick them.
        Up to ${MAX_PAGES} pages at a time. Questions that need a picture or diagram are skipped.</p>
      <form id="sf">
        <input type="file" id="scanFiles" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf" multiple data-max-size="${30 * 1024 * 1024}">
        <details style="margin:10px 0 4px"><summary class="small">…or paste the text instead (from Word, a website, an email)</summary>
          <textarea name="pasted" rows="5" placeholder="Paste the questions or the lesson here"></textarea></details>
        <div class="row" style="margin-top:10px">
          <label>Topic <input name="topic" list="topics" value="${esc(scanForm.topic ?? aiTopic)}" placeholder="e.g. Chapter 3 – Networks" required></label>
          <label>What is on the pages? <select name="mode">
            <option value="copy" ${scanForm.mode === 'copy' ? 'selected' : ''}>Questions (paper, worksheet, exercise): copy them</option>
            <option value="make" ${scanForm.mode === 'make' ? 'selected' : ''}>A lesson or chapter: write new questions from it</option></select></label>
        </div>
        <div id="makePart">
          <div class="knobs">
            <label>MCQs to make <input name="mcqCount" type="number" min="0" max="15" value="${scanForm.mcqCount}" data-knob="0,15,1"></label>
            <label>Written to make <input name="shortCount" type="number" min="0" max="15" value="${scanForm.shortCount}" data-knob="0,15,1"></label>
          </div>
          <div class="row" style="margin-top:14px">
            <label>Difficulty <select name="difficulty">${['easy', 'medium', 'hard'].map((d) => `<option ${scanForm.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
            <label>Notes for the AI <span class="muted small">(optional)</span> <input name="notes" value="${esc(scanForm.notes)}" placeholder="e.g. Class 7 level, simple English"></label>
          </div>
        </div>
        <div class="knobs" style="margin-top:14px">
          <label>Marks for each MCQ <input name="mcqMarks" type="number" min="1" max="20" value="${scanForm.mcqMarks}" data-knob="1,20,1"></label>
          <label>Marks for each written question <input name="shortMarks" type="number" min="1" max="20" value="${scanForm.shortMarks}" data-knob="1,20,1"></label>
        </div>
        <p class="small muted" id="marksHint">Marks printed on the paper are kept; these are used where none are shown.</p>
        <p class="error"></p>
        <button>Read the pages</button>
      </form>
    </section>
    <section class="card" ${bankTab === 'excel' ? '' : 'hidden'}>
      <h2>Add many questions from Excel</h2>
      <p>Columns: <b>${EXCEL_COLS.join(' · ')}</b>. Copy the heading row too and the columns can be in any order.</p>
      <ul class="small">
        <li><b>MCQ:</b> fill the options; <b>Answer</b> is the letter of the correct one (A, B, C…).</li>
        <li><b>Written question:</b> leave the options empty; <b>Answer</b> is the model answer (optional).</li>
        <li><b>Difficulty:</b> easy, medium or hard (empty = medium). <b>Variables:</b> only for templates (see “Add one”).</li>
      </ul>
      <p><button type="button" class="secondary" id="xlTemplate">Download a ready-made Excel sheet</button></p>
      <form id="xf">
        <label>Select the rows in Excel, copy (Ctrl+C) and paste here (Ctrl+V)
          <textarea name="rows" rows="6" placeholder="Paste rows here"></textarea></label>
        <label class="small" style="margin-top:8px">…or choose a .csv file <input type="file" id="xlFile" accept=".csv,.tsv,.txt"></label>
        <p class="error"></p>
        <button>Check questions</button>
      </form>
    </section>
    <section class="card" ${bankTab === 'ai' ? '' : 'hidden'}>
      <h2>Make questions with AI</h2>
      <p class="small muted">The AI writes new questions in the style of your questions on this topic. Nothing is added until you check and tick them.</p>
      <form id="af">
        <div class="row">
          <label>Topic <input name="topic" list="topics" value="${esc(aiTopic)}" required></label>
          <label>Type <select name="type">
            <option value="mcq" ${aiForm.type === 'mcq' ? 'selected' : ''}>MCQ</option>
            <option value="short" ${aiForm.type === 'short' ? 'selected' : ''}>Written answer</option></select></label>
          <label>Difficulty <select name="difficulty">
            ${['easy', 'medium', 'hard'].map((d) => `<option ${aiForm.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        </div>
        <div class="knobs">
          <label>How many <input name="count" type="number" min="1" max="15" value="${aiForm.count}" data-knob="1,15,1"></label>
          <label>Marks each <input name="marks" type="number" min="1" max="20" value="${aiForm.marks}" data-knob="1,20,1"></label>
        </div>
        <label style="margin-top:14px">Syllabus for this topic <span class="muted small">(recommended — paste the chapter points. Questions that don't match get an out-of-syllabus warning. Remembered on this computer.)</span>
          <textarea name="syllabus" rows="5" placeholder="e.g. Number systems: binary, octal, hexadecimal. Conversion between decimal and binary. 1's and 2's complement.">${esc(store.get('ct_syl_' + aiTopic))}</textarea></label>
        <label style="margin-top:14px">Notes for the AI <span class="muted small">(optional)</span>
          <input name="notes" value="${esc(aiForm.notes)}" placeholder="e.g. Class 8 level, use simple English, include a few conversion questions"></label>
        <p class="error"></p>
        <button>Make questions</button>
        <button type="button" class="secondary" id="copyPrompt">Copy prompt for ChatGPT / Gemini instead</button>
      </form>
      <details id="pasteBack" style="margin-top:16px"><summary><b>Used a chatbot? Paste its answer here</b></summary>
        <p class="small muted">Copy the prompt (button above), paste it into any free AI chatbot, then copy the chatbot's whole answer here.</p>
        <textarea id="promptBox" rows="4" readonly hidden style="margin-bottom:10px"></textarea>
        <form id="pf"><textarea name="text" rows="5" placeholder="Paste the chatbot's answer"></textarea><p class="error"></p><button>Check questions</button></form>
      </details>
    </section>
    <section class="card" ${bankTab === 'one' ? '' : 'hidden'}>
      <h2>${editing ? 'Edit question' : 'Add a question'}</h2>
      <form id="qf">
        <div class="row">
          <label>Topic <input name="topic" list="topics" value="${esc(f.topic)}" placeholder="e.g. Binary numbers" required></label>
          <label>Type <select name="type">
            <option value="mcq" ${f.type === 'mcq' ? 'selected' : ''}>MCQ (choose an option)</option>
            <option value="short" ${f.type === 'short' ? 'selected' : ''}>Written answer (student types)</option></select></label>
          <label>Difficulty <select name="difficulty">
            ${['easy', 'medium', 'hard'].map((d) => `<option ${f.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
          <label style="flex:0 1 90px">Marks <input name="marks" type="number" min="1" max="20" value="${f.marks}" required></label>
        </div>
        <datalist id="topics">${topics.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
        <label style="margin-top:14px">Question <textarea name="text" rows="3" required>${esc(editing?.text ?? '')}</textarea></label>
        <div id="mcqPart">
          <p class="small muted">Options — tick the correct one. Options are shuffled for every student.</p>
          <div id="opts"></div>
          <button type="button" class="small secondary" id="addOpt">+ Add option</button>
        </div>
        <div id="shortPart">
          <label>Model answer (optional) <textarea name="answer" rows="2" placeholder="If the student's answer matches this exactly (e.g. one word), it is marked right automatically. Otherwise you mark it.">${esc(editing?.type === 'short' ? editing.answer ?? '' : '')}</textarea></label>
        </div>
        <details style="margin-top:14px" ${editing?.vars ? 'open' : ''}><summary><b>Template: different numbers for every student</b> <span class="muted small">(optional)</span></summary>
          <p class="small muted">Write variables like <code>n = 5..60</code> (any whole number from 5 to 60) or <code>b = 2, 8, 16</code> (one of these), separated by <code>;</code>.
            Use them inside double curly brackets in the question, options and answer, e.g. question <code>Convert {{n}} to binary</code>, model answer <code>{{bin(n)}}</code>.
            You can calculate with <code>+ - * / // % **</code> and <code>bin() oct() hex() abs() min() max() round()</code>.</p>
          <label>Variables <input name="vars" value="${esc(editing?.vars ?? '')}" placeholder="n = 5..60"></label>
          <div class="small" id="tplPreview" style="margin-top:8px"></div>
        </details>
        <p class="error"></p>
        <button>${editing ? 'Save changes' : 'Save question'}</button>
        ${editing ? '<button type="button" class="secondary" id="cancelEdit">Cancel</button>' : ''}
      </form>
    </section>
    <div id="drafts"></div>
    <section class="card">
      <div class="row between">
        <h2>Question bank <span class="muted small">${plural(qs.length, 'question')}</span></h2>
        <label style="flex:0 1 240px">Show topic <select id="filter"><option value="">All topics</option>
          ${topics.map((t) => `<option ${t === topicFilter ? 'selected' : ''} value="${esc(t)}">${esc(t)} (${count(t, 'mcq')} MCQ, ${count(t, 'short')} written)</option>`).join('')}</select></label>
      </div>
      ${topicFilter ? `<form id="topicForm" class="row topic-tools">
        <label>Rename topic “${esc(topicFilter)}” to <input name="to" value="${esc(topicFilter)}" maxlength="60" required>
          <span class="small muted">Typing the name of another topic merges the two.</span></label>
        <button>Rename</button>
        <button type="button" class="danger" id="delTopic" data-hold="deletes all ${shown.length} questions in this topic (papers already given keep them)">Delete topic</button>
        <p class="error"></p>
      </form>` : ''}
      ${shown.length ? `<div class="row bulk" id="bankBulk" hidden>
        <span class="small"><b id="nTicked">0</b> ticked · put them in</span> ${colPicker('bcol')}
        <button type="button" class="small" id="bankAdd">Add to collection</button><span class="error small" id="bankErr"></span>
      </div>
      <div class="table-wrap"><table>
        <tr><th><input type="checkbox" id="allBank" style="width:auto" title="Tick all shown"></th><th>Topic</th><th>Type</th><th>Level</th><th>Question</th><th>Marks</th><th></th></tr>
        ${shown.map((q) => `<tr><td><input type="checkbox" data-q="${q.id}" style="width:auto"></td><td>${esc(q.topic)}</td><td>${TYPE_NAME[q.type]}</td><td>${q.difficulty}</td>
          <td>${q.vars ? '<span class="tag" title="Template: different numbers for every student">Template</span> ' : ''}${esc(q.text.length > 90 ? q.text.slice(0, 90) + '…' : q.text)}</td><td>${q.marks}</td>
          <td class="actions"><button class="small secondary" data-edit="${q.id}">Edit</button>
            <button class="small danger" data-del="${q.id}" data-hold="deletes the question (papers already given keep it)">Delete</button></td></tr>`).join('')}
      </table></div>` : '<p class="muted">No questions yet. Add your first one above.</p>'}
    </section>`;

  // MCQ options editor
  const opts = document.getElementById('opts');
  const addOption = (text = '', correct = false) => {
    if (opts.children.length >= 6) return;
    const row = document.createElement('div');
    row.className = 'row';
    row.style.marginBottom = '8px';
    row.innerHTML = `<label style="flex:0 0 auto;margin:0" title="Correct answer"><input type="radio" name="correct" style="width:auto;display:inline" ${correct ? 'checked' : ''}> Correct</label>
      <input class="opt" style="flex:1;margin:0" placeholder="Option ${opts.children.length + 1}" value="${esc(text)}">
      <button type="button" class="small secondary" title="Remove this option">Remove</button>`;
    row.querySelector('button').onclick = () => row.remove();
    opts.appendChild(row);
  };
  if (editing?.type === 'mcq') editing.options.forEach((o, i) => addOption(o, i === Number(editing.answer)));
  else for (let i = 0; i < 4; i++) addOption();
  document.getElementById('addOpt').onclick = () => addOption();

  const form = document.getElementById('qf');
  const syncType = () => {
    const mcq = form.type.value === 'mcq';
    document.getElementById('mcqPart').hidden = !mcq;
    document.getElementById('shortPart').hidden = mcq;
  };
  form.type.onchange = syncType;
  syncType();

  const formBody = () => {
    const d = Object.fromEntries(new FormData(form));
    const body = { topic: d.topic, type: d.type, difficulty: d.difficulty, marks: d.marks, text: d.text, vars: d.vars };
    if (d.type === 'mcq') {
      const filled = [...opts.children].filter((r) => r.querySelector('.opt').value.trim());
      body.options = filled.map((r) => r.querySelector('.opt').value);
      body.answer = filled.findIndex((r) => r.querySelector('[type=radio]').checked);
    } else body.answer = d.answer;
    return body;
  };

  // Template preview: three random versions, as students would see them.
  const preview = () => {
    const el = document.getElementById('tplPreview');
    const b = formBody();
    if (!b.vars.trim() || !window.tpl) { el.innerHTML = ''; return; }
    try {
      el.className = 'small';
      el.innerHTML = '<b>Examples students might get:</b>' + [1, 2, 3].map(() => {
        const v = tpl.variant(b, tpl.rollValues(b));
        const ans = b.type === 'mcq' ? (v.options[b.answer] ?? '(tick the correct option)') : (v.answer || '(no model answer)');
        return `<div>• ${esc(v.text)}${b.type === 'mcq' ? ` <span class="muted">[${v.options.map(esc).join(' | ')}]</span>` : ''} → <b>${esc(ans)}</b></div>`;
      }).join('');
    } catch (e) { el.className = 'small error'; el.textContent = e.message; }
  };
  form.addEventListener('input', preview);
  opts.addEventListener('click', () => setTimeout(preview));
  preview();

  onSubmit('qf', async (d) => {
    const body = formBody();
    if (d.type === 'mcq' && body.answer < 0) throw new Error('Tick the correct option.');
    await call('POST', editing ? `questions/${editing.id}` : 'questions', body);
    flash = editing ? 'Question updated.' : 'Question saved. Add the next one.';
    lastForm = { topic: d.topic, type: d.type, difficulty: d.difficulty, marks: d.marks };
    editing = null;
    render();
  });

  app.querySelectorAll('[data-tab]').forEach((a) => a.onclick = (e) => {
    e.preventDefault();
    bankTab = a.dataset.tab;
    if (bankTab !== 'one') editing = null;
    render();
  });

  // From Excel
  const xf = document.getElementById('xf');
  document.getElementById('xlTemplate').onclick = excelTemplate;
  document.getElementById('xlFile').onchange = async (e) => { if (e.target.files[0]) xf.rows.value = await e.target.files[0].text(); };
  onSubmit('xf', async (d) => {
    const rows = excelRows(d.rows);
    if (!rows.length) throw new Error('Nothing to check. Paste rows from Excel first.');
    const r = await call('POST', 'questions/import', { questions: rows });
    drafts = { from: 'from Excel', list: r.drafts };
    drawDrafts();
    document.getElementById('drafts').scrollIntoView({ behavior: 'smooth' });
  });

  // From photos / PDF: the browser opens the files; photos and scanned PDF pages are read by the AI one request each,
  // typed PDF pages give their own text; then all the text becomes draft questions.
  const sf = document.getElementById('sf');
  const syncMode = () => {
    const make = sf.mode.value === 'make';
    document.getElementById('makePart').hidden = !make;
    document.getElementById('marksHint').hidden = make;
  };
  sf.mode.addEventListener('change', syncMode);
  syncMode();
  sf.addEventListener('input', () => { const d = Object.fromEntries(new FormData(sf)); delete d.pasted; scanForm = { ...scanForm, ...d }; });
  onSubmit('sf', async (d) => {
    const files = [...document.getElementById('scanFiles').files];
    if (!files.length && !d.pasted.trim()) throw new Error('Choose photos or a PDF first, or paste the text.');
    const btn = sf.querySelector('button:not([type=button])');
    const say = (t) => { btn.textContent = t; };
    try {
      const pages = [];
      let more = false;
      for (const file of files) {
        const room = MAX_PAGES - pages.length;
        if (room <= 0) { more = true; break; }
        say(`Opening ${file.name}…`);
        if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) { const r = await pdfPages(file, room); pages.push(...r.pages); more = more || r.more; }
        else pages.push(await photoPage(file));
      }
      const photos = pages.filter((p) => p.image).length;
      let done = 0;
      if (photos) say(`Reading ${plural(photos, 'page')}… (about 10 seconds)`);
      const texts = await Promise.all(pages.map(async (p) => {
        if (!p.image) return p.text;
        const r = await call('POST', 'ai/read', { image: p.image });
        say(`Reading pages… ${++done} of ${photos} done`);
        return r.text;
      }));
      if (d.pasted.trim()) texts.push(d.pasted.trim());
      const text = texts.filter((t) => t.trim()).join('\n\n');
      say(d.mode === 'make' ? 'Writing questions… (up to a minute)' : 'Finding the questions… (up to a minute)');
      const r = await call('POST', 'ai/scan', { ...d, text });
      // Suggested collection: the file's name (unless it's a camera name like IMG_2041), else topic + date.
      const name = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() : '';
      const today = new Date().toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
      drafts = { from: files.length ? `from ${files.length === 1 ? files[0].name : plural(files.length, 'file')}` : 'from pasted text', list: r.drafts, text,
        collection: name && !/^(img|image|photo|scan|dsc|pxl|whatsapp|screenshot)\b/i.test(name) ? name : `${d.topic.trim()} – ${today}` };
      drawDrafts();
      if (more) document.getElementById('draftErr').innerHTML = `<span class="note">Only the first ${MAX_PAGES} pages were read. Add these, then do the rest in a second go.</span>`;
      document.getElementById('drafts').scrollIntoView({ behavior: 'smooth' });
    } finally { say('Read the pages'); }
  });

  // Make with AI
  const af = document.getElementById('af');
  af.topic.onchange = () => { aiForm.topic = af.topic.value; af.syllabus.value = store.get('ct_syl_' + af.topic.value.trim()); };
  const aiBody = () => {
    const d = Object.fromEntries(new FormData(af));
    aiForm = { ...d, topic: d.topic };
    store.set('ct_syl_' + d.topic.trim(), d.syllabus);
    return d;
  };
  const showDrafts = (list, from) => {
    drafts = { from, list };
    drawDrafts();
    document.getElementById('drafts').scrollIntoView({ behavior: 'smooth' });
  };
  onSubmit('af', async (d) => {
    const btn = af.querySelector('button:not([type=button])');
    btn.textContent = 'Writing questions… (up to a minute)';
    try {
      const r = await call('POST', 'ai/questions', aiBody());
      showDrafts(r.drafts, `made by AI for “${d.topic}”`);
    } finally { btn.textContent = 'Make questions'; }
  });
  document.getElementById('copyPrompt').onclick = async () => {
    const err = af.querySelector('.error');
    err.textContent = '';
    if (!af.reportValidity()) return;
    try {
      const { prompt } = await call('POST', 'ai/questions', { ...aiBody(), promptOnly: true });
      const box = document.getElementById('promptBox');
      box.value = prompt;
      box.hidden = false;
      document.getElementById('pasteBack').open = true;
      box.select();
      try { await navigator.clipboard.writeText(prompt); flashBox('Prompt copied. Paste it into ChatGPT, Gemini or any free chatbot.'); }
      catch { flashBox('Select the prompt in the box below, copy it, and paste it into any free chatbot.'); }
    } catch (x) { err.textContent = x.message; }
  };
  const flashBox = (msg) => { af.querySelector('.error').innerHTML = `<span class="ok">${esc(msg)}</span>`; };
  onSubmit('pf', async (d) => {
    const a = aiBody();
    const r = await call('POST', 'questions/import', { text: d.text, topic: a.topic, syllabus: a.syllabus });
    showDrafts(r.drafts.map((x) => ({ ...x, marks: Number(a.marks) || 1 })), 'from a chatbot'); // the prompt doesn't ask for marks
  });
  drawDrafts();

  document.getElementById('cancelEdit')?.addEventListener('click', () => { editing = null; render(); });
  document.getElementById('filter').onchange = (e) => { topicFilter = e.target.value; render(); };
  if (topicFilter) {
    onSubmit('topicForm', async (d) => {
      const r = await call('POST', 'topics', { from: topicFilter, to: d.to });
      flash = `Renamed “${esc(topicFilter)}” to “${esc(d.to.trim())}” (${plural(r.changed, 'question')}).`;
      topicFilter = d.to.trim();
      render();
    });
    document.getElementById('delTopic').onclick = async () => {
      try {
        const r = await call('POST', 'topics', { from: topicFilter, delete: true });
        flash = `Deleted topic “${esc(topicFilter)}” (${plural(r.changed, 'question')}).`;
        topicFilter = '';
        render();
      } catch (e) { alert(e.message); }
    };
  }
  // Tick questions → put them in a collection
  const bulk = document.getElementById('bankBulk');
  if (bulk) {
    const ticks = () => [...app.querySelectorAll('[data-q]')];
    const sync = () => {
      const n = ticks().filter((b) => b.checked).length;
      document.getElementById('nTicked').textContent = n;
      bulk.hidden = !n;
    };
    wirePicker(bulk, 'bcol');
    document.getElementById('allBank').onchange = (e) => { ticks().forEach((b) => (b.checked = e.target.checked)); sync(); };
    app.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('change', sync));
    document.getElementById('bankAdd').onclick = async (e) => {
      e.target.disabled = true;
      try {
        const c = await putInCollection(bulk, 'bcol', { questionIds: ticks().filter((b) => b.checked).map((b) => Number(b.dataset.q)) });
        flash = `${plural(c.added, 'question')} added to collection “${esc(c.name)}”.${c.added ? '' : ' (They were already in it.)'} <a href="#collection/${c.id}">Open it</a>`;
        render();
      } catch (x) { document.getElementById('bankErr').textContent = x.message; e.target.disabled = false; }
    };
  }

  app.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
    editing = qs.find((q) => q.id === Number(b.dataset.edit));
    render();
    scrollTo(0, 0);
  });
  app.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    try { await call('DELETE', `questions/${b.dataset.del}`); render(); } catch (e) { alert(e.message); }
  });
}

// ---------- collections pages ----------

const qRow = (q, tick) => `<tr>${tick ? `<td><input type="checkbox" data-${tick}="${q.id}" style="width:auto"></td>` : ''}
  <td>${esc(q.topic)}</td><td>${TYPE_NAME[q.type]}</td><td>${q.difficulty}</td>
  <td>${q.vars ? '<span class="tag">Template</span> ' : ''}${esc(q.text.length > 110 ? q.text.slice(0, 110) + '…' : q.text)}</td><td>${q.marks}</td></tr>`;

async function showCollections() {
  cols = await call('GET', 'collections');
  app.innerHTML = `${takeFlash()}
    <section class="card">
      <h2>Collections <span class="muted small">${plural(cols.length, 'collection')}</span></h2>
      <p class="small muted">Keep questions together: a past paper, a chapter's exercises, the questions of a test you gave.
        A question stays in your bank and can be in many collections. Tick a collection when you make a test to take its questions only from it.</p>
      ${cols.length ? `<div class="table-wrap"><table>
        <tr><th>Collection</th><th>MCQs</th><th>Written</th><th>Marks</th><th>Made</th><th></th></tr>
        ${cols.map((c) => `<tr><td><b>${esc(c.name)}</b>${c.note ? `<br><span class="small muted">${esc(c.note)}</span>` : ''}</td>
          <td>${c.mcq}</td><td>${c.short}</td><td>${c.marks}</td><td class="small">${day(c.created_at)}</td>
          <td class="actions"><a class="btn small" href="#collection/${c.id}">Open</a></td></tr>`).join('')}
      </table></div>` : `<p class="muted">No collections yet. Make one below, or put questions in one from the question bank
        (tick them), when you add questions from a photo or PDF, or from a test's page (“Save questions”).</p>`}
    </section>
    <section class="card">
      <h2>New collection</h2>
      <form id="cf" class="row" style="align-items:flex-end">
        <label>Name <input name="name" maxlength="80" placeholder="e.g. Term 1 paper 2025" required></label>
        <label>Note <span class="muted small">(optional)</span> <input name="note" maxlength="300" placeholder="e.g. Class 8, half-yearly exam"></label>
        <button style="flex:0 0 auto">Make collection</button>
        <p class="error" style="flex-basis:100%"></p>
      </form>
    </section>`;
  onSubmit('cf', async (d) => {
    const r = await call('POST', 'collections', d);
    flash = 'Collection made. Add questions to it from your bank below.';
    location.hash = `#collection/${r.id}`;
  });
}

let pickTopic = ''; // topic filter of "Add questions from your bank"

async function showCollection(id) {
  const [c, qs] = await Promise.all([call('GET', `collections/${id}`), call('GET', 'questions')]);
  const inIt = new Set(c.questions.map((q) => q.id));
  const rest = qs.filter((q) => !inIt.has(q.id));
  const topics = [...new Set(rest.map((q) => q.topic))].sort();
  if (pickTopic && !topics.includes(pickTopic)) pickTopic = '';
  const offer = rest.filter((q) => !pickTopic || q.topic === pickTopic);
  const n = (type) => c.questions.filter((q) => q.type === type).length;
  const marks = c.questions.reduce((s, q) => s + q.marks, 0);
  app.innerHTML = `<p><a href="#collections">← All collections</a></p>${takeFlash()}
    <section class="card">
      <div class="row between">
        <h2>${esc(c.name)} <span class="muted small">${plural(n('mcq'), 'MCQ')} · ${plural(n('short'), 'written question')} · ${plural(marks, 'mark')}</span></h2>
        <div class="actions">
          <button id="useBtn" ${c.questions.length ? '' : 'disabled'}>Use in a new test</button>
          <button class="small secondary" id="renameBtn">Rename</button>
          <button class="small danger" id="delCol" data-hold="deletes the collection (its questions stay in your bank)">Delete</button>
        </div>
      </div>
      ${c.note ? `<p class="small muted">${esc(c.note)}</p>` : ''}
      <form id="renameForm" class="row" style="align-items:flex-end" hidden>
        <label>Name <input name="name" maxlength="80" value="${esc(c.name)}" required></label>
        <label>Note <input name="note" maxlength="300" value="${esc(c.note || '')}"></label>
        <button style="flex:0 0 auto">Save</button><p class="error" style="flex-basis:100%"></p>
      </form>
      ${c.questions.length ? `<div class="table-wrap"><table>
        <tr><th><input type="checkbox" id="allIn" style="width:auto"></th><th>Topic</th><th>Type</th><th>Level</th><th>Question</th><th>Marks</th></tr>
        ${c.questions.map((q) => qRow(q, 'out')).join('')}
      </table></div>
      <p><button class="small secondary" id="outBtn2" type="button">Take ticked out of the collection</button> <span class="small muted">They stay in your question bank.</span></p>`
      : '<p class="muted">No questions in this collection yet. Add some from your bank below.</p>'}
    </section>
    <section class="card">
      <div class="row between">
        <h2>Add questions from your bank <span class="muted small">${plural(rest.length, 'question')} not in it yet</span></h2>
        ${topics.length ? `<label style="flex:0 1 240px">Show topic <select id="pickTopic"><option value="">All topics</option>
          ${topics.map((t) => `<option ${t === pickTopic ? 'selected' : ''} value="${esc(t)}">${esc(t)}</option>`).join('')}</select></label>` : ''}
      </div>
      ${offer.length ? `<div class="table-wrap"><table>
        <tr><th><input type="checkbox" id="allOut" style="width:auto"></th><th>Topic</th><th>Type</th><th>Level</th><th>Question</th><th>Marks</th></tr>
        ${offer.map((q) => qRow(q, 'in')).join('')}
      </table></div>
      <p><button type="button" id="inBtn">Add ticked to this collection</button></p>`
      : `<p class="muted">${qs.length ? 'Every question in your bank is already in this collection.' : 'Your question bank is empty. <a href="#questions">Add questions</a> first.'}</p>`}
    </section>`;

  const ticked = (k) => [...app.querySelectorAll(`[data-${k}]:checked`)].map((b) => Number(b.dataset[k]));
  const allBox = (boxId, k) => { const a = document.getElementById(boxId); if (a) a.onchange = () => app.querySelectorAll(`[data-${k}]`).forEach((b) => (b.checked = a.checked)); };
  allBox('allIn', 'out');
  allBox('allOut', 'in');
  const send = async (body, msg) => {
    try { const r = await call('POST', `collections/${c.id}`, body); flash = msg(r); render(); } catch (e) { alert(e.message); }
  };
  document.getElementById('outBtn2')?.addEventListener('click', () => {
    const ids = ticked('out');
    if (!ids.length) return alert('Tick the questions to take out first.');
    send({ remove: ids }, (r) => `${plural(r.removed, 'question')} taken out of the collection.`);
  });
  document.getElementById('inBtn')?.addEventListener('click', () => {
    const ids = ticked('in');
    if (!ids.length) return alert('Tick the questions to add first.');
    send({ questionIds: ids }, (r) => `${plural(r.added, 'question')} added.`);
  });
  document.getElementById('pickTopic')?.addEventListener('change', (e) => { pickTopic = e.target.value; render(); });
  document.getElementById('renameBtn').onclick = () => { document.getElementById('renameForm').hidden = false; };
  onSubmit('renameForm', async (d) => { await call('POST', `collections/${c.id}`, d); flash = 'Saved.'; render(); });
  document.getElementById('delCol').onclick = async () => {
    try {
      const r = await call('DELETE', `collections/${c.id}`);
      flash = `Deleted collection “${esc(c.name)}”. Its questions are still in your bank.${r.tests ? ` ${plural(r.tests, 'unopened test')} that used it now take questions from the whole bank: check ${r.tests === 1 ? 'it' : 'them'} on the Tests page.` : ''}`;
      location.hash = '#collections';
    } catch (e) { alert(e.message); }
  };
  // A new test with exactly this collection's questions: its counts are the collection's (the knobs go up to 50 MCQs / 20 written).
  document.getElementById('useBtn').onclick = () => {
    testPreset = { collections: [c.id], mcqCount: Math.min(n('mcq'), 50), shortCount: Math.min(n('short'), 20), title: c.name };
    flash = `New test from collection “${esc(c.name)}”: the form below is filled in with its questions. Choose the class and time, then create it.`;
    location.hash = '#tests';
  };
}

// ---------- tests list + the test form ----------

const STATUS_NAME = { draft: 'Not opened', open: 'Open', running: 'Running', ended: 'Ended' };
const STATUS_TAG = { draft: '', open: 'go', running: 'go', ended: 'done' };
const tag = (text, kind = '') => `<span class="tag ${kind}">${text}</span>`;
const when = (s) => (s ? new Date(s * 1000).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const day = (s) => (s ? new Date(s * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const localInput = (s) => (s ? new Date(s * 1000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const statusTag = (status, scheduledAt) => (status === 'draft' && scheduledAt ? tag(`Opens ${when(scheduledAt)}`, 'warn') : tag(STATUS_NAME[status], STATUS_TAG[status]));
const pct = (v) => (v == null ? '—' : `${Math.round(v)}%`);
let testFilter = '';

async function showTests() {
  let tests, classes, qs;
  [tests, classes, qs, cols] = await Promise.all([call('GET', 'tests'), call('GET', 'classes'), call('GET', 'questions'), call('GET', 'collections')]);
  const isAdmin = me.role === 'admin';
  app.innerHTML = `${takeFlash()}
    <section class="card">
      <div class="row between">
        <h2>Tests <span class="muted small">${plural(tests.length, 'test')}</span></h2>
        <label style="flex:0 1 240px">Show <select id="tfilter">
          ${[['', 'All tests'], ['live', 'Open or running'], ['draft', 'Not opened or scheduled'], ['ended', 'Ended']]
            .map(([v, l]) => `<option value="${v}" ${testFilter === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <div id="tlist"></div>
    </section>
    <section class="card">
      <h2>New test</h2>
      <p class="small muted">Fill in <b>Open by itself at</b> to schedule it: the code is made now so you can give it out early, and students can join from that time.</p>
      <div id="newTest"></div>
    </section>`;

  const drawList = () => {
    const shown = tests.filter((t) => !testFilter || (testFilter === 'live' ? t.status === 'open' || t.status === 'running' : t.status === testFilter));
    document.getElementById('tlist').innerHTML = shown.length ? `<div class="table-wrap"><table>
      <tr><th>Test</th><th>Class</th>${isAdmin ? '<th>Teacher</th>' : ''}<th>Status</th><th>Code</th><th>Joined</th><th>Submitted</th><th>Date</th><th></th></tr>
      ${shown.map((t) => `<tr><td><b>${esc(t.title)}</b></td><td>${esc(t.class_name)}</td>${isAdmin ? `<td>${esc(t.teacher)}</td>` : ''}
        <td>${statusTag(t.status, t.scheduled_at)}</td><td>${t.code ? `<code>${t.code}</code>` : ''}</td><td>${t.joined}</td><td>${t.submitted}</td>
        <td class="small">${day(t.started_at || t.scheduled_at || t.created_at)}</td>
        <td class="actions"><a class="btn small" href="#test/${t.id}">Open</a>
          <button class="small secondary" data-copy="${t.id}" title="Make a new unopened test with the same settings">Copy</button></td></tr>`).join('')}
    </table></div>` : `<p class="muted">${tests.length ? 'No tests match.' : 'No tests yet.'}</p>`;
  };
  drawList();
  document.getElementById('tfilter').onchange = (e) => { testFilter = e.target.value; drawList(); };
  document.getElementById('tlist').onclick = (e) => {
    const b = e.target.closest('[data-copy]');
    if (b) copyTest(b.dataset.copy);
  };
  const preset = !!testPreset;
  testForm(document.getElementById('newTest'), { classes, qs, onSaved: (id) => { location.hash = `#test/${id}`; } });
  if (preset) document.getElementById('newTest').closest('.card').scrollIntoView({ behavior: 'smooth' });
}

async function copyTest(id) {
  try { const r = await call('POST', `tests/${id}/copy`, {}); flash = 'Copied. This is the new test: change anything, then open it.'; location.hash = `#test/${r.id}`; }
  catch (e) { alert(e.message); }
}

// New test, edit test and "Schedule a test" on the dashboard all use this form.
// base = the test being edited (GET tests/:id). Once a test is open its paper (class, topics, counts) is fixed.
function testForm(box, { classes, qs, base = null, schedule = false, onSaved }) {
  if (!base && !classes.length) { box.innerHTML = '<p class="note">Create a class first (Classes page).</p>'; return; }
  if (!base && !qs.length) { box.innerHTML = '<p class="note">Add questions to your question bank first (Question bank page).</p>'; return; }
  const b = base || { durationMin: 20, mcqCount: 5, shortCount: 0, maxStrikes: 2, topics: [], difficulty: [], collections: [], mode: 'either',
    shuffleQuestions: true, shuffleOptions: true, autoAdmit: false, showScore: false, seatLock: false, passPct: null, strictness: 3, emailParents: true, idOnly: false, ...testPreset };
  if (!base) testPreset = null; // used once
  const fixed = !!base && base.status !== 'draft';
  // An admin editing another teacher's test: keep that teacher's collections on the list so saving doesn't drop them.
  const colChoices = [...cols, ...(b.collectionList || []).filter((c) => !cols.some((x) => x.id === c.id))];
  const topics = [...new Set(qs.map((q) => q.topic).concat(b.topics))].sort();
  const fid = 'tf' + Math.random().toString(36).slice(2, 8);
  const opt = (v, cur, label) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${label}</option>`;
  const yes = (v) => (v ? '1' : '');
  const check = (name, value, on, label) => `<label class="check"><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? 'checked' : ''}> ${label}</label>`;

  box.innerHTML = `<form id="${fid}">
    <div class="row">
      <label>Title <input name="title" value="${esc(b.title || '')}" placeholder="e.g. Unit 2 – Number systems" required maxlength="80"></label>
      ${fixed ? '' : `<label>Class <select name="classId">${classes.map((c) => opt(c.id, b.classId, `${esc(c.name)} (${c.students} students)`)).join('')}</select></label>`}
    </div>
    <div class="knobs" style="margin-top:16px">
      <label>Minutes for each student <input name="durationMin" type="number" min="1" max="300" value="${b.durationMin}" required data-knob="5,180,5"></label>
      <label title="How the AI marks written answers when you press Suggest marks">Checking of written answers
        <input name="strictness" type="number" min="1" max="5" value="${b.strictness ?? 3}" data-knob="1,5,1" data-label="${STRICT[b.strictness ?? 3]}"></label>
      ${fixed ? '' : `<label>MCQs <input name="mcqCount" type="number" min="0" max="100" value="${b.mcqCount}" data-knob="0,50,1"></label>
      <label>Written <input name="shortCount" type="number" min="0" max="50" value="${b.shortCount}" data-knob="0,20,1"></label>`}
    </div>
    ${fixed ? `<p class="small muted">The paper is fixed now the test is open: ${plural(b.mcqCount, 'MCQ')} and ${plural(b.shortCount, 'written question')} from
      ${b.collectionList?.length ? `collection ${esc(b.collectionList.map((c) => c.name).join(', '))}, ` : ''}${b.topics.length ? esc(b.topics.join(', ')) : 'all topics'}. Copy the test to change it.</p>` : `
    ${colChoices.length ? `<p class="field-head">Collections <span class="muted small">(none ticked = the whole question bank)</span></p>
    <div class="checks">${colChoices.map((c) => check('col', c.id, b.collections.includes(c.id), `${esc(c.name)}${c.mcq == null ? '' : ` <span class="muted small">(${c.mcq} MCQ, ${c.short} written)</span>`}`)).join('')}</div>` : ''}
    <p class="field-head">Topics <span class="muted small">(none ticked = all topics)</span></p>
    <div class="checks">${topics.map((t) => check('topic', t, b.topics.includes(t), esc(t))).join('')}</div>
    <p class="field-head">Difficulty <span class="muted small">(none ticked = every level)</span></p>
    <div class="checks">${['easy', 'medium', 'hard'].map((d) => check('level', d, b.difficulty.includes(d), d)).join('')}</div>`}
    <div class="row" style="margin-top:16px">
      <label>Students start <select name="autoAdmit">
        ${opt('', yes(b.autoAdmit), 'When I let them in (waiting room)')}${opt('1', yes(b.autoAdmit), 'As soon as they join')}</select></label>
      <label>After submitting, students see <select name="showScore">
        ${opt('', yes(b.showScore), 'Nothing')}${opt('1', yes(b.showScore), 'Their marks')}</select></label>
      <label>Pass mark % <span class="muted small">(optional)</span> <input name="passPct" type="number" min="0" max="100" value="${b.passPct ?? ''}" placeholder="e.g. 40"></label>
      <label title="Parent emails are set on the class page">When I finish marking a paper <select name="emailParents">
        ${opt('1', yes(b.emailParents), 'Email it to the parent, with an AI review')}${opt('', yes(b.emailParents), 'Do not email parents')}</select></label>
    </div>
    <div class="row">
      <label>Where students take it <select name="mode">
        ${opt('either', b.mode, 'Normal browser or lockdown app')}${opt('lockdown', b.mode, 'Lockdown app only (Safe Exam Browser)')}</select></label>
      <label title="Each student may only write on the PC set as their seat on the class page. Anyone else needs your OK.">Seat lock <select name="seatLock">
        ${opt('', yes(b.seatLock), 'Off: any PC')}${opt('1', yes(b.seatLock), 'On: only their own seat\'s PC')}</select></label>
      <label title="With Student ID only, anyone who knows a classmate's ID can log in as them: let students in from the waiting room yourself.">How students log in <select name="idOnly">
        ${opt('', yes(b.idOnly), 'Student ID + secret code')}${opt('1', yes(b.idOnly), 'Student ID only, from the test link')}</select></label>
      <label>Auto-submit after <select name="maxStrikes">
        ${opt(2, b.maxStrikes, '2nd cheating warning (recommended)')}${opt(1, b.maxStrikes, '1st cheating warning (zero tolerance)')}
        ${opt(3, b.maxStrikes, '3rd cheating warning')}${opt(4, b.maxStrikes, '4th cheating warning')}${opt(5, b.maxStrikes, '5th cheating warning')}
        ${opt(0, b.maxStrikes, 'Never: only record warnings')}</select></label>
    </div>
    ${fixed ? '' : `<div class="row">
      <label>Question order <select name="shuffleQuestions">${opt('1', yes(b.shuffleQuestions), 'Shuffled for every student')}${opt('', yes(b.shuffleQuestions), 'Same order as the question bank')}</select></label>
      <label>MCQ options <select name="shuffleOptions">${opt('1', yes(b.shuffleOptions), 'Shuffled for every student')}${opt('', yes(b.shuffleOptions), 'In the order you wrote them')}</select></label>
      <label>Open by itself at <span class="muted small">${schedule ? '' : '(optional)'}</span>
        <input name="scheduledAt" type="datetime-local" value="${localInput(b.scheduledAt)}" ${schedule ? 'required' : ''}></label>
    </div>`}
    <label style="margin-top:6px">Instructions for students <span class="muted small">(optional, shown before they start)</span>
      <textarea name="instructions" rows="2" maxlength="1000" placeholder="e.g. Answer every question. Show your working in the written answers.">${esc(b.instructions || '')}</textarea></label>
    <p class="small" id="${fid}avail"></p>
    <p class="error"></p>
    <button>${base ? 'Save changes' : schedule ? 'Schedule test' : 'Create test'}</button>
  </form>`;

  const form = document.getElementById(fid);
  const picked = (name) => [...form.querySelectorAll(`[name=${name}]:checked`)].map((c) => c.value);
  const update = () => {
    const el = document.getElementById(fid + 'avail');
    if (fixed) return;
    const tp = picked('topic'), lv = picked('level'), cl = picked('col').map(Number);
    const inPool = qs.filter((q) => (!tp.length || tp.includes(q.topic)) && (!lv.length || lv.includes(q.difficulty)) && (!cl.length || q.cols.some((x) => cl.includes(x))));
    const have = { mcq: inPool.filter((q) => q.type === 'mcq').length, short: inPool.filter((q) => q.type === 'short').length };
    const need = { mcq: Number(form.mcqCount.value) || 0, short: Number(form.shortCount.value) || 0 };
    const students = classes.find((c) => c.id === Number(form.classId.value))?.students || 0;
    const where = cl.length ? 'these collections, topics and levels' : 'these topics and levels';
    if (need.mcq > have.mcq || need.short > have.short) {
      el.className = 'error small';
      el.textContent = `Not enough questions: the bank has ${have.mcq} MCQs and ${have.short} written questions in ${where}.`;
      return;
    }
    const total = have.mcq + have.short, perPaper = need.mcq + need.short;
    const uses = total ? Math.ceil((students * perPaper) / total) : 0;
    el.className = uses <= 1 ? 'ok small' : 'note small';
    el.textContent = `Bank has ${have.mcq} MCQs and ${have.short} written questions in ${where}. ` +
      (uses <= 1 ? 'Enough for every student in the class to get completely different questions.'
        : `With ${students} students, each question will appear on about ${uses} papers. Add more questions for fully different papers.`);
  };
  form.addEventListener('input', update);
  form.strictness.addEventListener('input', () => {
    const l = form.strictness.closest('.knob-field')?.querySelector('.knob-label');
    if (l) l.textContent = STRICT[form.strictness.value] || '';
  });
  update();
  onSubmit(fid, async (d) => {
    const body = { ...d };
    delete body.topic; delete body.level; delete body.col;
    if (!fixed) {
      body.topics = picked('topic');
      body.difficulty = picked('level');
      body.collections = picked('col').map(Number);
      body.scheduledAt = d.scheduledAt ? Math.floor(new Date(d.scheduledAt).getTime() / 1000) : null;
    }
    const r = await call('POST', base ? `tests/${base.id}` : 'tests', body);
    onSaved(base ? base.id : r.id);
  });
}

// ---------- one test: live board ----------

const REASON = { student: 'submitted by student', time: 'time ran out', strikes: 'auto-submitted for cheating', teacher: 'submitted by teacher' };

function studentStatus(r, test) {
  if (!r.attempt_id) return `<span class="muted">${test.status === 'ended' ? 'Absent' : 'Not joined'}</span>`;
  return {
    waiting: tag('Waiting to be let in', 'warn'),
    pending: `${tag('Needs your OK', 'hot')}<br><span class="small">${esc(r.last_event || '')}</span>`,
    writing: tag('Writing', 'go'),
    locked: `${tag('Locked', 'hot')}<br><span class="small">${esc(r.last_event || '')}</span>`,
    offline: `${tag('Offline PC')} <span class="muted small">upload their answer file</span>`,
    submitted: `${tag('Submitted', 'done')} <span class="muted small">${REASON[r.submit_reason] || ''}${r.offline ? ', offline PC' : ''}</span>`,
  }[r.status];
}

const seatKey = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^PC(?=\d)/, '').replace(/\d+/g, (d) => d.replace(/^0+(?=\d)/, '')); // same as the server

// ---------- offline pack: built and encrypted here, in the teacher's browser ----------

const OFFLINE_ITERATIONS = 200000; // PBKDF2 per student: makes guessing the PIN from the file slow
const normId = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const b64 = (buf) => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };

async function offlineFile(pack) {
  const [page, css] = await Promise.all([fetch('/offline.html').then((r) => r.text()), fetch('/style.css').then((r) => r.text())]);
  const enc = new TextEncoder();
  const papers = [];
  for (const s of pack.students) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const base = await crypto.subtle.importKey('raw', enc.encode(`${normId(s.loginId)}|${normId(s.code)}|${pack.pin}`), 'PBKDF2', false, ['deriveKey']);
    const aes = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: OFFLINE_ITERATIONS },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes,
      enc.encode(JSON.stringify({ attemptId: s.attemptId, name: s.name, loginId: s.loginId, items: s.items })));
    const k = [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('ct|' + normId(s.loginId))))]
      .slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
    papers.push({ k, salt: b64(salt), iv: b64(iv), data: b64(data) });
  }
  const data = JSON.stringify({ testId: pack.testId, title: pack.title, durationMin: pack.durationMin, maxStrikes: pack.maxStrikes,
    iterations: OFFLINE_ITERATIONS, papers }).replace(/</g, '\\u003c');
  return page
    .replace('<link rel="stylesheet" href="/style.css">', () => `<style>${css}</style>`)
    .replace('const PACK = null;', () => `const PACK = ${data};`);
}

function offlineCard(t) {
  const live = t.status !== 'ended';
  const waiting = t.board.filter((r) => r.status === 'offline').length;
  if (!live && !waiting) return '';
  const pickable = t.board.filter((r) => !r.attempt_id || r.status === 'offline');
  return `<section class="card">
    <h2>PCs without internet <span class="muted small">(offline pack)</span></h2>
    ${live ? `<details><summary><b>Make the offline pack</b>: one file for a USB stick</summary>
      <p class="small muted">Tick the students who will sit at PCs without internet. Each gets their own paper, locked with their slip code
        and a PIN that appears at the top of this page while the test is open. The file has no answers in it.</p>
      <form id="offForm">
        <div class="row" style="gap:6px 18px">${pickable.map((r) => `<label style="flex:0 0 auto;font-weight:400;margin:0">
          <input type="checkbox" name="s" value="${r.student_id}" style="width:auto;display:inline" ${r.status === 'offline' ? 'checked' : ''}>
          ${esc(r.roll)} ${esc(r.name)}</label>`).join('') || '<span class="muted">Everyone has already joined online.</span>'}</div>
        <p class="error"></p>
        <button>Download offline pack</button>
      </form>
      <ol class="small">
        <li>Copy the file to a USB stick, then onto each offline PC (or open it from the stick). Double-click it to open it in the browser.</li>
        <li>Students log in with their slip. When you are ready, give them the <b>PIN</b> shown at the top of this page. Each student's timer starts when they open their paper.</li>
        <li>When they submit, an answer file goes to that PC's <b>Downloads</b> folder. Copy those files to the USB stick and upload them below.</li>
      </ol></details>` : ''}
    ${waiting ? `<form id="upForm" style="margin-top:12px">
      <label>Upload answer files <span class="muted small">(${waiting} still to come)</span>
        <input type="file" name="files" accept=".json" multiple required></label>
      <p class="error"></p>
      <button>Upload and mark</button>
    </form>` : ''}
  </section>`;
}

function wireOffline(t, id) {
  const off = document.getElementById('offForm');
  if (off) onSubmit('offForm', async () => {
    const studentIds = [...off.querySelectorAll('[name=s]:checked')].map((c) => Number(c.value));
    if (!studentIds.length) throw new Error('Tick at least one student.');
    const pack = await call('POST', `tests/${id}/offline`, { studentIds });
    download(`ClassTest offline - ${t.title}.html`, await offlineFile(pack), 'text/html');
    flash = `Offline pack downloaded with ${plural(pack.students.length, 'paper')}.` +
      (pack.skipped.length ? ` Left out (already online): ${pack.skipped.map(esc).join(', ')}.` : '');
    render();
  });
  const up = document.getElementById('upForm');
  if (up) onSubmit('upForm', async () => {
    const files = await Promise.all([...up.files.files].map(async (f) => {
      try { return { ...JSON.parse(await f.text()), fileName: f.name }; } catch { return { fileName: f.name }; }
    }));
    const r = await call('POST', `tests/${id}/offline-answers`, { files });
    flash = `Marked ${plural(r.added, 'answer file')}.` + (r.problems.length ? `<br><span class="small">Not used: ${r.problems.map(esc).join('; ')}</span>` : '');
    render();
  });
}

const STRICT = ['', 'Very lenient', 'Lenient', 'Balanced', 'Strict', 'Very strict'];

const mailState = (r) => (r.mailed_at ? `<br><span class="small muted">emailed to parent ${day(r.mailed_at)}</span>`
  : r.mail_error ? `<br><span class="small" title="${esc(r.mail_error)}">email to parent failed</span>`
  : !r.has_email ? '<br><span class="small muted">no parent email</span>' : '');

// Ended test: email every fully marked paper that hasn't gone to a parent yet, one at a time (each is an AI review + an email).
function mailAllButton(t) {
  const btn = document.getElementById('mailAll');
  const due = t.board.filter((r) => r.status === 'submitted' && r.marked && r.has_email && !r.mailed_at);
  if (!due.length) return;
  btn.hidden = false;
  btn.textContent = `Email parents (${due.length})`;
  btn.title = 'Sends each marked answer sheet that has not gone to a parent yet';
  btn.onclick = async () => {
    btn.disabled = true;
    const failed = [];
    for (const [i, r] of due.entries()) {
      btn.textContent = `Emailing ${i + 1} of ${due.length}…`;
      try { await call('POST', `attempts/${r.attempt_id}/email`); } catch (e) { failed.push(`${r.name}: ${e.message}`); }
    }
    flash = `Emailed ${plural(due.length - failed.length, 'parent')}.` + (failed.length ? `<br><span class="small">Not sent: ${failed.map(esc).join('<br>')}</span>` : '');
    render();
  };
}

async function showTest(id) {
  const g = gen;
  const t = await call('GET', `tests/${id}`);
  if (g !== gen) return; // the teacher already moved on
  const live = t.status === 'open' || t.status === 'running';
  const link = `${location.host}/${t.code}`;
  const settings = [
    `${plural(t.mcqCount, 'MCQ')} and ${plural(t.shortCount, 'written question')} from ${t.collectionList.length ? `collection ${t.collectionList.map((c) => `<a href="#collection/${c.id}">${esc(c.name)}</a>`).join(', ')}, ` : ''}${t.topics.length ? esc(t.topics.join(', ')) : 'all topics'}${t.difficulty.length ? ` (${t.difficulty.join(', ')})` : ''}`,
    t.autoAdmit ? 'students start as soon as they join' : 'students wait until you let them in',
    `auto-submit ${t.maxStrikes ? `on cheating warning ${t.maxStrikes}` : 'never'}`,
    t.mode === 'lockdown' ? '<b>lockdown app only</b>' : 'normal browser or lockdown app',
    t.seatLock && '<b>seat lock on</b>',
    t.idOnly && '<b>students log in with just their Student ID</b> (from the link)',
    t.showScore && 'students see their marks',
    t.passPct != null && `pass mark ${t.passPct}%`,
    t.shortCount && `written answers checked: <b>${STRICT[t.strictness].toLowerCase()}</b>`,
    t.emailParents ? 'marked papers are emailed to parents' : 'no emails to parents',
    !t.shuffleQuestions && 'questions in bank order',
    !t.shuffleOptions && 'options not shuffled',
  ].filter(Boolean).join(' · ');
  app.innerHTML = `
    <p><a href="#tests">← All tests</a></p>
    <div id="flash">${takeFlash()}</div>
    <section class="card">
      <div class="row between">
        <h2>${esc(t.title)} <span class="muted small">Class ${esc(t.className)} · ${t.durationMin} min each · </span>${statusTag(t.status, t.scheduledAt)}</h2>
        <div id="controls" class="actions"></div>
      </div>
      <p class="muted small">${settings}.</p>
      ${t.instructions ? `<p class="small"><b>Instructions:</b> ${esc(t.instructions)}</p>` : ''}
      ${t.pool.mcq < t.mcqCount || t.pool.short < t.shortCount ? `<p class="error small">The question bank no longer has enough questions for this test (${t.pool.mcq} MCQs, ${t.pool.short} written). Add questions or edit the test.</p>` : ''}
      <div id="bigcode"></div>
      <div id="counts" class="stats"></div>
      ${live ? `<div class="row bulk">
        <button id="admitAll" class="big go" hidden></button>
        <span class="small muted" id="admitHint"></span>
        <span class="grow"></span>
        <span class="small muted">Everyone writing:</span>
        <button class="small secondary" data-all="5">+5 min</button><button class="small secondary" data-all="10">+10 min</button>
        <button class="small secondary" data-all="-5">−5 min</button>
      </div>` : ''}
      <div id="board"></div>
    </section>
    <section class="card" id="editCard" hidden><div class="row between"><h2>Edit test</h2><button class="small secondary" type="button" id="closeEdit">Close</button></div><div id="editBox"></div></section>
    <section class="card" id="keepCard" hidden>
      <div class="row between"><h2>Save this test's questions to a collection</h2><button class="small secondary" type="button" id="closeKeep">Close</button></div>
      <p class="small muted">${t.status === 'draft' ? 'Nobody has a paper yet, so this saves every question the test can draw from.' : 'Saves every question that was on any student\'s paper.'}
        Use the collection later to give a new test the same questions.</p>
      <div id="keepBox"></div>
    </section>
    ${offlineCard(t)}`;
  wireOffline(t, id);

  const act = async (path, body) => {
    try { await call('POST', path, body); render(); } catch (e) { alert(e.message); }
  };
  const controls = document.getElementById('controls');
  const edit = '<button class="small secondary" id="editBtn">Edit</button> <button class="small secondary" id="copyBtn">Copy</button> <button class="small secondary" id="keepBtn" title="Save this test\'s questions to a collection">Save questions</button>';
  if (t.status === 'draft') {
    controls.innerHTML = `<button id="openBtn">Open now — show the code</button> ${edit} <button class="danger small" id="delBtn" data-hold="deletes this test">Delete</button>`;
    document.getElementById('openBtn').onclick = () => act(`tests/${id}/open`);
  } else if (live) {
    controls.innerHTML = `${edit} <button class="danger" id="endBtn" data-hold="submits every paper still being written and closes the test">Hold to end test</button>`;
    document.getElementById('endBtn').onclick = () => act(`tests/${id}/end`);
  } else {
    controls.innerHTML = `<a class="btn" href="/sheets?test=${t.id}" target="_blank">Answer sheets (print / PDF)</a>
      <button class="secondary" id="csvBtn">Results (Excel)</button> <button class="secondary" id="mailAll" hidden></button> ${edit}
      <button class="danger small" id="delBtn" data-hold="deletes the test and all its answers">Delete</button>`;
    document.getElementById('csvBtn').onclick = () => downloadCsv(t);
    mailAllButton(t);
  }
  const del = document.getElementById('delBtn');
  if (del) del.onclick = async () => {
    try { await call('DELETE', `tests/${id}`); flash = 'Test deleted.'; location.hash = '#tests'; } catch (e) { alert(e.message); }
  };
  document.getElementById('copyBtn').onclick = () => copyTest(id);
  document.getElementById('editBtn').onclick = async () => {
    const card = document.getElementById('editCard');
    card.hidden = false;
    let classes, qs;
    [classes, qs, cols] = await Promise.all([call('GET', 'classes'), call('GET', 'questions'), call('GET', 'collections')]);
    testForm(document.getElementById('editBox'), { classes, qs, base: t, onSaved: () => { flash = 'Test saved.'; render(); } });
    card.scrollIntoView({ behavior: 'smooth' });
  };
  document.getElementById('closeEdit').onclick = () => { document.getElementById('editCard').hidden = true; };
  document.getElementById('keepBtn').onclick = async () => {
    const card = document.getElementById('keepCard'), box = document.getElementById('keepBox');
    card.hidden = false;
    cols = await call('GET', 'collections');
    box.innerHTML = `${colPicker('kcol', { pick: 'new', suggest: t.title })} <button type="button" id="keepSave">Save questions</button><p class="error"></p>`;
    wirePicker(box, 'kcol');
    document.getElementById('keepSave').onclick = async (e) => {
      e.target.disabled = true;
      try {
        const c = await putInCollection(box, 'kcol', { testId: t.id });
        flash = `${plural(c.added, 'question')} saved to collection <a href="#collection/${c.id}">${esc(c.name)}</a>.${c.added ? '' : ' (They were already in it.)'}`;
        render();
      } catch (x) { box.querySelector('.error').textContent = x.message; e.target.disabled = false; }
    };
    card.scrollIntoView({ behavior: 'smooth' });
  };
  document.getElementById('closeKeep').onclick = () => { document.getElementById('keepCard').hidden = true; };

  const code = document.getElementById('bigcode');
  if (live) code.innerHTML = `
    <div class="bigcode" data-foil>
      <span class="eyebrow">Students: open this address and log in</span>
      <div class="link-text">${esc(link)}</div>
      <div class="sub">${t.idOnly ? 'They type only their Student ID: no secret code needed.'
        : `or go to <b>${esc(location.host)}</b> and type code <b>${t.code}</b>`}</div>
      ${t.offlinePin ? `<span class="eyebrow" style="margin:16px 0 0">Offline PCs — PIN</span><span class="pin">${t.offlinePin}</span>` : ''}
    </div>`;
  else if (t.status === 'draft' && t.scheduledAt) code.innerHTML = `<p class="note">Opens by itself at <b>${when(t.scheduledAt)}</b>.
    Students will use code <b>${t.code}</b> (<b>${esc(location.host)}/${t.code}</b>). You can give it out now, or press Open now to open it early.</p>`;

  // Each student's clock follows the server's time, not this computer's.
  let skew = t.serverNow * 1000 - Date.now();
  const left = (ends) => Math.max(0, Math.round((ends * 1000 - Date.now() - skew) / 1000));
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const tick = () => document.querySelectorAll('#board [data-ends]').forEach((el) => {
    const s = left(Number(el.dataset.ends));
    el.textContent = mmss(s);
    el.classList.toggle('low', s <= 60);
  });

  let data = t;
  const draw = () => {
    const b = data.board;
    const n = (fn) => b.filter(fn).length;
    const waiting = n((r) => r.status === 'waiting' || r.status === 'pending');
    const need = n((r) => r.status === 'pending' || r.status === 'locked');
    const cells = [['Waiting', waiting, waiting > 0], ['Writing', n((r) => r.status === 'writing' || r.status === 'locked')],
      ['Submitted', n((r) => r.status === 'submitted')], ['Need you', need, need > 0], ['Class size', b.length]];
    const box = document.getElementById('counts'); // built once, then the numbers roll when they change
    if (box.children.length !== cells.length) box.innerHTML = cells.map(([k]) => `<div><div class="k">${k}</div><div class="v"></div></div>`).join('');
    cells.forEach(([, v, hot], i) => { box.children[i].classList.toggle('hot', !!hot); ui.roll(box.children[i].lastChild, v); });
    const all = document.getElementById('admitAll');
    if (all) {
      all.hidden = !waiting;
      all.textContent = `Approve all (${waiting})`;
      document.getElementById('admitHint').textContent = waiting ? 'Lets in everyone waiting. Each student\'s own timer starts now.' : '';
    }
    const taken = (r) => (r.started_at && r.submitted_at ? `took ${Math.max(1, Math.round((r.submitted_at - r.started_at) / 60))} min` : '');
    document.getElementById('board').innerHTML = `<div class="table-wrap"><table>
      <tr><th>Roll</th><th>Name</th><th>PC</th><th>Status</th><th>Time left</th><th>Answered</th><th>Warnings</th><th>Marks</th><th></th></tr>
      ${b.map((r) => {
        const on = r.status === 'writing' || r.status === 'locked';
        return `<tr class="${r.status === 'pending' || r.status === 'locked' || r.strikes ? 'warn' : ''}">
        <td>${esc(r.roll)}</td><td>${esc(r.name)}${r.online ? ' <span class="dot" title="Online"></span>' : ''}</td>
        <td>${r.pc ? esc(r.pc) : ''}${r.seb ? ' <span class="small muted">lockdown</span>' : ''}${r.offline ? ' <span class="small muted">offline</span>' : ''}
          ${data.seatLock && r.pc && seatKey(r.pc) !== seatKey(r.seat) ? `<br><span class="small">seat is ${esc(r.seat || 'not set')}</span>` : ''}</td>
        <td>${studentStatus(r, data)}${r.flagged_at ? '<br><span class="small">someone else tried to log in as this student</span>' : ''}</td>
        <td>${on && r.ends_at ? `<span class="clock-cell" data-ends="${r.ends_at}"></span>` : r.status === 'submitted' ? `<span class="small muted">${taken(r)}</span>` : ''}</td>
        <td>${r.attempt_id ? `${r.answered}/${r.total}` : ''}</td>
        <td>${r.strikes ? `${r.strikes}<br><span class="small muted">${esc(r.last_event || '')}</span>` : ''}</td>
        <td>${r.status === 'submitted' ? `<b>${r.score}</b>/${r.max_score}${data.shortCount && !r.reviewed ? '<br><span class="small">needs marking</span>' : ''}${mailState(r)}` : ''}</td>
        <td class="actions">
          ${r.status === 'pending' || r.status === 'waiting' ? `<button class="small" data-do="approve" data-id="${r.attempt_id}">Let in</button>` : ''}
          ${r.status === 'locked' ? `<button class="small" data-do="unlock" data-id="${r.attempt_id}">Unlock</button>` : ''}
          ${on ? `<button class="small secondary" data-extra="${r.attempt_id}">+5 min</button>
            <button class="small secondary" data-do="submit" data-id="${r.attempt_id}" data-hold="takes in ${esc(r.name)}'s paper now">Submit now</button>` : ''}
          ${r.status === 'submitted' ? `<a class="btn small secondary" href="#attempt/${r.attempt_id}">${data.shortCount && !r.reviewed ? 'Mark' : 'View'}</a>
            <a class="btn small secondary" href="/sheets?test=${data.id}&attempt=${r.attempt_id}" target="_blank">Sheet</a>` : ''}
          ${live && r.attempt_id && r.status !== 'offline' ? `<button class="small danger" data-do="reset" data-id="${r.attempt_id}" data-hold="throws away ${esc(r.name)}'s paper so they can start again with a new paper and full time">Retake</button>` : ''}
        </td></tr>`;
      }).join('')}
    </table></div>`;
    tick();
  };
  draw();

  document.getElementById('board').onclick = (e) => {
    const b = e.target.closest('button[data-do], button[data-extra]');
    if (!b) return;
    if (b.dataset.extra) act(`tests/${id}/extra`, { minutes: 5, attemptId: Number(b.dataset.extra) });
    else act(`attempts/${b.dataset.id}/${b.dataset.do}`);
  };
  if (live) {
    document.getElementById('admitAll').onclick = async (e) => {
      e.target.disabled = true;
      try { const r = await call('POST', `tests/${id}/admit-all`); flash = `Let in ${plural(r.admitted, 'student')}. Each one has the full ${t.durationMin} minutes from now.`; render(); }
      catch (x) { alert(x.message); e.target.disabled = false; }
    };
    app.querySelectorAll('[data-all]').forEach((b) => b.onclick = async () => {
      try {
        const r = await call('POST', `tests/${id}/extra`, { minutes: Number(b.dataset.all) });
        document.getElementById('flash').innerHTML = `<div class="ok">${Number(b.dataset.all) > 0 ? 'Added' : 'Took off'} ${Math.abs(b.dataset.all)} minutes for ${plural(r.changed, 'student')}.</div><br>`;
        data = await call('GET', `tests/${id}`);
        draw();
      } catch (x) { alert(x.message); }
    });
    let n = 0;
    timer = setInterval(async () => {
      tick();
      if (++n % 3) return; // refresh the board every 3 seconds, clocks every second
      if (document.querySelector('#board :active')) return; // a button is being held down: don't redraw under it
      try {
        const fresh = await call('GET', `tests/${id}`);
        if (fresh.status !== data.status) return render(); // opened/ended: redraw everything
        data = fresh;
        skew = data.serverNow * 1000 - Date.now();
        draw();
      } catch {}
    }, 1000);
  } else if (t.status === 'draft' && t.scheduledAt) {
    timer = setInterval(async () => { // flip to the live board when the scheduled time comes
      try { if ((await call('GET', `tests/${id}`)).status !== 'draft') render(); } catch {}
    }, 15000);
  }
}

function downloadCsv(t) {
  // A leading = + - @ would make Excel run the cell as a formula.
  const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  const time = (s) => (s ? new Date(s * 1000).toLocaleString() : '');
  const rows = [['Test', t.title], ['Class', t.className], ['Date', day(t.startedAt || t.createdAt)], [],
    ['Roll', 'Name', 'Student ID', 'PC', 'Status', 'Marks', 'Out of', 'Percent', ...(t.passPct != null ? ['Result'] : []), 'Needs marking',
      'Started', 'Submitted', 'Minutes taken', 'Cheating warnings', 'How submitted']];
  for (const r of t.board) {
    const done = r.status === 'submitted';
    const p = done && r.max_score ? Math.round((r.score / r.max_score) * 100) : null;
    rows.push([r.roll, r.name, r.login_id, r.pc, done ? 'Submitted' : r.attempt_id ? r.status : 'Absent',
      done ? r.score : '', done ? r.max_score : '', p == null ? '' : p + '%', ...(t.passPct != null ? [p == null ? '' : p >= t.passPct ? 'Pass' : 'Fail'] : []),
      done && t.shortCount && !r.reviewed ? 'yes' : '', time(r.started_at), time(r.submitted_at),
      r.started_at && r.submitted_at ? Math.round((r.submitted_at - r.started_at) / 60) : '', r.strikes ?? '', REASON[r.submit_reason] || '']);
  }
  download(`${t.title} - ${t.className}.csv`, '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), 'text/csv');
}

// ---------- lab setup: Safe Exam Browser config + setup.bat ----------

function download(name, text, type = 'application/octet-stream') {
  const safe = name.replace(/[\\/:*?"<>|]+/g, '_').trim(); // characters Windows won't allow in a file name
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: safe });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// SEB reads plain XML plist files (SafeExamBrowser.Configuration/DataFormats/XmlParser.cs).
function plist(v) {
  if (typeof v === 'boolean') return v ? '<true/>' : '<false/>';
  if (typeof v === 'number') return `<integer>${v}</integer>`;
  if (Array.isArray(v)) return `<array>${v.map(plist).join('')}</array>`;
  if (typeof v === 'object') return `<dict>${Object.entries(v).map(([k, x]) => `\n<key>${esc(k)}</key>${plist(x)}`).join('')}\n</dict>`;
  return `<string>${esc(v)}</string>`;
}

async function sebConfig(quitPassword) {
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(quitPassword)))]
    .map((b) => b.toString(16).padStart(2, '0')).join(''); // SEB: SHA-256, lowercase hex, no salt
  const host = location.host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const settings = {
    originatorVersion: 'ClassTest',
    sebConfigPurpose: 0,                       // 0 = start an exam (1 = configure the PC)
    startURL: `${location.origin}/?pc=__PC__`, // setup.bat puts the seat number here
    quitURL: `${location.origin}/seb-quit`,    // shown to students after they submit
    quitURLConfirm: false,
    allowQuit: true,
    hashedQuitPassword: hash,
    sendBrowserExamKey: false,
    URLFilterEnable: true,
    URLFilterEnableContentFilter: false,
    URLFilterRules: [{ active: true, regex: true, action: 1, expression: `^https?://${host}([/?#]|$)` }], // 1 = allow; everything else is blocked
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${plist(settings)}\n</plist>\n`;
}

function setupBat() {
  return [
    '@echo off',
    'setlocal',
    'title LabPaper - lab PC setup',
    'cd /d "%~dp0"',
    'net session >nul 2>&1',
    'if errorlevel 1 goto :needadmin',
    'if not exist "ClassTest.seb" goto :noseb',
    'echo.',
    'echo   LabPaper - lab PC setup',
    'echo   =========================',
    'echo.',
    'set "SEAT="',
    'set /p "SEAT=Seat number of this PC (e.g. 07), or press Enter to use %COMPUTERNAME%: "',
    'if "%SEAT%"=="" set "SEAT=%COMPUTERNAME%"',
    '',
    'if exist "%ProgramFiles%\\SafeExamBrowser\\Application\\SafeExamBrowser.exe" goto :icons',
    'if exist "%ProgramFiles(x86)%\\SafeExamBrowser\\Application\\SafeExamBrowser.exe" goto :icons',
    'set "SETUP="',
    'for %%F in ("SEB_*.exe") do set "SETUP=%%~fF"',
    'if not defined SETUP goto :nosetup',
    'echo Installing Safe Exam Browser. This takes a minute or two...',
    'rem ponytail: /passive is the standard WiX installer switch (progress bar, no questions); if it misbehaves, run the SEB_...exe by hand',
    '"%SETUP%" /passive /norestart',
    '',
    ':icons',
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $s = $env:SEAT -replace '[^A-Za-z0-9_-]',''; if ($s.Length -gt 20) { $s = $s.Substring(0,20) }; if (-not $s) { $s = 'PC' }; $d = [Environment]::GetFolderPath('CommonDesktopDirectory'); Remove-Item -LiteralPath (Join-Path $d 'LabPaper.url'),(Join-Path $d 'LabPaper Lockdown.seb') -ErrorAction SilentlyContinue; $x = [IO.File]::ReadAllText((Join-Path (Get-Location) 'ClassTest.seb')).Replace('__PC__', $s); [IO.File]::WriteAllText((Join-Path $d 'LabPaper Lockdown.seb'), $x); [IO.File]::WriteAllText((Join-Path $d 'LabPaper.url'), \\"[InternetShortcut]\`r\`nURL=${location.origin}/?pc=$s\`r\`n\\"); Write-Host \\"Seat number saved: $s\\""`,
    'if errorlevel 1 goto :failed',
    'echo.',
    'echo Done! The desktop now has "LabPaper" and "LabPaper Lockdown".',
    'pause',
    'exit /b 0',
    '',
    ':needadmin',
    'echo Please right-click setup.bat and choose "Run as administrator".',
    'pause',
    'exit /b 1',
    ':noseb',
    'echo ClassTest.seb must be in the same folder as setup.bat.',
    'pause',
    'exit /b 1',
    ':nosetup',
    'echo Safe Exam Browser is not installed and no SEB_...exe installer was found in this folder.',
    'echo Download it from https://safeexambrowser.org/download_en.html and put it next to setup.bat.',
    'pause',
    'exit /b 1',
    ':failed',
    'echo Something went wrong while making the desktop icons. Take a photo of this window for your admin.',
    'pause',
    'exit /b 1',
    '',
  ].join('\r\n'); // batch files need Windows line endings
}

function showLab() {
  app.innerHTML = `${takeFlash()}
    <section class="card">
      <h2>Lab setup — lockdown app</h2>
      <p>Do this <b>once on each lab PC</b>. Afterwards every PC has two desktop icons:</p>
      <ul>
        <li><b>LabPaper</b> — opens the test site in the normal browser, tagged with the PC's seat number.</li>
        <li><b>LabPaper Lockdown</b> — opens the test in <b>Safe Exam Browser</b> (free): only the test site can open, and other apps,
          Alt+Tab and Task Manager are blocked until the student submits.</li>
      </ul>
      <h3>1. Make a USB folder with these three files</h3>
      <ol>
        <li style="margin-bottom:14px">Safe Exam Browser for Windows — the <code>SEB_…_SetupBundle.exe</code> file from the official site:
          <a href="https://safeexambrowser.org/download_en.html" target="_blank" rel="noopener">safeexambrowser.org/download</a></li>
        <li style="margin-bottom:14px">
          <form id="sebForm" class="row">
            <label>Quit password — teachers type this to close the lockdown app early
              <input name="pw" type="password" minlength="4" autocomplete="new-password" required></label>
            <button>Download ClassTest.seb</button>
          </form>
          <p class="error"></p></li>
        <li><button type="button" id="batBtn">Download setup.bat</button></li>
      </ol>
      <h3>2. On each lab PC</h3>
      <ol>
        <li>Plug in the USB, right-click <b>setup.bat</b> → <b>Run as administrator</b>.</li>
        <li>Type the seat number written on that PC (e.g. <code>07</code>) and press Enter. It shows next to the student's name on your live board.</li>
        <li><b>On the first PC only:</b> double-click <b>LabPaper Lockdown</b>, check the site opens, then close it with the quit password.</li>
      </ol>
      <h3>3. When you create a test</h3>
      <p>Choose <b>Lockdown app only</b>. Students who try a normal browser are told to use the LabPaper Lockdown icon.
        After they submit, a button closes the lockdown app — no password needed.</p>
      <p class="note small">Changed the quit password? Download a new ClassTest.seb and run setup.bat again on each PC
        (it skips installing Safe Exam Browser if it is already there).</p>
    </section>`;
  onSubmit('sebForm', async (d) => {
    download('ClassTest.seb', await sebConfig(d.pw));
    flash = 'ClassTest.seb downloaded. Keep it in the same USB folder as setup.bat.';
    render();
  });
  document.getElementById('batBtn').onclick = () => download('setup.bat', setupBat());
}

// ---------- one student's paper: review & marking ----------

async function showAttempt(id) {
  const x = await call('GET', `attempts/${id}`);
  const time = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  app.innerHTML = `
    <p><a href="#test/${x.testId}">← Back to test</a> · <a href="/sheets?test=${x.testId}&attempt=${x.attemptId}" target="_blank">Answer sheet (print / PDF)</a></p>
    ${takeFlash()}
    <section class="card">
      <h2>${esc(x.student.name)} <span class="muted small">${esc(x.student.login_id)} · ${esc(x.testTitle)}</span></h2>
      <p>Marks: <b id="total">${x.score ?? '—'}</b> / ${x.maxScore ?? '—'} · ${REASON[x.submitReason] || x.status}
        ${x.strikes ? ` · ${plural(x.strikes, 'cheating warning')}` : ''}</p>
      ${x.events.length ? `<ul class="small">${x.events.map((e) => `<li>${time(e.t)} — ${esc(e.what)}</li>`).join('')}</ul>` : ''}
    </section>
    <form id="marks">
      ${x.items.map((q, i) => `<section class="card">
        <div class="row between"><b>Q${i + 1}. <span class="muted small">${esc(q.topic)} · ${TYPE_NAME[q.type]}</span></b>
          <label style="flex:0 0 150px;margin:0">Marks (out of ${q.marks})
            <input type="number" name="${q.id}" min="0" max="${q.marks}" step="0.5" value="${q.awarded ?? ''}"></label></div>
        <p style="white-space:pre-wrap">${esc(q.text)}</p>
        ${q.type === 'mcq' ? `<ul>${q.options.map((o, k) => {
          const chosen = q.answer !== null && Number(q.answer) === k, right = Number(q.correct) === k;
          return `<li style="${chosen ? 'font-weight:700' : ''}">${String.fromCharCode(65 + k)}. ${esc(o)} ${right ? tag('Correct answer', 'go') : ''} ${chosen ? tag(right ? 'Student chose: right' : 'Student chose: wrong', right ? 'done' : 'hot') : ''}</li>`;
        }).join('')}</ul>${q.answer === null ? '<p class="muted">Not answered.</p>' : ''}`
        : `<div class="status" style="text-align:left;font-weight:400;white-space:pre-wrap">${q.answer ? esc(q.answer) : '<span class="muted">Not answered.</span>'}</div>
           ${q.correct ? `<p class="small muted">Model answer: ${esc(q.correct)}</p>` : ''}`}
      </section>`).join('')}
      ${x.status === 'submitted' ? '<p class="error"></p><button>Save marks</button>' : '<p class="note">You can mark this paper after it is submitted.</p>'}
    </form>`;
  if (x.status !== 'submitted') return;
  const mail = document.createElement('p');
  mail.className = 'small';
  const marked = x.items.every((q) => q.awarded != null);
  mail.innerHTML = !x.student.parent_email ? '<span class="muted">No parent email for this student: add one on the class page to email them this sheet.</span>'
    : `${x.mailedAt ? `Emailed to ${esc(x.student.parent_email)} on ${day(x.mailedAt)}.`
      : x.mailError ? `<span class="error">Email to ${esc(x.student.parent_email)} failed: ${esc(x.mailError)}</span>`
      : x.emailParents ? `Goes to ${esc(x.student.parent_email)} when every question has a mark and you press Save marks.`
      : 'This test does not email parents by itself.'}
      ${marked ? ` <button type="button" class="small secondary" id="mailNow">${x.mailedAt ? 'Email again' : 'Email parent now'}</button>` : ''}`;
  document.getElementById('marks').before(mail);
  const mailNow = document.getElementById('mailNow');
  if (mailNow) mailNow.onclick = async () => {
    mailNow.disabled = true;
    mailNow.textContent = 'Writing the review and sending…';
    try { await call('POST', `attempts/${id}/email`); flash = `Answer sheet emailed to ${esc(x.student.parent_email)}.`; render(); }
    catch (e) { alert(e.message); mailNow.disabled = false; mailNow.textContent = 'Email parent now'; }
  };
  if (x.items.some((q) => q.type === 'short')) {
    const bar = document.createElement('section');
    bar.className = 'card';
    bar.innerHTML = `<button type="button" id="suggest">Suggest marks for written answers (AI)</button>
      <span class="small muted">The AI fills in marks and a reason for each written answer, checking <b>${STRICT[x.strictness].toLowerCase()}</b> (change it with Edit on the test).
        Check them, change any you disagree with, then press Save marks.</span>
      <p class="error" id="suggestErr"></p>`;
    document.getElementById('marks').before(bar);
    document.getElementById('suggest').onclick = async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Reading the answers…';
      try {
        const { suggestions } = await call('POST', `attempts/${id}/suggest`);
        for (const [qid, s] of Object.entries(suggestions)) {
          const input = document.querySelector(`#marks [name="${qid}"]`);
          if (!input) continue;
          input.value = s.marks;
          input.style.background = '#fff7d6';
          const why = document.getElementById(`why${qid}`) || Object.assign(document.createElement('p'), { id: `why${qid}`, className: 'small' });
          why.textContent = `AI suggests ${s.marks}: ${s.reason}`;
          input.closest('section').append(why);
        }
        e.target.textContent = 'Suggested — check them, then Save marks';
      } catch (x2) {
        document.getElementById('suggestErr').textContent = x2.message;
        e.target.disabled = false;
        e.target.textContent = 'Suggest marks for written answers (AI)';
      }
    };
  }
  onSubmit('marks', async (d) => {
    const r = await call('POST', `attempts/${id}/marks`, { marks: d });
    flash = `Marks saved for ${esc(x.student.name)}: ${r.score}/${x.maxScore}.${r.emailing ? ` The answer sheet is on its way to ${esc(r.emailing)}.` : ''}`;
    location.hash = `#test/${x.testId}`;
  });
}
