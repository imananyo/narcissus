(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---------- Mobile menu ---------- */
  const burger = $('.burger'), menu = $('.mobile-menu');
  burger.addEventListener('click', () => {
    const open = menu.hidden; menu.hidden = !open; burger.setAttribute('aria-expanded', open);
  });
  $$('.mobile-menu a').forEach(a => a.addEventListener('click', () => { menu.hidden = true; burger.setAttribute('aria-expanded', false); }));

  /* ---------- Canvas helper ---------- */
  function fitCanvas(c) {
    const dpr = Math.min(devicePixelRatio || 1, 2), r = c.getBoundingClientRect();
    c.width = r.width * dpr; c.height = r.height * dpr;
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: r.width, h: r.height };
  }
  const GLYPHS = '+#@*0x:-=%'.split('');
  const bez = (p0, p1, p2, p3, t) => {
    const u = 1 - t;
    return [u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0],
            u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1]];
  };

  /* ---------- Hero: data streams flowing through the card ---------- */
  const hero = $('.hero'), flow = $('#flow'), card = $('.hero-card');
  let H = {};
  function buildHero() {
    const { ctx, w, h } = fitCanvas(flow);
    const hr = hero.getBoundingClientRect(), cr = card.getBoundingClientRect();
    const cx0 = cr.left - hr.left, cx1 = cr.right - hr.left, cy0 = cr.top - hr.top, cy1 = cr.bottom - hr.top;
    const paths = [];
    const N = w < 700 ? 10 : 18;
    for (let i = 0; i < N; i++) {             // ambient input rays (left)
      const sy = (i + .5) / N * h * 1.4 - h * .2;
      const ey = cy0 + 30 + (i / (N - 1)) * (cy1 - cy0 - 60);
      paths.push({ side: 'l', pts: [[-40, sy], [cx0 * .45, sy], [cx0 * .7, ey], [cx0, ey]], speed: .0016 + Math.random() * .0012, hue: i % 3 });
    }
    for (let i = 0; i < N; i++) {             // ambient output rays (right)
      const sy = (i + .5) / N * h * 1.4 - h * .2;
      const ey = cy0 + 30 + (i / (N - 1)) * (cy1 - cy0 - 60);
      paths.push({ side: 'r', pts: [[cx1, ey], [cx1 + (w - cx1) * .3, ey], [cx1 + (w - cx1) * .55, sy], [w + 40, sy]], speed: .0016 + Math.random() * .0012, hue: 3 + (i % 2) });
    }
    const wires = $$('.tile', hero).map(t => {         // tile wires (elbow connectors)
      const r = t.getBoundingClientRect(), x = r.left - hr.left + r.width / 2, y = r.top - hr.top + r.height / 2;
      const left = t.dataset.side === 'l';
      const ey = Math.max(cy0 + 20, Math.min(cy1 - 20, y));
      return { x, y, ex: left ? cx0 : cx1, ey, left };
    });
    const parts = [];
    paths.forEach((p, pi) => { for (let k = 0; k < 9; k++) parts.push({ p: pi, t: Math.random(), g: GLYPHS[(Math.random() * GLYPHS.length) | 0] }); });
    H = { ctx, w, h, paths, wires, parts };
  }
  const HUES = ['rgba(31,111,92,', 'rgba(120,108,200,', 'rgba(70,140,120,', 'rgba(200,150,30,', 'rgba(31,111,92,'];
  function drawHero() {
    const { ctx, w, h, paths, wires, parts } = H; if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    paths.forEach(p => {
      ctx.beginPath(); ctx.moveTo(...p.pts[0]); ctx.bezierCurveTo(...p.pts[1], ...p.pts[2], ...p.pts[3]);
      ctx.strokeStyle = HUES[p.hue] + '.12)'; ctx.lineWidth = 6; ctx.stroke();
    });
    ctx.lineWidth = 1;
    wires.forEach(wr => {
      const mx = wr.left ? wr.x + (wr.ex - wr.x) * .55 : wr.x - (wr.x - wr.ex) * .55;
      ctx.beginPath(); ctx.moveTo(wr.x, wr.y); ctx.lineTo(mx, wr.y); ctx.lineTo(mx, wr.ey); ctx.lineTo(wr.ex, wr.ey);
      ctx.strokeStyle = 'rgba(31,111,92,.55)'; ctx.stroke();
      ctx.fillStyle = '#1f6f5c'; ctx.fillRect(wr.ex - 2.5, wr.ey - 2.5, 5, 5);
    });
    ctx.font = '600 11px "JetBrains Mono", monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    parts.forEach(pt => {
      const p = paths[pt.p];
      if (!reduce) { pt.t += p.speed; if (pt.t > 1) { pt.t = 0; pt.g = GLYPHS[(Math.random() * GLYPHS.length) | 0]; } }
      const [x, y] = bez(...p.pts, pt.t);
      const fade = p.side === 'l' ? Math.min(1, pt.t * 4) : Math.min(1, (1 - pt.t) * 4);
      ctx.fillStyle = HUES[p.hue] + (0.85 * fade).toFixed(2) + ')';
      ctx.fillText(pt.g, x, y);
    });
  }

  /* ---------- Promo + CTA: glyph fields ---------- */
  function glyphField(canvas, opts) {
    let st = {};
    const build = () => {
      const { ctx, w, h } = fitCanvas(canvas);
      const cols = Math.ceil(w / opts.step), rows = Math.ceil(h / opts.step);
      st = { ctx, w, h, cols, rows, t: 0 };
    };
    const draw = () => {
      const { ctx, w, h, cols, rows } = st; if (!ctx) return;
      if (!reduce) st.t += .012;
      ctx.clearRect(0, 0, w, h);
      ctx.font = `500 ${opts.size}px "JetBrains Mono", monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        const x = i * opts.step + opts.step / 2, y = j * opts.step + opts.step / 2;
        const v = Math.sin(i * .21 + st.t * 2) + Math.cos(j * .33 - st.t) + Math.sin((i + j) * .08 + st.t);
        if (v < opts.threshold) continue;
        const a = Math.min(1, (v - opts.threshold) / 1.5);
        ctx.fillStyle = opts.color(a, i / cols);
        ctx.fillText(GLYPHS[(i * 7 + j * 3) % GLYPHS.length], x, y);
      }
    };
    return { build, draw };
  }
  const promo = glyphField($('#promoCanvas'), { step: 14, size: 10, threshold: .4, color: (a, f) => f < .6 ? `rgba(31,111,92,${a * .55})` : `rgba(190,140,20,${a * .55})` });
  const cta = glyphField($('#ctaCanvas'), { step: 22, size: 12, threshold: 1.1, color: a => `rgba(227,178,45,${a * .4})` });

  /* ---------- Animation loop (only while visible) ---------- */
  const visible = new Map();
  const io = new IntersectionObserver(es => es.forEach(e => visible.set(e.target, e.isIntersecting)));
  [hero, $('#promoCanvas'), $('#ctaCanvas')].forEach(el => io.observe(el));
  function buildAll() { buildHero(); promo.build(); cta.build(); }
  function loop() {
    if (visible.get(hero)) drawHero();
    if (visible.get($('#promoCanvas'))) promo.draw();
    if (visible.get($('#ctaCanvas'))) cta.draw();
    if (!reduce) requestAnimationFrame(loop);
  }
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { buildAll(); if (reduce) { drawHero(); promo.draw(); cta.draw(); } }, 150); });
  const start = () => { buildAll(); if (reduce) { drawHero(); promo.draw(); cta.draw(); } else loop(); };
  (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(start);

  /* ---------- Evals chart ---------- */
  const CASES = [
    { bar: .90, set: '1,240 Qs', rows: [['Keyword search', .71], ['Vector only', .84], ['Hybrid', .89], ['Hybrid + rerank', .93], ['Agentic RAG', .95], ['Fine-tuned 8B + RAG', .91]], pick: 3,
      note: 'Agentic RAG scored highest, but hybrid + rerank cleared the bar at a third of the latency — so that is what shipped.' },
    { bar: .88, set: '860 claims', rows: [['Single prompt', .62], ['Prompt chain', .78], ['Tool-using agent', .90], ['Agent + human review', .96], ['Fine-tuned 8B agent', .89]], pick: 3,
      note: 'Claims above the payout threshold route to a reviewer; everything else is handled end to end by the agent.' },
    { bar: .92, set: '410 contracts', rows: [['Frontier model, long context', .90], ['Clause-level RAG', .93], ['RAG + playbook rules', .96], ['Open-weight 70B + RAG', .92]], pick: 2,
      note: 'Your negotiation playbook is enforced as rules over retrieved clauses — every flag links to the source text.' },
    { bar: .85, set: '3,100 tickets', rows: [['FAQ bot', .58], ['RAG over KB', .82], ['RAG + action tools', .88], ['Distilled 3B + tools', .87]], pick: 3,
      note: 'A distilled small model cleared the bar at 1/9th the cost of the frontier baseline — running inside your network.' }
  ];
  const chart = $('#evalsChart');
  function renderCase(i) {
    const c = CASES[i], min = .5, max = 1, pct = v => ((v - min) / (max - min)) * 100;
    chart.innerHTML = c.rows.map((r, k) => `
      <div class="bar-row ${r[1] >= c.bar ? 'pass' : ''} ${k === c.pick ? 'pick' : ''}">
        <span class="name">${r[0]}</span><div class="bar-track"><div class="bar-fill" data-w="${pct(r[1])}"></div></div><span class="val">${r[1].toFixed(2)}</span>
      </div>`).join('') + `<div class="bar-line"><span>Your bar ${c.bar.toFixed(2)}</span></div>`;
    $('#evBar').textContent = c.bar.toFixed(2); $('#evSet').textContent = c.set;
    $('#evPick').textContent = c.rows[c.pick][0]; $('#evNote').textContent = c.note;
    requestAnimationFrame(() => {
      $$('.bar-fill', chart).forEach(b => b.style.width = b.dataset.w + '%');
      const track = $('.bar-track', chart), cr = chart.getBoundingClientRect(), tr = track.getBoundingClientRect();
      $('.bar-line', chart).style.left = (tr.left - cr.left + tr.width * pct(c.bar) / 100) + 'px';
    });
  }
  $$('.evals-ctl button').forEach(b => b.addEventListener('click', () => {
    $$('.evals-ctl button').forEach(x => x.setAttribute('aria-selected', x === b)); renderCase(+b.dataset.case);
  }));
  addEventListener('resize', () => renderCase(+$('.evals-ctl [aria-selected=true]').dataset.case));

  /* ---------- Platform graph ---------- */
  const svg = $('#graph'), NS = 'http://www.w3.org/2000/svg';
  const el = (n, a, p = svg) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); p.appendChild(e); return e; };
  const TABS = [
    { center: 'GW', caption: 'One gateway · 30+ models · swap without rebuilding',
      nodes: [['GPT', 'dark'], ['CLD', 'dark'], ['GEM', 'dark'], ['LLM', ''], ['QWN', ''], ['MST', ''], ['FT-8B', 'green'], ['EMB', '']] },
    { center: 'ACL', caption: 'Row- and document-level permissions applied at retrieval time',
      nodes: [['SSO', 'dark'], ['PII', 'green'], ['DLP', ''], ['AUD', 'dark'], ['RBAC', ''], ['KMS', ''], ['LOG', 'green']] },
    { center: 'VPC', caption: 'Deploy to AWS · Azure · GCP · on-prem · sovereign regions',
      nodes: [['AWS', 'dark'], ['AZR', 'dark'], ['GCP', 'dark'], ['K8S', 'green'], ['ON-PREM', ''], ['EU', ''], ['IN', ''], ['US', '']] },
    { center: 'SLA', caption: 'p95 latency · 99.9% uptime · quality floor — monitored 24/7',
      nodes: [['p95', 'green'], ['99.9', 'dark'], ['EVAL', ''], ['DRIFT', ''], ['COST', 'dark'], ['PAGE', ''], ['RCA', '']] }
  ];
  function renderGraph(i) {
    const t = TABS[i]; svg.innerHTML = '';
    const cx = 300, cy = 210;
    for (let k = 0; k < 520; k++) {           // dotted halo
      const a = Math.random() * Math.PI * 2, r = 40 + Math.sqrt(Math.random()) * 170;
      el('circle', { class: 'dot', cx: cx + Math.cos(a) * r * 1.3, cy: cy + Math.sin(a) * r, r: 1.4 });
    }
    [90, 160].forEach(r => el('ellipse', { class: 'ring', cx, cy, rx: r * 1.3, ry: r }));
    const pos = t.nodes.map((n, k) => {
      const a = -Math.PI / 2 + k / t.nodes.length * Math.PI * 2, r = k % 2 ? 100 : 165;
      return [cx + Math.cos(a) * r * 1.3, cy + Math.sin(a) * r];
    });
    pos.forEach(([x, y], k) => el('line', { class: 'edge' + (t.nodes[k][1] === 'green' || k % 3 === 0 ? ' hot' : ''), x1: cx, y1: cy, x2: x, y2: y }));
    pos.forEach(([x, y], k) => { const n = t.nodes[(k + 1) % t.nodes.length]; if (k % 2) el('line', { class: 'edge', x1: x, y1: y, x2: pos[(k + 1) % pos.length][0], y2: pos[(k + 1) % pos.length][1] }); });
    const node = (x, y, label, cls, big) => {
      const g = el('g', { class: 'node ' + cls }); const w = big ? 64 : Math.max(40, label.length * 8 + 14), h = big ? 64 : 30;
      el('rect', { x: x - w / 2, y: y - h / 2, width: w, height: h }, g); el('text', { x, y }, g).textContent = label;
    };
    pos.forEach(([x, y], k) => node(x, y, t.nodes[k][0], t.nodes[k][1]));
    node(cx, cy, t.center, 'green', true);
    $('#platCaption').textContent = t.caption;
  }
  $$('.plat-tabs button').forEach(b => b.addEventListener('click', () => {
    $$('.plat-tabs button').forEach(x => x.setAttribute('aria-selected', x === b)); renderGraph(+b.dataset.tab);
  }));
  renderGraph(0);
  let autoTab = !reduce && setInterval(() => {
    const bs = $$('.plat-tabs button'), cur = bs.findIndex(b => b.getAttribute('aria-selected') === 'true');
    bs[(cur + 1) % bs.length].click();
  }, 6000);
  $('.plat-tabs').addEventListener('click', e => { if (e.isTrusted && autoTab) { clearInterval(autoTab); autoTab = null; } });

  /* ---------- Step chart ---------- */
  (function steps() {
    const s = $('#stepChart'); const g = (n, a) => el(n, a, s);
    [60, 120, 180, 240].forEach(y => g('line', { class: 'grid', x1: 0, x2: 1000, y1: y, y2: y }));
    const step = 'M0 260 H250 V200 H500 V130 H750 V60 H1000';
    g('path', { class: 'area', d: step + ' V300 H0 Z' });
    g('path', { class: 'stepline', d: step });
    let d = 'M0 280'; for (let x = 0; x <= 1000; x += 20) d += ` L${x} ${280 - Math.pow(x / 1000, 1.6) * 230 + Math.sin(x / 37) * 6}`;
    g('path', { class: 'traffic', d });
    [[125, 'DISCOVERY'], [375, 'PILOT'], [625, 'PRODUCTION'], [875, 'SCALE']].forEach(([x, t], i) => {
      const lbl = g('text', { x, y: 30, 'text-anchor': 'middle', fill: '#68685b', 'font-family': 'JetBrains Mono', 'font-size': 12 }); lbl.textContent = t;
    });
  })();

  /* ---------- Reveal + counters ---------- */
  const countUp = n => {
    const target = +n.dataset.count, dec = +(n.dataset.dec || 0), suf = n.dataset.suffix || '';
    if (reduce) { n.textContent = target.toFixed(dec) + suf; return; }
    const t0 = performance.now();
    const tick = now => { const p = Math.min(1, (now - t0) / 1400), e = 1 - Math.pow(1 - p, 3); n.textContent = (target * e).toFixed(dec) + suf; if (p < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  };
  const ro = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    e.target.classList.add('in'); ro.unobserve(e.target);
    $$('[data-count]', e.target).forEach(countUp);
    if (e.target.classList.contains('evals')) renderCase(0);
  }), { threshold: .15 });
  $$('.reveal').forEach(r => ro.observe(r));
  $$('.metrics-inner > div').forEach(d => { if (!d.classList.contains('reveal')) ro.observe(d); });

  /* ---------- Work filter ---------- */
  $$('.work-filter button').forEach(b => b.addEventListener('click', () => {
    $$('.work-filter button').forEach(x => x.setAttribute('aria-selected', x === b));
    $$('.case').forEach(c => { c.hidden = b.dataset.work !== 'all' && c.dataset.case !== b.dataset.work; if (!c.hidden) c.classList.add('in'); });
  }));

  /* ---------- Demo form → /api/demo ---------- */
  const form = $('#demoForm'), done = $('#formDone'), errBox = $('.form-err', form), shownAt = Date.now();
  const clearErrors = () => { $$('.field-err', form).forEach(x => x.remove()); $$('.invalid', form).forEach(x => x.classList.remove('invalid')); errBox.hidden = true; };
  const fieldError = (name, msg) => {
    const input = form.elements[name]; if (!input || !input.closest) return;
    input.classList.add('invalid');
    const s = document.createElement('span'); s.className = 'field-err'; s.textContent = msg; input.closest('label').appendChild(s);
  };
  form.addEventListener('submit', async e => {
    e.preventDefault(); clearErrors();
    const data = Object.fromEntries(new FormData(form));
    const errs = {};
    if ((data.name || '').trim().length < 2) errs.name = 'Please enter your name.';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test((data.email || '').trim())) errs.email = 'Please enter a valid work email.';
    if ((data.company || '').trim().length < 2) errs.company = 'Please enter your company.';
    if (data.contactPref === 'whatsapp' && (data.phone || '').replace(/\D/g, '').length < 8) errs.phone = 'Add a WhatsApp number with country code.';
    if (Object.keys(errs).length) { Object.entries(errs).forEach(([k, v]) => fieldError(k, v)); $('.invalid', form).focus(); return; }

    const btn = $('button[type=submit]', form); btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = await fetch('/api/demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, elapsed: Date.now() - shownAt }) });
      const out = await r.json().catch(() => ({}));
      if (r.ok && out.ok) {
        const wa = $('#waLink');
        if (out.whatsapp) { wa.href = out.whatsapp; wa.hidden = false; } else wa.hidden = true;
        form.reset(); form.hidden = true; done.hidden = false; done.focus();
      } else if (out.errors) {
        Object.entries(out.errors).forEach(([k, v]) => fieldError(k, v));
      } else {
        errBox.textContent = out.error || 'Something went wrong. Please try again.'; errBox.hidden = false;
      }
    } catch {
      errBox.textContent = 'Could not reach the server. Please check your connection and try again.'; errBox.hidden = false;
    } finally { btn.disabled = false; btn.textContent = 'Book a demo →'; }
  });
  $('#bookAnother').addEventListener('click', () => { done.hidden = true; form.hidden = false; $('#waLink').hidden = true; form.elements.name.focus(); });
})();
