// Shared UI pieces. Pages write plain HTML; this file upgrades it, including tables that redraw later:
//   <input type="number" data-knob="min,max,step" data-label="Minutes">  detent knob that drives the input
//   <button data-hold="what happens">Hold to delete</button>               a click only goes through after a hold
//   <input type="file">                                                     magnetic drop zone
//   <div data-foil>…</div>                                                  iridescent foil card
//   <div data-deck></div>                                                   a deck of cards that keeps shuffling
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

  // ---------- sound: a few ms of decaying noise sounds like a sprung ball dropping into a notch ----------
  let ctx = null, clickBuf = null, stopBuf = null, lastClick = 0;
  const audio = () => {
    if (!window.AudioContext) return null;
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  };
  const noise = (c, dur, decay) => {
    const b = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-(i / c.sampleRate) / decay);
    return b;
  };
  function click(kind, pitch = 1) {
    const c = audio();
    if (!c) return;
    const now = c.currentTime;
    if (kind === 'detent' && now - lastClick < 0.016) return; // spinning fast should purr, not clip
    lastClick = now;
    clickBuf ??= noise(c, 0.018, 0.0016);
    stopBuf ??= noise(c, 0.05, 0.006);
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = kind === 'detent' ? clickBuf : stopBuf;
    src.playbackRate.value = kind === 'detent' ? 0.9 + pitch * 0.2 : 1;
    f.type = 'bandpass'; f.frequency.value = kind === 'detent' ? 3400 : 900; f.Q.value = kind === 'detent' ? 1.4 : 0.9;
    g.gain.value = kind === 'detent' ? 0.5 : 0.75;
    src.connect(f).connect(g).connect(c.destination);
    src.start(now);
  }
  const buzz = (ms) => navigator.vibrate?.(ms);

  // ---------- detent knob ----------
  const HALF = 135, GIVE = 7, SLACK = 36;
  function knob(input) {
    const [min, max, step] = input.dataset.knob.split(',').map(Number);
    const size = Number(input.dataset.size) || 70, bezel = size * 1.3;
    const count = Math.max(1, Math.round((max - min) / step)), stepAngle = (HALF * 2) / count;
    const angleOf = (i) => -HALF + (i / count) * HALF * 2;
    const indexOf = (v) => clamp(Math.round((v - min) / step), 0, count);

    const field = el('div', 'knob-field');
    const k = el('div', 'knob');
    Object.assign(k, { tabIndex: 0 });
    k.setAttribute('role', 'slider');
    const name = input.dataset.label || input.closest('label')?.firstChild?.textContent.trim() || input.name;
    k.setAttribute('aria-label', name);
    k.addEventListener('click', (e) => e.preventDefault()); // inside a <label>, a click would hand focus to the number box
    k.setAttribute('aria-valuemin', min); k.setAttribute('aria-valuemax', max);
    k.style.width = k.style.height = `${bezel}px`;
    const ring = el('div', 'bezel');
    // LEDs: small knobs get one per detent or fewer, so they never crowd.
    const ledR = (size + bezel) / 4, ledSize = Math.max(2.5, size * 0.032);
    const fits = Math.min(24, (ledR * HALF * 2 * Math.PI / 180) / (ledSize * 3.2));
    const ledCount = count <= fits ? count * Math.max(1, Math.round(fits / count)) + 1 : Math.round(fits) + 1;
    const unit = count / (ledCount - 1);
    const leds = [];
    for (let j = 0; j < ledCount; j++) {
      const a = (angleOf(j * unit) * Math.PI) / 180, led = el('span', 'led', '<i></i>');
      Object.assign(led.style, { width: `${ledSize}px`, height: `${ledSize}px`,
        left: `${(bezel / 2 + Math.sin(a) * ledR - ledSize / 2).toFixed(2)}px`, top: `${(bezel / 2 - Math.cos(a) * ledR - ledSize / 2).toFixed(2)}px` });
      ring.append(led); leds.push(led);
    }
    const body = el('div', 'body', '<div class="cap"></div>');
    body.style.width = body.style.height = `${size}px`;
    const turn = el('div', 'turn', '<div class="pointer"></div>');
    body.append(turn);
    k.append(ring, body);
    const label = el('div', 'knob-label');
    label.textContent = input.dataset.label || '';
    input.before(field);
    field.append(k, input, label);
    input.setAttribute('aria-label', name);
    if (!label.textContent) label.remove();

    let cur = indexOf(Number(input.value) || min), from = 0, drag = null;
    const rotate = (deg, how) => {
      turn.style.transition = how === 'settle' && !reduce.matches ? 'transform .38s cubic-bezier(.34,1.56,.64,1)' : how || 'none';
      turn.style.transform = `rotate(${deg}deg)`;
    };
    const paint = () => {
      leds.forEach((led, j) => {
        const pos = j * unit, on = pos <= cur + 1e-6;
        led.classList.toggle('on', on);
        led.classList.toggle('head', on && cur > 0 && Math.abs(pos - cur) < unit / 2 + 1e-6);
        led.firstChild.style.transitionDelay = reduce.matches ? '0s' : `${Math.min(0.45, (Math.abs(pos - from) / unit) * 0.022)}s`;
      });
      k.setAttribute('aria-valuenow', min + cur * step);
      k.setAttribute('aria-valuetext', `${min + cur * step}${input.dataset.suffix || ''}`);
    };
    const commit = (i, feedback) => {
      if (feedback) { click(feedback, i / count); buzz(feedback === 'detent' ? 4 : 12); }
      if (i === cur) return;
      from = cur; cur = i;
      input.value = Number((min + i * step).toFixed(6));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      paint();
    };
    const stepBy = (d) => {
      const i = clamp(cur + d, 0, count);
      if (i === cur) { // bump into the end stop and bounce back
        click('stop');
        const s = angleOf(i);
        rotate(s + Math.sign(d) * 4, 'transform .08s ease-out');
        setTimeout(() => rotate(s, 'settle'), 90);
        return;
      }
      commit(i, 'detent');
      rotate(angleOf(i), 'settle');
    };
    // The hand turns smoothly; the knob hangs on to its notch, then falls into the next one.
    const applyRaw = (raw) => {
      if (raw < -HALF || raw > HALF) {
        const stop = raw < -HALF ? -HALF : HALF, over = raw - stop;
        rotate(stop + Math.sign(over) * GIVE * (1 - Math.exp(-Math.abs(over) / GIVE)));
        const si = raw < -HALF ? 0 : count;
        if (si !== cur) commit(si, 'detent');
        return;
      }
      const near = Math.round((raw + HALF) / stepAngle), centre = angleOf(near), off = (raw - centre) / (stepAngle / 2);
      rotate(centre + Math.sign(off) * Math.abs(off) ** 2.2 * (stepAngle / 2));
      if (near !== cur) commit(near, 'detent');
    };
    k.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = k.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      k.setPointerCapture(e.pointerId);
      k.focus({ preventScroll: true });
      drag = { cx, cy, id: e.pointerId, last: (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI, raw: angleOf(cur) };
      k.classList.add('pressed');
      audio();
    });
    k.addEventListener('pointermove', (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.cx, dy = e.clientY - drag.cy;
      if (Math.hypot(dx, dy) < size * 0.12) return; // too near the axle: the angle swings wildly
      const a = (Math.atan2(dy, dx) * 180) / Math.PI, delta = ((((a - drag.last + 180) % 360) + 360) % 360) - 180;
      const wasPast = Math.abs(drag.raw) > HALF;
      drag.last = a;
      drag.raw = clamp(drag.raw + delta, -HALF - SLACK, HALF + SLACK);
      if (!wasPast && Math.abs(drag.raw) > HALF) click('stop');
      applyRaw(drag.raw);
    });
    const end = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      drag = null;
      k.classList.remove('pressed');
      rotate(angleOf(cur), 'settle');
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => k.addEventListener(t, end));
    k.addEventListener('keydown', (e) => {
      const big = Math.max(1, Math.round(count / 5));
      const d = { ArrowDown: -1, ArrowLeft: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -big, PageUp: big }[e.key];
      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        const t = e.key === 'Home' ? 0 : count;
        if (t !== cur) { commit(t, 'detent'); rotate(angleOf(t), 'settle'); }
      } else if (d) { e.preventDefault(); stepBy(d); }
    });
    let acc = 0; // trackpads send many tiny deltas: spend them one detent at a time
    k.addEventListener('wheel', (e) => {
      e.preventDefault();
      acc += (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? -e.deltaY : e.deltaX) * (e.deltaMode === 1 ? 40 : 1);
      while (Math.abs(acc) >= 40) { const s = Math.sign(acc); acc -= s * 40; stepBy(s); }
    }, { passive: false });
    // Typing a number moves the knob too.
    input.addEventListener('input', () => {
      const v = Number(input.value);
      if (input.value === '' || Number.isNaN(v) || indexOf(v) === cur) return;
      from = cur; cur = indexOf(v); paint(); rotate(angleOf(cur), 'settle');
    });
    from = 0;
    paint();
    rotate(angleOf(0));
    requestAnimationFrame(() => rotate(angleOf(cur), 'settle')); // powers up: LEDs sweep on, pointer swings to its value
  }

  // ---------- hold to confirm ----------
  let tip = null;
  function nudge(btn, text) {
    tip ??= document.body.appendChild(el('div', 'hold-tip'));
    const r = btn.getBoundingClientRect();
    tip.textContent = text;
    Object.assign(tip.style, { position: 'fixed', zIndex: 50, left: `${Math.max(8, r.left + r.width / 2)}px`, top: `${r.top - 8}px`,
      transform: 'translate(-50%, -100%)', padding: '6px 10px', background: '#010419', color: '#fff', font: '500 12px var(--mono)',
      border: '1px solid rgb(255 255 255 / .25)', pointerEvents: 'none', opacity: '1', transition: 'opacity .3s' });
    clearTimeout(tip.t);
    tip.t = setTimeout(() => { tip.style.opacity = '0'; }, 1600);
    if (!reduce.matches) btn.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(0)' }], { duration: 220 });
  }
  function hold(btn) {
    const ms = Number(btn.dataset.holdMs) || 1100;
    btn.classList.add('hold');
    btn.type = 'button';
    const fill = el('span', 'hold-fill');
    fill.setAttribute('aria-hidden', 'true');
    fill.innerHTML = btn.innerHTML;
    btn.append(fill);
    if (btn.dataset.hold) btn.title = `Hold to confirm: ${btn.dataset.hold}`;
    btn.setAttribute('aria-description', `Press and hold to confirm. ${btn.dataset.hold || ''}`);
    let timer = null, holding = false, pass = false, doneAt = 0, keyboard = false;
    const show = (on, how) => { fill.style.transition = how; fill.style.clipPath = on ? 'inset(0 0 0 0)' : 'inset(0 100% 0 0)'; };
    const done = () => {
      holding = false; doneAt = Date.now();
      btn.classList.add('done');
      buzz(15);
      pass = true; btn.click(); pass = false;
      setTimeout(() => { btn.classList.remove('done'); show(false, 'none'); }, 1400);
    };
    const start = (kb) => {
      if (btn.disabled || holding || btn.classList.contains('done')) return;
      holding = true; keyboard = kb;
      show(true, reduce.matches ? 'none' : `clip-path ${ms}ms linear`);
      timer = setTimeout(done, ms);
    };
    const cancel = () => {
      if (!holding) return;
      holding = false; clearTimeout(timer);
      show(false, 'clip-path .18s cubic-bezier(.23,1,.32,1)');
      if (!keyboard) nudge(btn, 'Keep holding to confirm');
    };
    btn.addEventListener('click', (e) => { // only a finished hold gets through to the page's own handler
      if (pass) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (Date.now() - doneAt > 800 && !holding) nudge(btn, 'Press and hold');
    }, true);
    btn.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      try { btn.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      start(false);
    });
    btn.addEventListener('pointermove', (e) => {
      if (!holding) return;
      const r = btn.getBoundingClientRect(), p = 8;
      if (e.clientX < r.left - p || e.clientX > r.right + p || e.clientY < r.top - p || e.clientY > r.bottom + p) cancel();
    });
    ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach((t) => btn.addEventListener(t, cancel));
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) start(true); } });
    btn.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cancel(); } });
  }

  // ---------- magnetic drop zone ----------
  const zones = new Set();
  const fmtBytes = (b) => { if (!b) return '0 B'; const u = ['B', 'KB', 'MB', 'GB'], i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), 3), v = b / 1024 ** i; return `${v >= 10 || !i ? v.toFixed(0) : Number(v.toFixed(1))} ${u[i]}`; };
  const accepts = (file, accept) => !accept.trim() || accept.split(',').map((r) => r.trim().toLowerCase()).some((r) =>
    r.startsWith('.') ? file.name.toLowerCase().endsWith(r) : r.endsWith('/*') ? file.type.startsWith(r.slice(0, -1)) : file.type === r);
  const isFileDrag = (dt) => !!dt && [...dt.types].includes('Files');
  function drop(input) {
    const max = Number(input.dataset.maxSize) || 5 * 1024 * 1024;
    const zone = el('div', 'drop', `<span class="glow" aria-hidden="true"></span><span class="icon" aria-hidden="true">⇪</span>
      <span class="t">Drop a file here</span><span class="s">or click to browse · up to ${fmtBytes(max)}</span><span class="derr" aria-live="polite"></span>`);
    input.before(zone);
    zone.append(input);
    const [glow, , t, s, err] = zone.children;
    const idle = () => { t.textContent = input.multiple ? 'Drop files here' : 'Drop a file here'; s.textContent = `or click to browse · up to ${fmtBytes(max)}`; };
    idle();
    const reset = () => { zone.classList.remove('near', 'over'); zone.style.transform = ''; };
    zone.reset = reset;
    zone.magnet = (e) => {
      const r = zone.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const dist = Math.hypot(Math.max(Math.abs(e.clientX - cx) - r.width / 2, 0), Math.max(Math.abs(e.clientY - cy) - r.height / 2, 0));
      const over = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      const near = Math.max(0, 1 - dist / 180);
      if (!near) return reset();
      const dx = e.clientX - cx, dy = e.clientY - cy, d = Math.max(Math.hypot(dx, dy), 1), off = over ? 0 : near * 10;
      if (!reduce.matches) {
        zone.style.transform = `translate3d(${(dx / d) * off}px, ${(dy / d) * off}px, 0) scale(${over ? 1.025 : 1.01})`;
        glow.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      }
      zone.classList.add('near');
      zone.classList.toggle('over', over);
      t.textContent = over ? 'Let go to add it' : 'Bring it closer';
    };
    // Check type and size before the page's own handler sees the file.
    zone.addEventListener('change', (e) => {
      reset();
      const files = [...input.files];
      const bad = files.find((f) => !accepts(f, input.accept || '')), big = files.find((f) => f.size > max);
      err.textContent = bad ? `${bad.name} can't be used here. Choose a ${input.accept.split(',').join(' or ')} file.` : big ? `${big.name} is larger than ${fmtBytes(max)}.` : '';
      if (bad || big) { input.value = ''; e.stopPropagation(); idle(); return; }
      if (!files.length) return idle();
      t.textContent = files.length === 1 ? `✓ ${files[0].name}` : `✓ ${files.length} files ready`;
      s.textContent = files.length === 1 ? fmtBytes(files[0].size) : files.map((f) => f.name).slice(0, 3).join(', ') + (files.length > 3 ? '…' : '');
    }, true);
    input.form?.addEventListener('reset', () => setTimeout(idle));
    zones.add(zone);
  }
  addEventListener('dragover', (e) => {
    if (!isFileDrag(e.dataTransfer)) return;
    let inZone = false;
    for (const z of zones) { if (!z.isConnected) { zones.delete(z); continue; } z.magnet(e); inZone ||= z.contains(e.target); }
    if (!inZone && zones.size) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } // a near miss must not open the file in the tab
  });
  addEventListener('drop', (e) => { if (isFileDrag(e.dataTransfer) && ![...zones].some((z) => z.contains(e.target)) && zones.size) e.preventDefault(); zones.forEach((z) => z.reset()); });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) zones.forEach((z) => z.reset()); });

  // ---------- iridescent foil ----------
  const foils = new Set();
  let frame = null, px = 0.5, py = 0.5;
  const paintFoils = () => {
    frame = null;
    for (const f of foils) {
      if (!f.isConnected) { foils.delete(f); continue; }
      const r = f.getBoundingClientRect();
      const sp = clamp((innerHeight - r.top) / (innerHeight + r.height), 0, 1);
      const x = clamp((px - r.left) / (r.width || 1), 0.08, 0.92), y = clamp((py - r.top) / (r.height || 1), 0.08, 0.92);
      const set = (k, v) => f.style.setProperty(k, v);
      set('--foil-shift', `${((sp * 0.82 + (x - 0.5) * 0.18) * 100).toFixed(2)}%`);
      set('--foil-y-shift', `${((sp * 0.28 + (y - 0.5) * 0.12) * 100).toFixed(2)}%`);
      set('--glare-x', `${(x * 100).toFixed(1)}%`); set('--glare-y', `${(y * 100).toFixed(1)}%`);
      set('--pointer-x', `${(x * 100).toFixed(1)}%`); set('--pointer-y', `${(y * 100).toFixed(1)}%`);
      set('--shine-angle', `${(105 + sp * 80 + (x - 0.5) * 28).toFixed(1)}deg`);
      set('--shine-opacity', (0.56 + Math.abs(x - 0.5) * 0.24 + sp * 0.12).toFixed(3));
    }
  };
  const queueFoil = () => { frame ??= requestAnimationFrame(paintFoils); };
  addEventListener('pointermove', (e) => { if (foils.size) { px = e.clientX; py = e.clientY; queueFoil(); } }, { passive: true });
  addEventListener('scroll', () => foils.size && queueFoil(), { passive: true });
  function foil(box) {
    box.classList.add('foil');
    const content = el('div', 'f-content');
    content.append(...box.childNodes);
    box.append(el('span', 'f-layer f-foil'), el('span', 'f-layer f-film'), el('span', 'f-layer f-pearl'), content, el('span', 'f-layer f-shine'), el('span', 'f-layer f-glare'));
    [...box.querySelectorAll('.f-layer')].forEach((l) => l.setAttribute('aria-hidden', 'true'));
    const r = box.getBoundingClientRect();
    px = r.left + r.width * 0.3; py = r.top + r.height * 0.3;
    foils.add(box);
    queueFoil();
  }

  // ---------- playing cards ----------
  const SUIT = {
    clubs: 'M12 2a4.1 4.1 0 0 0-4.1 4.1c0 .93.31 1.79.83 2.48a4.1 4.1 0 1 0 2.9 7.33c-.28 2.2-1.02 3.72-2.43 5.09h5.6c-1.41-1.37-2.15-2.89-2.43-5.09a4.1 4.1 0 1 0 2.9-7.33c.52-.69.83-1.55.83-2.48A4.1 4.1 0 0 0 12 2Z',
    diamonds: 'M12 1.5 19.3 12 12 22.5 4.7 12Z',
    hearts: 'M12 21.4C6.1 15.9 2.6 12.4 2.6 8.6a4.85 4.85 0 0 1 4.85-4.85c1.8 0 3.5.87 4.55 2.33a5.63 5.63 0 0 1 4.55-2.33A4.85 4.85 0 0 1 21.4 8.6c0 3.8-3.5 7.3-9.4 12.8Z',
    spades: 'M12 1.8C6.9 7.2 3.6 10.3 3.6 13.6a4.35 4.35 0 0 0 7.1 3.36c-.3 1.9-1 3.26-2.35 4.54h7.3c-1.35-1.28-2.05-2.64-2.35-4.54a4.35 4.35 0 0 0 7.1-3.36c0-3.3-3.3-6.4-8.4-11.8Z',
  };
  const L = 0, C = 50, R = 100;
  const PIPS = { // [x, y, upside down?]
    2: [[C, 0], [C, 100, 1]], 3: [[C, 0], [C, 50], [C, 100, 1]], 4: [[L, 0], [R, 0], [L, 100, 1], [R, 100, 1]],
    5: [[L, 0], [R, 0], [C, 50], [L, 100, 1], [R, 100, 1]], 6: [[L, 0], [R, 0], [L, 50], [R, 50], [L, 100, 1], [R, 100, 1]],
    7: [[L, 0], [R, 0], [C, 25], [L, 50], [R, 50], [L, 100, 1], [R, 100, 1]],
    8: [[L, 0], [R, 0], [C, 25], [L, 50], [R, 50], [C, 75, 1], [L, 100, 1], [R, 100, 1]],
    9: [[L, 0], [R, 0], [L, 33.3], [R, 33.3], [C, 50], [L, 66.7, 1], [R, 66.7, 1], [L, 100, 1], [R, 100, 1]],
    10: [[L, 0], [R, 0], [C, 16.7], [L, 33.3], [R, 33.3], [L, 66.7, 1], [R, 66.7, 1], [C, 83.3, 1], [L, 100, 1], [R, 100, 1]],
  };
  const svg = (suit) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${SUIT[suit]}"/></svg>`;
  function face(rank, suit) {
    const corner = (flip) => `<div class="corner${flip ? ' flip' : ''}"><b>${rank}</b>${svg(suit)}</div>`;
    const middle = rank === 'A' ? `<div class="ace">${svg(suit)}</div>`
      : `<div class="pips">${PIPS[rank].map(([x, y, d]) => `<span class="${d ? 'down' : ''}" style="left:${x}%;top:${y}%">${svg(suit)}</span>`).join('')}</div>`;
    return `<div class="face">${corner()}${corner(1)}${middle}</div>`;
  }
  function deck(box) {
    const n = 5, cards = [];
    for (let i = 0; i < n; i++) { const c = el('div', 'pcard', '<div class="back"></div>'); box.append(c); cards.push(c); }
    const ranks = ['A', 2, 3, 4, 5, 6, 7, 8, 9, 10], suits = Object.keys(SUIT);
    let order = cards.slice(), tick = 0;
    const lay = (spread) => order.forEach((c, i) => {
      const k = i - (n - 1) / 2;
      c.style.zIndex = i;
      c.style.transform = `translateX(${k * (spread ? 26 : 2)}px) translateY(${Math.abs(k) * (spread ? 6 : 1)}px) rotate(${k * (spread ? 7 : 1.2)}deg)`;
    });
    lay(true);
    if (reduce.matches) return;
    const timer = setInterval(() => {
      if (!box.isConnected) return clearInterval(timer);
      tick++;
      const top = order[n - 1];
      if (tick % 3 === 0) { // deal the top card face up for a moment
        const suit = suits[Math.floor(Math.random() * 4)];
        top.className = `pcard${suit === 'hearts' || suit === 'diamonds' ? ' red' : ''}`;
        top.innerHTML = face(ranks[Math.floor(Math.random() * ranks.length)], suit);
        top.style.transform = 'translateY(-14px) rotate(0deg) scale(1.06)';
        return;
      }
      top.className = 'pcard';
      top.innerHTML = '<div class="back"></div>';
      if (tick % 3 === 1) { lay(false); return; }       // square the deck…
      order = [order[n - 1], ...order.slice(0, n - 1)];  // …move the top card to the bottom…
      lay(true);                                         // …and fan out again
    }, 1100);
  }

  // ---------- numbers that roll when they change ----------
  function roll(node, value) {
    const v = String(value);
    if (node.textContent === v) return;
    const first = node.textContent === '';
    node.textContent = v;
    if (!first && !reduce.matches) node.animate([{ transform: 'translateY(45%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.16,1,.3,1)' });
  }

  // ---------- ASCII black hole behind everything (frames made by scripts/ascii-bg.mjs) ----------
  function asciiBg() {
    // ponytail: the student page runs on old lab PCs during a test, so it skips the 1.7 MB animation entirely
    if (document.body.classList.contains('student')) return;
    const pre = el('pre', 'ascii-bg');
    pre.setAttribute('aria-hidden', 'true');
    document.body.prepend(pre);
    fetch('/bg.txt').then((r) => (r.ok ? r.text() : Promise.reject())).then((txt) => {
      const lines = txt.split('\n'), [cols, rows, fps] = lines.shift().split(' ').map(Number), frames = [];
      for (let i = 0; i + rows <= lines.length; i += rows) frames.push(lines.slice(i, i + rows).join('\n'));
      pre.style.setProperty('--w', cols * 0.6); // mono cell ≈ 0.6em wide, 1em tall
      pre.style.setProperty('--h', rows);
      pre.textContent = frames[0];
      requestAnimationFrame(() => pre.classList.add('on'));
      if (reduce.matches) return; // one still frame
      let shown = 0, clock = 0, last = performance.now();
      const step = (now) => { // the clock stops while a student writes; rAF itself sleeps in background tabs
        if (!document.body.classList.contains('writing')) clock += Math.min(now - last, 100);
        last = now;
        const f = Math.floor(clock * fps / 1000) % frames.length;
        if (f !== shown) pre.textContent = frames[shown = f];
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }).catch(() => pre.remove());
  }

  // ---------- upgrade whatever appears on the page ----------
  const upgrade = (root) => {
    const all = (sel) => [...(root.matches?.(sel) ? [root] : []), ...root.querySelectorAll(sel)];
    all('input[data-knob]:not([data-ui])').forEach((x) => { x.dataset.ui = 1; knob(x); });
    all('button[data-hold]:not([data-ui])').forEach((x) => { x.dataset.ui = 1; hold(x); });
    all('input[type=file]:not([data-ui])').forEach((x) => { x.dataset.ui = 1; drop(x); });
    all('[data-foil]:not([data-ui])').forEach((x) => { x.dataset.ui = 1; foil(x); });
    all('[data-deck]:not([data-ui])').forEach((x) => { x.dataset.ui = 1; deck(x); });
  };
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) upgrade(n); })
    .observe(document.documentElement, { childList: true, subtree: true });
  const start = () => { upgrade(document.body); asciiBg(); };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
  window.ui = { roll };
})();
