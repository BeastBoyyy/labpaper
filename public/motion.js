// Motion layer (GSAP). Purely decorative: if GSAP fails to load, or the user asks for reduced motion,
// nothing here runs and the site looks and works exactly as before. Nothing is ever hidden by CSS alone.
(() => {
  const g = window.gsap;
  if (!g || !window.ScrollTrigger || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  g.registerPlugin(ScrollTrigger, SplitText);
  document.documentElement.classList.add('motion'); // CSS hands the entrance animations over to us
  const ST = ScrollTrigger;
  const writing = () => document.body.classList.contains('writing');
  const fine = matchMedia('(pointer: fine)').matches;

  // ---------- when to animate ----------
  // New content animates only when the user caused it (click, submit, page change, or the fetch that followed).
  // Timer refreshes (live board, class page) redraw silently, so nothing twitches every few seconds.
  let until = performance.now() + 2500, pending = 0;
  const poke = (ms = 1500) => { until = Math.max(until, performance.now() + ms); };
  const fresh = () => pending > 0 || performance.now() < until;
  for (const t of ['click', 'submit', 'hashchange', 'popstate']) addEventListener(t, () => poke(), true);
  const realFetch = window.fetch;
  window.fetch = function (...a) {
    const p = realFetch.apply(window, a);
    if (fresh()) { pending++; const done = () => { pending--; poke(900); }; p.then(done, done); }
    return p;
  };

  // ---------- entrances ----------
  const SEL = '.card, .stats > *, tbody > tr, details.folder, .ok, .lockup, .folder-tools';
  const LIVE = '#board, #counts'; // redrawn every few seconds: never animated
  const FROM = {
    card: { y: 34, opacity: 0, duration: 1 },
    stat: { y: 18, opacity: 0, scale: .94, duration: .8 },
    row: { opacity: 0, duration: .6, ease: 'power2.out' },
    folder: { x: -18, opacity: 0, duration: .7 },
    ok: { x: -24, opacity: 0, duration: .7, ease: 'back.out(1.6)' },
    other: { y: 16, opacity: 0, duration: .7 },
  };
  const kind = (el) => el.matches('.card') ? 'card' : el.matches('.stats > *') ? 'stat' : el.tagName === 'TR' ? 'row'
    : el.matches('details.folder') ? 'folder' : el.matches('.ok') ? 'ok' : 'other';
  const kidsOf = (card) => [...card.children].filter((k) => !k.matches('button, .btn, script, style, input[type=hidden]') && !k.matches(SEL)
    && !/absolute|fixed/.test(getComputedStyle(k).position)).slice(0, 12);

  function countUp(el) {
    const m = /^(\d{1,6})(%?)$/.exec(el.textContent.trim());
    if (!m || +m[1] < 2) return;
    const o = { n: 0 };
    g.to(o, { n: +m[1], duration: 1.4, ease: 'power3.out', onUpdate: () => { el.textContent = Math.round(o.n) + m[2]; } });
  }

  function reveal(items) {
    const step = Math.min(.07, .9 / items.length);
    const tl = g.timeline({ defaults: { ease: 'expo.out', clearProps: 'transform,opacity' } });
    items.forEach((el, i) => {
      const k = kind(el), at = i * step;
      tl.from(el, FROM[k], at);
      if (k === 'card' && !writing()) {
        const kids = kidsOf(el);
        if (kids.length) tl.from(kids, { y: 14, opacity: 0, duration: .75, stagger: .045 }, at + .1);
        const logo = el.querySelector('.lockup img');
        if (logo) tl.from(logo, { scale: 0, rotate: -140, duration: 1.1, ease: 'back.out(2.2)' }, at + .15);
      }
      if (k === 'stat') { const v = el.querySelector('.v'); if (v) countUp(v); }
    });
  }

  // Elements already on screen animate now; ones further down wait until they scroll in.
  function enter(items) {
    // inside a closed folder: left alone, the folder animates its contents when it opens
    items = items.filter((el) => !el.parentElement.closest('details:not([open])') && (!writing() || el.matches('.card.paper')));
    if (!items.length) return;
    const now = [], later = [];
    for (const el of items) (el.getBoundingClientRect().top < innerHeight ? now : later).push(el);
    if (now.length) reveal(now);
    const below = later.slice(0, 80); // ponytail: long tables only animate their first 80 off-screen rows
    if (!below.length || writing()) return;
    g.set(below, { opacity: 0 });
    // end 'max': jumping straight to the bottom (End key, scrollbar drag) still counts as having come in
    for (const el of below) ST.create({ trigger: el, start: 'top bottom', end: 'max', onEnter: (s) => { s.kill(); arrive(el); } });
  }
  let arrived = [];
  function arrive(el) { // one staggered group per frame
    if (arrived.push(el) > 1) return;
    requestAnimationFrame(() => { const els = arrived; arrived = []; g.set(els, { clearProps: 'opacity' }); reveal(els); });
  }

  // ---------- messages ----------
  function message(el) {
    if (!el.textContent.trim()) return;
    if (el.matches('.error')) g.fromTo(el, { x: 0 }, { keyframes: { x: [-9, 8, -6, 4, -2, 0] }, duration: .5, ease: 'none', clearProps: 'transform' });
    else g.from(el, FROM.ok);
  }

  // ---------- big page title: letters rise in, ripple on hover ----------
  let lastTitle = '';
  function title(box) {
    const b = box?.querySelector('b');
    if (!b || b.textContent === lastTitle) return;
    lastTitle = b.textContent;
    const split = SplitText.create(b, { type: 'words,chars' });
    g.from(split.chars, { yPercent: 70, opacity: 0, rotate: 10, duration: 1.2, ease: 'expo.out', stagger: .028,
      onComplete: () => split.revert() }); // back to plain text: normal kerning and line breaks
    const n = box.querySelector('span');
    if (n) g.from(n, { x: -14, opacity: 0, duration: .9, ease: 'expo.out', clearProps: 'transform,opacity' });
  }

  // ---------- teacher tabs: a pill that slides to the active tab ----------
  const pills = new WeakMap();
  const sized = new ResizeObserver((list) => { for (const e of list) pills.get(e.target.closest('nav.tabs'))?.(true); });
  function pill(nav) {
    if (pills.has(nav)) return;
    const p = document.createElement('i');
    p.className = 'tab-pill';
    nav.prepend(p);
    nav.classList.add('pilled'); // only now does CSS drop the active tab's own white background
    let first = true;
    const move = (jump) => {
      if (jump) first = true;
      const a = nav.querySelector('a.active');
      if (!a || !a.offsetWidth) return g.to(p, { opacity: 0, duration: .2 });
      g.to(p, { x: a.offsetLeft, y: a.offsetTop, width: a.offsetWidth, height: a.offsetHeight, opacity: 1,
        duration: first ? 0 : .6, ease: 'expo.out', overwrite: true });
      // narrow screens: the tab row scrolls sideways, so bring the active tab into the middle
      if (nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: a.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2, behavior: first ? 'instant' : 'smooth' });
      first = false;
    };
    pills.set(nav, move);
    sized.observe(nav);
    nav.querySelectorAll('a').forEach((a) => sized.observe(a));
    move();
  }
  document.querySelectorAll('nav.tabs').forEach(pill);
  document.fonts?.ready.then(() => document.querySelectorAll('nav.tabs').forEach((n) => pills.get(n)?.(true)));

  // ---------- teacher top bar ----------
  const bar = document.getElementById('bar');
  function barIn() {
    g.from(bar, { yPercent: -110, duration: .9, ease: 'expo.out', clearProps: 'transform' });
    g.from(bar.querySelectorAll('.brand, .tabs a, .bar > :not(.tabs):not(.brand):not(.scroll-progress)'), { y: -12, opacity: 0, duration: .7, ease: 'expo.out', stagger: .035, delay: .15, clearProps: 'transform,opacity' });
  }
  if (bar) ST.create({ start: 12, end: 'max', onToggle: (s) => bar.classList.toggle('scrolled', s.isActive) });

  // ---------- scroll: progress line, title drifts away (the ASCII background stays put) ----------
  const prog = document.createElement('div');
  prog.className = 'scroll-progress';
  (bar || document.body).append(prog); // on the teacher pages it runs along the bottom edge of the top bar
  g.fromTo(prog, { scaleX: 0 }, { scaleX: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: .3 } });
  const pt = document.querySelector('.page-title');
  if (pt) g.to(pt, { yPercent: -35, opacity: .15, ease: 'none', scrollTrigger: { start: 0, end: 420, scrub: .6 } });

  // ---------- buttons lean toward the pointer ----------
  // Uses the CSS translate property (via --mx/--my), so the existing press transform still works.
  if (fine) {
    const MAG = 'button:not(.link):not(.small):not(.hold):not(:disabled), .btn:not(.small)';
    let mag = null;
    const letGo = (b) => g.to(b, { '--mx': '0px', '--my': '0px', duration: .8, ease: 'elastic.out(1, .4)', overwrite: true });
    addEventListener('pointermove', (e) => {
      let b = writing() ? null : e.target.closest?.(MAG);
      if (b?.closest('table')) b = null;
      if (mag && mag !== b) letGo(mag);
      mag = b;
      if (!b) return;
      const r = b.getBoundingClientRect();
      g.to(b, { '--mx': `${(e.clientX - r.left - r.width / 2) * .16}px`, '--my': `${(e.clientY - r.top - r.height / 2) * .28}px`, duration: .35, ease: 'power3.out', overwrite: true });
    }, { passive: true });
    const off = () => { if (mag) letGo(mag); mag = null; };
    document.addEventListener('pointerleave', off);
    addEventListener('scroll', off, { passive: true });
  }

  // ---------- details open and close smoothly ----------
  const folding = new Set(); // running open/close tweens
  // Any other click (e.g. "Open all") first finishes them, so a half-closed folder can't close after it.
  // A click anywhere (another summary, "Open all", the same summary again) first finishes running ones,
  // so a half-closed folder can never close after something else opened it.
  document.addEventListener('click', () => { for (const t of [...folding]) t.progress(1); }, true);
  document.addEventListener('click', (e) => {
    const s = e.target.closest?.('summary');
    const d = s?.parentElement;
    if (e.defaultPrevented || !d || d.tagName !== 'DETAILS' || writing()) return;
    if (e.target !== s && e.target.closest('a, button, input, select, textarea, label')) return;
    e.preventDefault();
    let t;
    const done = () => { folding.delete(t); g.set(d, { clearProps: 'height,overflow' }); ST.refresh(); };
    if (d.open) {
      const from = d.offsetHeight;
      d.open = false; const to = d.offsetHeight; d.open = true; // closed height, measured before any paint
      t = g.fromTo(d, { height: from, overflow: 'hidden' }, { height: to, duration: .45, ease: 'power3.inOut',
        onComplete: () => { d.open = false; done(); } });
      folding.add(t);
    } else {
      const from = d.offsetHeight;
      d.open = true;
      t = g.fromTo(d, { height: from, overflow: 'hidden' }, { height: d.offsetHeight, duration: .6, ease: 'expo.out', onComplete: done });
      folding.add(t);
      const kids = [...d.children].filter((k) => k !== s).slice(0, 12);
      g.from(kids, { y: 10, opacity: 0, duration: .5, ease: 'power3.out', stagger: .04, clearProps: 'transform,opacity' });
    }
  });

  // ---------- student page: step list ----------
  const steps = document.getElementById('steps');
  if (steps) g.from([...steps.children, document.getElementById('fact')], { x: -14, opacity: 0, duration: .8, ease: 'expo.out', stagger: .06, delay: .2, clearProps: 'transform,opacity' });

  // ---------- watch the page for new content ----------
  const sig = (el) => el.className + '|' + el.textContent; // same text after a redraw = nothing new to show
  let added = [], gone = new Set(), queued = false, refreshT;
  function flush() {
    queued = false;
    const list = added, old = gone;
    added = []; gone = new Set();
    const seen = new Set(), items = [];
    let quiet = true; // only the live board changed: no layout work needed
    for (const root of list) {
      if (!root.isConnected) continue;
      if (!root.closest(LIVE)) quiet = false;
      for (const n of [root, ...root.querySelectorAll('nav.tabs')]) if (n.matches('nav.tabs')) pill(n);
      for (const el of [root, ...root.querySelectorAll(SEL)]) {
        if (!el.matches(SEL) || seen.has(el) || el.closest(LIVE) || old.has(sig(el))) continue;
        seen.add(el); items.push(el);
      }
      if (root.matches('.page-title, .page-title *')) title(root.closest('.page-title'));
    }
    items.sort((a, b) => a.compareDocumentPosition(b) & 2 ? 1 : -1);
    if (fresh()) enter(items);
    if (quiet) return;
    clearTimeout(refreshT);
    refreshT = setTimeout(() => { ST.getAll().forEach((t) => t.trigger && !t.trigger.isConnected && t.kill()); ST.refresh(); }, 250);
  }
  new MutationObserver((muts) => {
    for (const m of muts) {
      const t = m.target;
      if (m.type === 'attributes') {
        if (t === bar && m.attributeName === 'hidden' && !bar.hidden) barIn();
        else if (t.matches('.tabs a')) pills.get(t.closest('nav.tabs'))?.();
        else if (t.parentElement === steps && t.className === 'on') g.from(t, { x: 10, duration: .6, ease: 'back.out(2)', clearProps: 'transform' });
        continue;
      }
      if (t.nodeType === 1 && t.matches('.error, .ok') && fresh()) message(t);
      for (const n of m.removedNodes) if (n.nodeType === 1) for (const el of [n, ...n.querySelectorAll(SEL)]) if (el.matches(SEL)) gone.add(sig(el));
      for (const n of m.addedNodes) if (n.nodeType === 1) added.push(n);
    }
    if (added.length && !queued) { queued = true; requestAnimationFrame(flush); }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });

  // first paint: whatever is already there
  title(document.querySelector('.page-title'));
  enter([...document.querySelectorAll(SEL)].filter((el) => !el.closest(LIVE)));
})();
