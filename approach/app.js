/* Approach: start from a symptom or a diagnosis, read Mariam's own pages, tap what she wrote to see it and hear it. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const h = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const app = $('#app');
  const C = Object.fromEntries(AX.conds.map(c => [c.id, c]));
  const SYM = Object.fromEntries(AX.syms.map(s => [slug(s.name), s]));
  const TREES = Object.fromEntries(AX.trees.map(t => [t.id, t]));
  const BLOCKS = ['BCMH', 'CVS', 'Resp', 'Renal', 'GIT', 'MSK', 'Haem & cancer'];
  const GBLK = {BCMH: 'BCMH', CVS: 'CVS', RESP: 'Resp', RENAL: 'Renal', GIT: 'GIT', MSK: 'MSK', 'CANCER & HAEM': 'Haem & cancer', 'CLINICAL DATA GUIDES': 'Guides'};
  const symsOf = id => AX.syms.filter(s => s.conds.some(x => x.id === id));
  let sim = null;

  /* ---------- search ---------- */
  const EXTRA = {'shortness-of-breath': 'sob dyspnoea breathless', 'coughing-up-blood': 'haemoptysis', 'swollen-legs-oedema': 'oedema edema swelling',
    'collapse-or-fainting': 'syncope', 'vomiting-blood-or-black-stool': 'haematemesis melaena', 'blood-in-the-urine': 'haematuria', 'blood-in-the-stool': 'haematochezia dysentery pr bleed',
    'frothy-urine-protein-in-urine': 'proteinuria', 'passing-little-urine': 'oliguria anuria', 'tiredness-or-pallor-anaemia': 'anemia fatigue', 'difficulty-swallowing': 'dysphagia odynophagia',
    'confusion-or-drowsiness': 'altered consciousness gcs', 'low-blood-pressure-shock': 'hypotension shock'};
  const INDEX = [
    ...AX.syms.map(s => ({k: 's', id: slug(s.name), label: s.name, sub: 'Symptom', text: (s.name + ' ' + (EXTRA[slug(s.name)] || '')).toLowerCase()})),
    ...AX.conds.map(c => ({k: 'c', id: c.id, label: c.title, sub: c.block, text: (c.title + ' ' + c.alias).toLowerCase()})),
    ...AX.groups.filter(g => g.kind === 'guide').map(g => ({k: 'g', id: String(g.pages[0]), label: g.title, sub: 'Guide', text: g.title.toLowerCase()})),
    ...Object.entries(HeartSim.SCENES).map(([id, s]) => ({k: 'h', id, label: s.name, sub: 'Heart lab', text: (s.name + ' ' + s.group).toLowerCase()})),
  ];
  function find(q) {
    q = q.toLowerCase().trim(); if (!q) return [];
    const words = q.split(/\s+/);
    return INDEX.map(x => {
      let sc = 0;
      for (const w of words) { const i = x.text.indexOf(w); if (i < 0) return null; sc += i === 0 ? 3 : x.text.includes(' ' + w) ? 2 : 1; }
      return [sc + (x.text.startsWith(q) ? 3 : 0) + (x.k === 'c' ? .5 : 0), x];
    }).filter(Boolean).sort((a, b) => b[0] - a[0]).slice(0, 9).map(x => x[1]);
  }
  const hrefOf = x => x.k === 's' ? `#/s/${x.id}` : x.k === 'c' ? `#/c/${x.id}` : x.k === 'g' ? `#/g/${x.id}` : `#/heart/${x.id}`;
  (() => {
    const inp = $('#q'), box = $('#sugg'); let list = [], sel = -1;
    const close = () => { box.hidden = true; inp.setAttribute('aria-expanded', 'false'); sel = -1; };
    const render = () => {
      list = find(inp.value);
      box.innerHTML = list.length ? list.map((x, i) => `<button type="button" role="option" id="sg${i}" aria-selected="${i === sel}" data-i="${i}"><span>${h(x.label)}</span><small>${h(x.sub)}</small></button>`).join('') : `<div class="none">Nothing in your notes matches “${h(inp.value)}”.</div>`;
      box.hidden = !inp.value.trim(); inp.setAttribute('aria-expanded', String(!box.hidden));
      box.querySelectorAll('button').forEach(b => b.onmousedown = e => { e.preventDefault(); go(list[+b.dataset.i]); });
    };
    const go = x => { if (!x) return; location.hash = hrefOf(x); inp.value = ''; close(); inp.blur(); };
    inp.oninput = () => { sel = -1; render(); };
    inp.onkeydown = e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; render(); inp.setAttribute('aria-activedescendant', 'sg' + sel); }
      else if (e.key === 'Enter') { go(list[sel < 0 ? 0 : sel]); } else if (e.key === 'Escape') close();
    };
    inp.onblur = () => setTimeout(close, 120);
  })();

  /* ---------- decision tree (her trees, drawn as boxes you can tap) ---------- */
  const dx = n => n.id ? `<a class="dx" href="#/c/${n.id}">${h(n.dx)}</a>` : `<span class="dx" title="Not one of the GEMP 1 conditions in her guide">${h(n.dx)}</span>`;
  const treeHTML = t => `<div class="tree"><h3>${h(t.title)}</h3><p class="src">Mariam’s decision tree, p. ${t.page}. Presenting complaint → key discriminating feature → most likely diagnosis.</p>
    <div class="tr"><div class="root">${h(t.root)}</div><ul>${t.b.map(b => b.sub
      ? `<li class="nest"><div class="f">${h(b.f)}</div><ul>${b.sub.map(s => `<li><div class="f">${h(s.f)}</div>${dx(s)}</li>`).join('')}</ul></li>`
      : `<li><div class="f">${h(b.f)}</div>${dx(b)}</li>`).join('')}</ul></div></div>`;

  /* ---------- her pages, with tap targets ---------- */
  function pagesHTML(list, label) {
    return list.map(n => {
      const [w, ht] = AX.size[n] || [1000, 1400], hot = AX.hot[n] || [];
      return `<figure class="pg" style="aspect-ratio:${w}/${ht}"><img src="pages/${n}.webp" alt="${h(label)}, page ${n} of Mariam’s guide" loading="lazy" decoding="async" width="${w}" height="${ht}">${hot.map(([x, y, ww, hh, scene, txt]) =>
        `<button type="button" class="hot" data-scene="${scene}" style="left:${x * 100}%;top:${y * 100}%;width:${ww * 100}%;height:${hh * 100}%" title="See and hear: ${h(HeartSim.SCENES[scene].name)}" aria-label="${h(txt)}: open ${h(HeartSim.SCENES[scene].name)} in the heart lab"></button>`).join('')}<figcaption>p. ${n}</figcaption></figure>`;
    }).join('');
  }
  function wireHot(root) { root.querySelectorAll('.hot').forEach(b => b.onclick = () => openSim(b.dataset.scene)); }

  /* ---------- heart lab in a sheet over the notes ---------- */
  const sheet = document.createElement('div'); sheet.className = 'sheet'; sheet.hidden = true;
  sheet.innerHTML = `<div class="sheet-in" role="dialog" aria-modal="true" aria-label="Heart lab"><div class="sheet-top"><b>Heart lab</b><span class="muted">See it, hear it, then go back to her notes.</span><button type="button" class="btn sec" id="shClose">Back to notes</button></div><div class="sheet-body"></div></div>`;
  document.body.appendChild(sheet);
  let lastFocus = null;
  function openSim(scene) {
    lastFocus = document.activeElement; sheet.hidden = false; document.body.classList.add('noscroll');
    if (sim) sim.destroy(); sim = HeartSim.mount($('.sheet-body', sheet), scene);
    $('#shClose').focus();
  }
  function closeSim() { if (sim) { sim.destroy(); sim = null; } sheet.hidden = true; document.body.classList.remove('noscroll'); if (lastFocus) lastFocus.focus(); }
  $('#shClose', sheet).onclick = closeSim;
  sheet.onclick = e => { if (e.target === sheet) closeSim(); };
  addEventListener('keydown', e => { if (e.key === 'Escape' && !sheet.hidden) closeSim(); });

  /* ---------- views ---------- */
  function home() {
    const guides = AX.groups.filter(g => g.kind === 'guide');
    app.innerHTML = `
<section class="hero"><div class="wrap">
  <h1>Where do you start?</h1>
  <p class="lead">From what the patient tells you, or from what you think it is. Every page here is Mariam’s. Tap the highlighted words on her pages to see the heart do it and hear it.</p>
  <div class="doors">
    <a class="door" href="#symptoms"><span class="q">The patient says…</span><span class="ex">Chest pain, breathless, bloody diarrhoea, frothy urine: her decision trees, then the course conditions that fit</span><span class="go">Start from a symptom</span></a>
    <a class="door" href="#conditions"><span class="q">You think it’s…</span><span class="ex">Her pages on all ${AX.conds.length} GEMP 1 conditions, with exam questions on each</span><span class="go">Start from a diagnosis</span></a>
  </div>
  <a class="labcta" href="#/heart/nsr"><span class="beat" aria-hidden="true"></span><span><b>Heart lab</b>Watch the impulse go SA → AV → Purkinje in step with a live ECG and the heart sounds. 31 rhythms, blocks, infarcts and murmurs.</span></a>
</div></section>
<section class="block" id="symptoms"><div class="wrap"><h2>Start from a symptom</h2><p>Her decision trees for the complaint, then every course condition that presents with it, the dangerous ones first.</p>
  <div class="chips">${AX.syms.map(s => `<a class="chip" href="#/s/${slug(s.name)}">${h(s.name)}</a>`).join('')}</div></div></section>
<section class="block" id="conditions"><div class="wrap"><h2>Start from a diagnosis</h2><p>Her pages for each condition, her one-page illness script, and the EYE1 practice-paper questions on it.</p>
  <div class="idx">${BLOCKS.map(b => `<div class="grp"><h3>${b}</h3>${AX.conds.filter(c => c.block === b).map(c => `<a href="#/c/${c.id}">${h(c.title)}</a>`).join('')}</div>`).join('')}</div></div></section>
<section class="block"><div class="wrap"><h2>Her clinical data guides</h2><p>ECG atlas, chest X-ray, examination and lab guides. The ECG pages are full of things you can tap.</p>
  <div class="guides">${guides.map(g => `<a href="#/g/${g.pages[0]}">${h(g.title)}<small>p. ${g.pages[0]}${g.pages.length > 1 ? '–' + g.pages[g.pages.length - 1] : ''}</small></a>`).join('')}</div></div></section>`;
  }

  function symptom(id) {
    const s = SYM[id]; if (!s) return notFound();
    const R = new RegExp(`(${s.rx})`, 'ig');
    const mark = t => h(t).replace(R, '<mark>$1</mark>');
    const card = x => { const c = C[x.id]; return `<article class="dd"><div><h3><a href="#/c/${c.id}">${h(c.title)}</a>${x.urgent ? '<span class="urg">Can kill quickly</span>' : ''}</h3><div class="tg">${h(c.tag)}</div>${x.clues.slice(0, 2).map(t => `<blockquote>${mark(t)}</blockquote>`).join('')}</div><div class="act"><a class="btn sec" href="#/c/${c.id}">Her pages</a></div></article>`; };
    const urgent = s.conds.filter(x => x.urgent), rest = s.conds.filter(x => !x.urgent);
    app.innerHTML = `<div class="phead"><div class="wrap"><div class="crumb"><a href="#/">Approach</a> › Symptom</div><h1>${h(s.name)}</h1><p class="tagline">${s.conds.length} GEMP 1 conditions present like this. Quotes are from her notes.</p></div></div>
<div class="wrap">${s.trees.map(t => treeHTML(TREES[t])).join('')}
 <section class="ddx">${urgent.length ? `<h2>Think of these first</h2><p>They can kill quickly, so rule them out before anything else.</p>${urgent.map(card).join('')}` : ''}
 <h2>${urgent.length ? 'Then consider' : 'Consider'}</h2>${rest.map(card).join('')}</section></div>`;
  }

  function condition(id) {
    const c = C[id]; if (!c) return notFound();
    const syms = symsOf(id), heart = new Set(c.pages.flatMap(n => (AX.hot[n] || []).map(x => x[4])));
    const eye = typeof EYE1 !== 'undefined' ? EYE1.filter(k => k.cases.some(x => c.game.includes(x))) : [];
    app.innerHTML = `<div class="phead"><div class="wrap"><div class="crumb"><a href="#/">Approach</a> › <a href="#conditions">${h(c.block)}</a></div>
  <h1>${h(c.title)}</h1><p class="tagline">${h(c.tag)}</p>
  ${syms.length ? `<div class="presents"><span class="muted">Presents with:</span>${syms.map(s => `<a class="chip sm" href="#/s/${slug(s.name)}">${h(s.name)}</a>`).join('')}</div>` : ''}
 </div></div>
<div class="wrap cgrid">
 <nav class="toc" aria-label="On this page">
  <a href="#pages">Her pages (${c.pages.length})</a><a href="#script">Illness script</a>${eye.length ? `<a href="#practice">Exam practice (${eye.reduce((a, k) => a + k.qs.length, 0)})</a>` : ''}
  ${heart.size ? `<div class="tocsim"><b>Tap on her pages</b>${[...heart].map(s => `<button type="button" class="chip sm" data-scene="${s}">${h(HeartSim.SCENES[s].name)}</button>`).join('')}</div>` : ''}
  ${c.game.length ? `<a class="btn" href="../" data-play="${c.game.join(',')}">Play this patient in Ward Round</a><small class="muted">Opens the game with ${h(c.title)} already picked. Tap Begin, then Clock in.</small>` : ''}
 </nav>
 <div>
  <section id="pages" class="pages">${pagesHTML(c.pages, c.title)}</section>
  <section id="script" class="pages"><h2 class="h2">Her one-page illness script</h2>${pagesHTML([c.script], c.title + ' illness script')}</section>
  ${eye.length ? `<section id="practice"><h2 class="h2">EYE1 practice-paper questions</h2><p class="muted">Word for word from the practice papers. Tap an answer to see why.</p>${eye.map(k => `<div class="practice" data-k="${k.id}"><div class="row"><b>${h(k.title)}</b><span class="muted">Paper ${k.paper}, cluster ${k.n} · ${k.qs.length} questions</span><button type="button" class="btn" data-run="${k.id}">Start</button></div></div>`).join('')}</section>` : ''}
 </div>
</div>`;
    wireHot(app);
    app.querySelectorAll('[data-play]').forEach(a => a.onclick = () => {
      // hand the game its condition picks through the settings it already reads; nothing in the game changes
      try {
        const ids = a.dataset.play.split(','), o = JSON.parse(localStorage.getItem('wardround.opts') || '{}');
        o.picks = ids; o.cats = [...new Set(ids.map(i => AX.gameCat[i]).filter(Boolean))]; o.onlyNew = false;
        localStorage.setItem('wardround.opts', JSON.stringify(o));
      } catch (e) {}
    });
    app.querySelectorAll('.tocsim [data-scene]').forEach(b => b.onclick = () => openSim(b.dataset.scene));
    app.querySelectorAll('[data-run]').forEach(b => b.onclick = () => { const k = EYE1.find(x => x.id === b.dataset.run), box = b.closest('.practice'); box.innerHTML = '<div></div>'; Review.run(box.firstChild, k, k.qs, {noFocus: true}); });
  }

  function guide(first) {
    const g = AX.groups.find(x => x.pages[0] === +first) || AX.groups.find(x => x.pages.includes(+first)); if (!g) return notFound();
    const gs = AX.groups.filter(x => x.kind === 'guide'), i = gs.indexOf(g);
    app.innerHTML = `<div class="phead"><div class="wrap"><div class="crumb"><a href="#/">Approach</a> › Clinical data guides</div><h1>${h(g.title)}</h1><p class="tagline">Mariam’s pages. Tap the highlighted words to see and hear them.</p></div></div>
<div class="wrap"><section class="pages solo">${pagesHTML(g.pages, g.title)}</section>
<div class="gnav">${i > 0 ? `<a class="btn sec" href="#/g/${gs[i - 1].pages[0]}">‹ ${h(gs[i - 1].title)}</a>` : '<span></span>'}${i < gs.length - 1 ? `<a class="btn sec" href="#/g/${gs[i + 1].pages[0]}">${h(gs[i + 1].title)} ›</a>` : ''}</div></div>`;
    wireHot(app);
  }

  function heartPage(scene) {
    app.innerHTML = `<div class="phead slim"><div class="wrap"><div class="crumb"><a href="#/">Approach</a> › Heart lab</div><h1>Heart lab</h1><p class="tagline">Pick a rhythm, block, infarct or murmur. Tap Next phase to stop at each step, or turn the sound on and listen along.</p></div></div><div class="wrap"><div id="labHost"></div><p class="muted credit">The ECG and sounds are generated from the textbook timing of each event (PR, QRS, QT, S1 at the start of systole, S2 at the end of the T wave), so they always line up. Ask your clinical skills tutor to let you hear the real thing on a patient too.</p></div>`;
    sim = HeartSim.mount($('#labHost'), scene, {onScene: id => history.replaceState(null, '', '#/heart/' + id)});
  }
  function notFound() { app.innerHTML = `<div class="wrap" style="padding:40px 0"><h1>Not found</h1><p><a href="#/">Back to the start</a></p></div>`; }

  function route() {
    if (sim && !sheet.hidden) closeSim();
    if (sim) { sim.destroy(); sim = null; }
    const m = location.hash.match(/^#\/(s|c|g|heart)\/([^/?]+)/);
    if (!m) { if (!/^#(symptoms|conditions)$/.test(location.hash)) { home(); scrollTo(0, 0); } else { if (!$('.hero')) home(); const el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); } return; }
    ({s: symptom, c: condition, g: guide, heart: heartPage})[m[1]](decodeURIComponent(m[2]));
    scrollTo(0, 0); app.focus({preventScroll: true});
    document.title = (($('h1', app) || {}).textContent || 'Approach') + ' · Approach · Ward Round';
  }
  addEventListener('hashchange', route);
  route();
})();
