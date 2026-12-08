// Handouts tab: interactive puzzles on players' screens. The DM builds a puzzle, shows it to everyone (or one player),
// watches the attempts live, gives hints, and gets a cheer when the party solves it.
{
  const { esc, $, store } = TT;
  const { TYPES, SETS, SET_NAMES, fresh, act, view, render } = TT.pz;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };

  const key = () => 'tt.puzzles.' + TT.campaigns.current().id;
  let list = [], sel = null;
  let live = null;   // { id, to, st, log: [] }
  const load = () => { list = store.get(key(), []); sel = null; };
  const save = () => store.set(key(), list);
  const get = id => list.find(p => p.id === id);
  const blank = type => ({
    id: uid(), type, title: TYPES[type], prompt: '', success: '', hintsShown: [],
    answers: type === 'riddle' ? ['shadow'] : undefined,
    dials: type === 'lock' ? [{ set: 'digits' }, { set: 'digits' }, { set: 'digits' }] : undefined,
    code: type === 'lock' ? [1, 2, 3] : undefined,
    items: type === 'order' ? ['First', 'Second', 'Third', 'Fourth'] : undefined,
    size: type === 'lights' ? 3 : undefined, scramble: type === 'lights' ? 4 : undefined,
  });

  // ---------- running a puzzle ----------
  const targets = () => { const ps = TT.dm.players(); return !live ? [] : live.to === 'all' ? TT.dm.everyone() : ps.filter(p => p.c.peer === live.to); };
  function broadcast() { if (!live) return; const p = get(live.id); if (!p) return; const v = view(p, live.st); targets().forEach(pl => TT.dm.send(pl, { t: 'pz', v })); renderLive(); }
  function showPz(id, to) {
    const p = get(id); if (!p) return;
    if (live && live.id !== id) end(true);
    if (!live || live.id !== id) { p.hintsShown = []; live = { id, to, st: fresh(p), log: [] }; save(); }
    else live.to = to;
    broadcast();
    toast(`Showing “${p.title}” to ${to === 'all' ? 'everyone' : TT.dm.players().find(x => x.c.peer === to)?.name || 'one player'}`);
  }
  function end(quiet) {
    if (!live) return;
    TT.dm.broadcast({ t: 'pz.end' });
    live = null; renderLive(); renderList();
    if (!quiet) toast('Puzzle closed on players’ screens');
  }
  function solved(p, who) {
    TT.dm.moment('magic');
    toast(`✨ ${who} solved “${p.title}”`);
    if (TT.rec?.active?.()) TT.rec.mark('highlight', 'Puzzle solved: ' + p.title, { auto: true });
  }
  TT.dm.on('data:pz.act', (pl, d) => {
    if (!live || d.id !== live.id) return;
    if (live.to !== 'all' && pl.c.peer !== live.to) return;
    const p = get(live.id); if (!p) return;
    const was = live.st.solved;
    const note = act(p, live.st, d.a, pl.name);
    if (note) live.log.unshift(note);
    broadcast();
    if (!was && live.st.solved) solved(p, pl.name);
  });
  TT.dm.on('join', pl => { if (live && live.to === 'all') { const p = get(live.id); if (p) setTimeout(() => TT.dm.send(pl, { t: 'pz', v: view(p, live.st) }), 600); } });

  // ---------- editor ----------
  function renderList() {
    $('#pzList').innerHTML = list.map(p => `<button class="item${p.id === sel ? ' active' : ''}" data-pz="${esc(p.id)}"><span>${esc(p.title)}</span><span class="muted small">${esc(TYPES[p.type])}${live?.id === p.id ? ' · <span class="ember">live</span>' : ''}</span></button>`).join('') || '<div class="empty">No puzzles yet. Pick a kind below to make one.</div>';
  }
  function renderEditor() {
    const p = get(sel);
    $('#pzEd').hidden = !p;
    if (!p) return;
    $('#pzTitle').value = p.title; $('#pzPrompt').value = p.prompt || ''; $('#pzSuccess').value = p.success || '';
    let f = '';
    if (p.type === 'riddle') f = `<label class="small muted">Accepted answers, separated by commas <input data-f="answers" type="text" value="${esc(p.answers.join(', '))}" maxlength="300"></label><p class="muted small" style="margin:0">Case, “a/the” and plurals don’t matter, and the answer can be inside a sentence (“is it a shadow?”).</p>`;
    if (p.type === 'lock') f = `<div class="pz-ed-dials">${p.dials.map((d, i) => `<div class="pz-ed-dial"><select data-dset="${i}" aria-label="Dial ${i + 1} symbols">${Object.entries(SET_NAMES).map(([k, n]) => `<option value="${k}"${k === d.set ? ' selected' : ''}>${n}</option>`).join('')}</select><select data-dcode="${i}" aria-label="Dial ${i + 1} answer">${SETS[d.set].map((s, j) => `<option value="${j}"${j === p.code[i] ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select><input data-dlbl="${i}" type="text" value="${esc(d.label || '')}" placeholder="Label (optional)" maxlength="20"></div>`).join('')}</div>
      <div class="hstack"><button class="small" data-dadd ${p.dials.length >= 6 ? 'disabled' : ''}>+ Dial</button><button class="small ghost" data-ddel ${p.dials.length <= 1 ? 'disabled' : ''}>− Dial</button><span class="muted small">The second menu on each dial is the answer.</span></div>`;
    if (p.type === 'order') f = `<label class="small muted">Items in the right order, one per line <textarea data-f="items" rows="5" maxlength="800">${esc(p.items.join('\n'))}</textarea></label><p class="muted small" style="margin:0">Players get them shuffled and move them into order.</p>`;
    if (p.type === 'lights') f = `<div class="hstack"><label class="small muted">Grid <select data-f="size">${[3, 4, 5].map(n => `<option value="${n}"${n === p.size ? ' selected' : ''}>${n} × ${n}</option>`).join('')}</select></label><label class="small muted">Difficulty <select data-f="scramble">${[[3, 'Easy'], [5, 'Medium'], [9, 'Hard']].map(([n, l]) => `<option value="${n}"${n === p.scramble ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>`;
    $('#pzFields').innerHTML = f;
    $('#pzShow').textContent = live?.id === p.id ? 'Update on players’ screens' : 'Show to players';
    renderLive();
  }
  function renderLive() {
    const p = live && get(live.id);
    $('#pzLive').hidden = !p || live.id !== sel;
    $('#pzEnd').disabled = !live;
    if (!p || live.id !== sel) return;
    render($('#pzLiveView'), view(p, live.st), null, { dm: true });
    $('#pzLog').innerHTML = live.log.slice(0, 12).map(l => `<li>${esc(l)}</li>`).join('');
    const ans = p.type === 'riddle' ? 'Answer: ' + p.answers.join(' / ') : p.type === 'lock' ? 'Code: ' + p.code.map((c, i) => SETS[p.dials[i].set][c]).join(' ') : p.type === 'order' ? 'Order: ' + p.items.join(' → ') : 'Light every rune';
    $('#pzAnswer').textContent = ans;
  }
  function edit(patch, rerender) {
    const p = get(sel); if (!p) return;
    Object.assign(p, patch); save();
    if (live?.id === p.id && ['dials', 'code', 'items', 'size', 'scramble'].some(k => k in patch)) { live.st = fresh(p); broadcast(); }
    else if (live?.id === p.id) broadcast();
    renderList(); if (rerender) renderEditor();
  }

  // ---------- controls ----------
  $('#pzNew').addEventListener('change', e => { const t = e.target.value; e.target.value = ''; if (!TYPES[t]) return; const p = blank(t); list.unshift(p); sel = p.id; save(); renderList(); renderEditor(); $('#pzTitle').focus(); });
  $('#pzList').addEventListener('click', e => { const b = e.target.closest('[data-pz]'); if (b) { sel = b.dataset.pz; renderList(); renderEditor(); } });
  $('#pzTitle').addEventListener('input', e => edit({ title: e.target.value.slice(0, 80) || 'Puzzle' }));
  $('#pzPrompt').addEventListener('input', e => edit({ prompt: e.target.value.slice(0, 1000) }));
  $('#pzSuccess').addEventListener('input', e => edit({ success: e.target.value.slice(0, 300) }));
  $('#pzFields').addEventListener('change', e => {
    const t = e.target, p = get(sel); if (!p) return;
    if (t.dataset.f === 'answers') edit({ answers: t.value.split(',').map(s => s.trim()).filter(Boolean).slice(0, 20) });
    else if (t.dataset.f === 'items') edit({ items: t.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 12) }, true);
    else if (t.dataset.f === 'size') edit({ size: Number(t.value) });
    else if (t.dataset.f === 'scramble') edit({ scramble: Number(t.value) });
    else if (t.dataset.dset) { const i = Number(t.dataset.dset); const dials = p.dials.map((d, j) => j === i ? { ...d, set: t.value } : d); const code = p.code.map((c, j) => j === i ? 0 : c); edit({ dials, code }, true); }
    else if (t.dataset.dcode) { const i = Number(t.dataset.dcode); edit({ code: p.code.map((c, j) => j === i ? Number(t.value) : c) }); }
    else if (t.dataset.dlbl) { const i = Number(t.dataset.dlbl); edit({ dials: p.dials.map((d, j) => j === i ? { ...d, label: t.value.slice(0, 20) } : d) }); }
  });
  $('#pzFields').addEventListener('click', e => {
    const p = get(sel); if (!p) return;
    if (e.target.closest('[data-dadd]')) edit({ dials: [...p.dials, { set: p.dials[p.dials.length - 1]?.set || 'digits' }], code: [...p.code, 0] }, true);
    if (e.target.closest('[data-ddel]')) edit({ dials: p.dials.slice(0, -1), code: p.code.slice(0, -1) }, true);
  });
  $('#pzShow').addEventListener('click', () => sel && showPz(sel, $('#pzTo').value));
  $('#pzEnd').addEventListener('click', () => end());
  $('#pzReset').addEventListener('click', () => { const p = get(sel); if (!p || live?.id !== p.id) return; live.st = fresh(p); live.log.unshift('Reset by the DM'); p.hintsShown = []; save(); broadcast(); });
  $('#pzSolve').addEventListener('click', () => {
    const p = get(sel); if (!p || live?.id !== p.id || live.st.solved) return;
    if (p.type === 'lock') live.st.pos = [...p.code]; if (p.type === 'order') live.st.arr = p.items.map((_, i) => i); if (p.type === 'lights') live.st.grid = live.st.grid.map(() => true);
    live.st.solved = true; live.log.unshift('Solved by the DM'); broadcast(); solved(p, 'The DM');
  });
  $('#pzHintForm').addEventListener('submit', e => { e.preventDefault(); const p = get(sel), h = $('#pzHint').value.trim(); if (!p || !h) return; p.hintsShown = [...(p.hintsShown || []), h.slice(0, 200)]; save(); $('#pzHint').value = ''; if (live?.id === p.id) { broadcast(); toast('Hint sent'); } });
  $('#pzDel').addEventListener('click', () => { const p = get(sel); if (!p || !confirm(`Delete the puzzle “${p.title}”?`)) return; if (live?.id === p.id) end(true); list = list.filter(x => x !== p); sel = null; save(); renderList(); renderEditor(); });
  const fillTo = () => { const s = $('#pzTo'), keep = s.value; s.innerHTML = '<option value="all">Everyone</option>' + TT.dm.players().map(p => `<option value="${esc(p.c.peer)}">Only ${esc(p.name)}</option>`).join(''); s.value = [...s.options].some(o => o.value === keep) ? keep : 'all'; };
  TT.dm.on('join', fillTo); TT.dm.on('leave', fillTo);
  window.addEventListener('campaignchange', () => { end(true); load(); renderList(); renderEditor(); });

  TT.puzzles = { list: () => list, show: showPz, end };
  load(); renderList(); renderEditor(); fillTo();
}
