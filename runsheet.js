// Run sheet tab: the session's plan as a list of beats. "Go" on a beat sets the scene (music, ambience, weather),
// shows its handout and read-aloud text, and marks a chapter if you're recording.
{
  const { esc, $, store } = TT;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2400); };
  const hms = ms => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const mins = m => !m ? '' : m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}` : m + ' min';

  // ---------- data ----------
  // { sheets: [{ id, name, beats: [beat], cur, started }], sel }
  // beat: { id, title, mins, scene, handout, showHo, read, sendRead, notes, links, done, spent, startedAt }
  const key = () => 'tt.runs.' + TT.campaigns.current().id;
  let data = null, sel = null;   // sel: beat being edited
  const load = () => { data = store.get(key(), null) || { sheets: [], sel: null }; if (!data.sheets.length) newSheet('Next session', true); sel = null; };
  const save = () => store.set(key(), data);
  const sheet = () => data.sheets.find(s => s.id === data.sel) || data.sheets[0];
  const beatOf = id => sheet()?.beats.find(b => b.id === id) || null;
  function newSheet(name, quiet) {
    const s = { id: uid(), name: String(name || 'Session').slice(0, 60), beats: [], cur: null, started: null };
    data.sheets.push(s); data.sel = s.id; save();
    if (!quiet) { sel = null; render(); }
    return s;
  }
  const blankBeat = title => ({ id: uid(), title: String(title || 'New beat').slice(0, 100), mins: 0, scene: '', handout: '', showHo: true, read: '', sendRead: false, notes: '', links: '', done: false, spent: 0, startedAt: null });

  // ---------- running the session ----------
  function stopClock(b) { if (b?.startedAt) { b.spent = (b.spent || 0) + (Date.now() - b.startedAt); b.startedAt = null; } }
  function go(id) {
    const s = sheet(), b = beatOf(id); if (!b) return;
    const prev = beatOf(s.cur);
    if (prev && prev !== b) { stopClock(prev); prev.done = true; }
    s.cur = b.id; b.done = false;
    if (!b.startedAt) b.startedAt = Date.now();
    if (!s.started) s.started = Date.now();
    const did = [];
    if (b.scene && TT.dm.scenes().some(x => x.name === b.scene)) { TT.dm.applyScene(b.scene, { quiet: true }); did.push('scene'); }
    if (b.handout && b.showHo && TT.handouts?.get(b.handout)) { TT.handouts.show(b.handout, 'all'); did.push('handout'); }
    if (b.read.trim() && b.sendRead) { TT.dm.banner(b.read.trim()); did.push('read-aloud'); }
    if (TT.rec?.active?.()) TT.rec.mark('chapter', b.title, { auto: true });
    save(); sel = b.id; render();
    toast(`▶ ${b.title}${did.length ? ' · ' + did.join(', ') : ''}`);
  }
  function next() {
    const s = sheet(); if (!s?.beats.length) return;
    const i = s.beats.findIndex(b => b.id === s.cur);
    const nb = s.beats.slice(i + 1).find(b => !b.done) || s.beats[i + 1];
    if (nb) go(nb.id);
    else { const cur = beatOf(s.cur); if (cur) { stopClock(cur); cur.done = true; s.cur = null; save(); render(); toast('That was the last beat. Nice session!'); } }
  }
  function prevBeat() {
    const s = sheet(); const i = s.beats.findIndex(b => b.id === s.cur);
    if (i > 0) go(s.beats[i - 1].id);
  }
  function resetSheet() {
    const s = sheet();
    if (!confirm(`Start “${s.name}” again? This clears the ticks and timers (your beats stay).`)) return;
    s.beats.forEach(b => { b.done = false; b.spent = 0; b.startedAt = null; }); s.cur = null; s.started = null; save(); render();
  }

  // ---------- import beats from a note's headings ----------
  // "## Heading" starts a beat, "> quoted lines" become read-aloud text, everything else becomes the DM's notes.
  function parseHeadings(text) {
    const lines = String(text || '').split('\n');
    const levels = lines.map(l => (l.match(/^(#{1,4})\s+\S/) || [])[1]?.length).filter(Boolean);
    if (!levels.length) return null;
    // use ## if the note has a single # title on top, otherwise the highest level present
    let lvl = Math.min(...levels);
    if (levels.filter(x => x === lvl).length === 1 && levels.some(x => x > lvl)) lvl = Math.min(...levels.filter(x => x > lvl));
    const out = []; let b = null;
    for (const l of lines) {
      const m = l.match(/^(#{1,4})\s+(.*)$/);
      if (m && m[1].length === lvl) { b = blankBeat(m[2].replace(/[*_`]/g, '').trim()); out.push(b); continue; }
      if (!b) continue;
      if (/^>\s?/.test(l)) b.read += (b.read ? '\n' : '') + l.replace(/^>\s?/, '');
      else b.notes += (b.notes || l.trim() ? l + '\n' : '');
      const t = l.match(/(\d+)\s*(?:min|minutes)\b/i); if (t && !b.mins) b.mins = Math.min(600, Number(t[1]));
    }
    out.forEach(x => { x.notes = x.notes.trim(); x.read = x.read.trim(); x.sendRead = false;
      const links = [...x.notes.matchAll(/\[\[([^\]]+)\]\]/g)].map(m => m[1]); x.links = [...new Set(links)].join(', ');
      const sc = TT.dm.scenes().find(s => new RegExp('\\b' + s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(x.title)); if (sc) x.scene = sc.name; });
    return out;
  }
  function fromNote(title) {
    const n = TT.notes?.byTitle?.(title); if (!n) { toast('Couldn’t find that note.'); return; }
    const out = parseHeadings(n.body);
    if (!out) { toast('That note has no headings to turn into beats.'); return; }
    const empty = sheet() && !sheet().beats.length ? sheet() : null;   // reuse an empty sheet rather than leaving it behind
    const s = empty || newSheet(n.title, true);
    s.name = n.title.slice(0, 60); s.cur = null; s.started = null;
    s.beats = out; save(); sel = out[0]?.id || null; render();
    toast(`Made ${out.length} beat${out.length === 1 ? '' : 's'} from “${n.title}”`);
  }

  // ---------- plans from the AI planner (planner.js) or pasted from another AI ----------
  // plan: { title, beats: [{ title, minutes, scene, handout, read_aloud, notes, linked_notes, sound_idea }] }
  const lc = x => String(x || '').trim().toLowerCase();
  function toBeat(x) {
    if (!x || typeof x !== 'object') return null;
    const b = blankBeat(String(x.title || '').trim() || 'Untitled beat');
    b.mins = Math.max(0, Math.min(600, Math.round(Number(x.minutes ?? x.mins) || 0)));
    const sc = TT.dm.scenes().find(s => lc(s.name) === lc(x.scene));
    if (sc) b.scene = sc.name;
    const ho = (TT.handouts?.list() || []).find(h => lc(h.name) === lc(x.handout));
    if (ho) b.handout = ho.id;
    b.read = String(x.read_aloud ?? x.read ?? '').trim().slice(0, 600);
    const extra = [];
    if (!sc && (x.sound_idea || x.scene)) extra.push(`🎵 Sound idea: ${String(x.sound_idea || x.scene).trim()}`);
    if (!ho && x.handout) extra.push(`🖼 Handout idea: ${String(x.handout).trim()}`);
    b.notes = [String(x.notes || '').trim(), ...extra].filter(Boolean).join('\n\n').slice(0, 5000);
    const links = Array.isArray(x.linked_notes) ? x.linked_notes : String(x.linked_notes || x.links || '').split(',');
    b.links = [...new Set(links.map(t => String(t).trim()).filter(Boolean))].join(', ').slice(0, 400);
    return b;
  }
  const snap = s => JSON.parse(JSON.stringify({ id: s.id, name: s.name, beats: s.beats, cur: s.cur }));
  // Puts a plan's beats on a run sheet: target is a sheet id, or null for a new sheet (an empty one is reused).
  // Beats that keep their title keep their progress. Returns { id, undo } or null.
  function applyPlan(plan, target) {
    const beats = (Array.isArray(plan) ? plan : plan?.beats || []).slice(0, 40).map(toBeat).filter(Boolean);
    if (!beats.length) return null;
    let s = target ? data.sheets.find(x => x.id === target) : null;
    if (!s) { const cur = sheet(); s = cur && !cur.beats.length ? cur : newSheet(plan.title || 'Next session', true); }
    const undo = snap(s);
    const old = new Map(s.beats.map(b => [lc(b.title), b]));
    for (const b of beats) {
      const o = old.get(lc(b.title)); if (!o) continue;
      Object.assign(b, { id: o.id, done: o.done, spent: o.spent, startedAt: o.startedAt, showHo: o.showHo, sendRead: o.sendRead });
    }
    if (!beats.some(b => b.id === s.cur)) s.cur = null;
    if (plan.title) s.name = String(plan.title).slice(0, 60);
    s.beats = beats; data.sel = s.id; save();
    sel = beats[0].id; render();
    return { id: s.id, undo };
  }
  function restore(u) {
    const s = data.sheets.find(x => x.id === u?.id); if (!s) return false;
    Object.assign(s, { name: u.name, beats: u.beats, cur: u.cur }); data.sel = s.id; sel = null; save(); render();
    return true;
  }
  // a run sheet in the plan format, for the AI to read
  function planOf(id) {
    const s = data.sheets.find(x => x.id === id); if (!s) return null;
    return { title: s.name, beats: s.beats.map(b => ({ title: b.title, minutes: b.mins || 0, scene: b.scene || '', handout: TT.handouts?.get(b.handout)?.name || '', read_aloud: b.read || '', notes: b.notes || '', linked_notes: String(b.links || '').split(',').map(t => t.trim()).filter(Boolean) })) };
  }

  // ---------- rendering ----------
  function render() {
    const s = sheet();
    $('#runSel').innerHTML = data.sheets.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    $('#runSel').value = s.id;
    const plan = s.beats.reduce((a, b) => a + (Number(b.mins) || 0), 0);
    $('#runSum').textContent = `${s.beats.length} beat${s.beats.length === 1 ? '' : 's'}${plan ? ' · planned ' + mins(plan) : ''}${s.started ? ' · started ' + new Date(s.started).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}`;
    $('#runBeats').innerHTML = s.beats.map((b, i) => {
      const on = b.id === s.cur;
      const bits = [b.scene && '🎵 ' + esc(b.scene), b.handout && TT.handouts?.get(b.handout) && '🖼', b.read && '📜', b.mins && mins(b.mins)].filter(Boolean).join(' · ');
      return `<li class="beat${on ? ' on' : ''}${b.done ? ' done' : ''}${b.id === sel ? ' sel' : ''}" data-beat="${esc(b.id)}">
        <button class="beat-main" data-bsel="${esc(b.id)}"><span class="beat-n">${b.done ? '✓' : on ? '▶' : i + 1}</span><span class="beat-t"><b>${esc(b.title)}</b>${bits ? `<span class="muted small">${bits}</span>` : ''}</span>${on ? `<span class="small run-clock" data-clock="${esc(b.id)}"></span>` : b.spent ? `<span class="muted small">${hms(b.spent)}</span>` : ''}</button>
        <span class="beat-ops"><button class="icon ghost small" data-bup="${esc(b.id)}" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button><button class="icon ghost small" data-bdown="${esc(b.id)}" aria-label="Move down" ${i < s.beats.length - 1 ? '' : 'disabled'}>↓</button><button class="small${on ? '' : ' primary'}" data-bgo="${esc(b.id)}" title="Set the scene, show the handout and mark a chapter">${on ? 'Running' : 'Go'}</button></span>
      </li>`;
    }).join('') || '<li class="empty">No beats yet. Add one below, or import a note’s headings.</li>';
    renderEditor(); renderBar(); tick();
  }
  function renderEditor() {
    const b = beatOf(sel);
    $('#beatEmpty').hidden = !!b; $('#beatEd').hidden = !b;
    if (!b) return;
    $('#bTitle').value = b.title; $('#bMins').value = b.mins || '';
    $('#bTitleView').textContent = b.title;
    const hoName = b.handout && TT.handouts?.get(b.handout)?.name;
    $('#bMeta').textContent = [b.scene && 'Scene: ' + b.scene, hoName && 'Handout: ' + hoName + (b.showHo !== false ? ' (shown on Go)' : ''), b.mins && 'Planned: ' + mins(b.mins), b.spent && 'Time so far: ' + hms(b.spent)].filter(Boolean).join(' · ') || 'Nothing set yet. Click Edit to add a scene, handout and notes.';
    $('#bReadView').textContent = b.read || '';
    $('#bReadView').hidden = !b.read; $('#bNotesView').hidden = !b.notes;
    $('#bEdit').textContent = $('#beatEd').classList.contains('editing') ? 'Done' : 'Edit';
    $('#bScene').innerHTML = '<option value="">No scene change</option>' + TT.dm.scenes().map(x => `<option value="${esc(x.name)}">${esc(x.name)}</option>`).join('') + (b.scene && !TT.dm.scenes().some(x => x.name === b.scene) ? `<option value="${esc(b.scene)}">${esc(b.scene)} (deleted)</option>` : '');
    $('#bScene').value = b.scene || '';
    const hos = TT.handouts?.list() || [];
    $('#bHo').innerHTML = '<option value="">No handout</option>' + hos.map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join('');
    $('#bHo').value = hos.some(h => h.id === b.handout) ? b.handout : '';
    $('#bShowHo').checked = b.showHo !== false; $('#bShowHoRow').hidden = !$('#bHo').value;
    $('#bRead').value = b.read; $('#bSendRead').checked = !!b.sendRead;
    $('#bNotes').value = b.notes; $('#bLinks').value = b.links || '';
    $('#bNotesView').innerHTML = b.notes ? (TT.notes?.md ? TT.notes.md(b.notes) : esc(b.notes)) : '';
    renderLinks(b);
    const s = sheet(), on = s.cur === b.id;
    $('#bGo').textContent = on ? '▶ Running' : '▶ Go';
    $('#bGo').classList.toggle('primary', !on);
    $('#bReadShow').disabled = !b.read.trim();
    $('#bHoShow').disabled = !$('#bHo').value;
    const titles = (TT.notes?.campaignNotes?.() || []).map(n => n.title);
    $('#noteTitles').innerHTML = titles.map(t => `<option value="${esc(t)}">`).join('');
  }
  function renderLinks(b) {
    const names = String(b.links || '').split(',').map(x => x.trim()).filter(Boolean);
    $('#bLinkBtns').innerHTML = names.map(n => { const note = TT.notes?.byTitle?.(n); return note ? `<button class="small" data-open-note="${esc(note.id)}">📖 ${esc(n)}</button>` : `<span class="muted small" title="No note with this title">${esc(n)}?</span>`; }).join(' ');
  }
  function renderBar() {
    const s = sheet(), b = beatOf(s?.cur);
    $('#runBar').hidden = !b;
    if (!b) return;
    const i = s.beats.indexOf(b), nb = s.beats.slice(i + 1).find(x => !x.done);
    $('#runBarTitle').textContent = `${i + 1}/${s.beats.length} · ${b.title}`;
    $('#runBarNext').textContent = nb ? `Next: ${nb.title} ▸` : 'Finish ▸';
    $('#runBarRead').hidden = !b.read.trim();
  }
  function tick() {
    const s = sheet(), b = beatOf(s?.cur);
    const t = b ? (b.spent || 0) + (b.startedAt ? Date.now() - b.startedAt : 0) : 0;
    const txt = b ? hms(t) + (b.mins ? ' / ' + b.mins + ' min' : '') : '';
    $('#runBarClock').textContent = txt;
    $('#runBarClock').classList.toggle('over', !!(b?.mins && t > b.mins * 60000));
    document.querySelectorAll('[data-clock]').forEach(el => { el.textContent = txt; });
  }
  setInterval(tick, 1000);

  // ---------- editing ----------
  const edit = (patch, rerender = true) => { const b = beatOf(sel); if (!b) return; Object.assign(b, patch); save(); if (rerender) render(); else { renderBar(); } };
  let typing = null;
  const editSoon = patch => { const b = beatOf(sel); if (!b) return; Object.assign(b, patch); clearTimeout(typing); typing = setTimeout(() => { save(); const keepFocus = document.activeElement; renderListOnly(); renderBar(); keepFocus?.focus?.(); }, 350); };
  function renderListOnly() { const ed = sel; render(); sel = ed; }
  $('#bTitle').addEventListener('input', e => editSoon({ title: e.target.value.slice(0, 100) || 'Untitled' }));
  $('#bMins').addEventListener('change', e => edit({ mins: Math.max(0, Math.min(600, Math.round(Number(e.target.value) || 0))) }));
  $('#bScene').addEventListener('change', e => edit({ scene: e.target.value }));
  $('#bHo').addEventListener('change', e => edit({ handout: e.target.value }));
  $('#bShowHo').addEventListener('change', e => edit({ showHo: e.target.checked }, false));
  $('#bRead').addEventListener('input', e => editSoon({ read: e.target.value.slice(0, 600) }));
  $('#bSendRead').addEventListener('change', e => edit({ sendRead: e.target.checked }, false));
  $('#bNotes').addEventListener('input', e => { editSoon({ notes: e.target.value.slice(0, 5000) }); });
  $('#bNotes').addEventListener('blur', () => { const b = beatOf(sel); if (b) $('#bNotesView').innerHTML = b.notes ? (TT.notes?.md ? TT.notes.md(b.notes) : esc(b.notes)) : ''; });
  $('#bLinks').addEventListener('change', e => { edit({ links: e.target.value.slice(0, 400) }, false); renderLinks(beatOf(sel)); });
  $('#bGo').addEventListener('click', () => sel && go(sel));
  $('#bReadShow').addEventListener('click', () => { const b = beatOf(sel); if (b?.read.trim()) { TT.dm.banner(b.read.trim()); toast('Read-aloud shown to players'); } });
  $('#bHoShow').addEventListener('click', () => { const b = beatOf(sel); if (b?.handout) TT.handouts.show(b.handout, 'all'); });
  $('#bDel').addEventListener('click', () => {
    const s = sheet(), b = beatOf(sel); if (!b) return;
    if (!confirm(`Delete the beat “${b.title}”?`)) return;
    s.beats = s.beats.filter(x => x !== b); if (s.cur === b.id) s.cur = null; sel = null; save(); render();
  });
  $('#bEdit').addEventListener('click', () => { $('#beatEd').classList.toggle('editing'); renderEditor(); if ($('#beatEd').classList.contains('editing')) $('#bTitle').focus(); });

  // ---------- list and sheet controls ----------
  $('#runBeats').addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    const s = sheet();
    if (t.dataset.bsel) { sel = t.dataset.bsel; render(); return; }
    if (t.dataset.bgo) { go(t.dataset.bgo); return; }
    const id = t.dataset.bup || t.dataset.bdown; if (!id) return;
    const i = s.beats.findIndex(b => b.id === id), j = t.dataset.bup ? i - 1 : i + 1;
    if (j < 0 || j >= s.beats.length) return;
    [s.beats[i], s.beats[j]] = [s.beats[j], s.beats[i]]; save(); render();
  });
  $('#runAdd').addEventListener('submit', e => {
    e.preventDefault();
    const t = $('#runAddTitle').value.trim(); if (!t) { $('#runAddTitle').focus(); return; }
    const b = blankBeat(t); sheet().beats.push(b); $('#runAddTitle').value = ''; sel = b.id; save(); render();
    $('#beatEd').classList.add('editing');
  });
  $('#runSel').addEventListener('change', e => { data.sel = e.target.value; sel = null; save(); render(); });
  $('#runNew').addEventListener('click', () => { const n = prompt('Name of the new run sheet', 'Session ' + (data.sheets.length + 1)); if (n != null) newSheet(n.trim() || 'Session'); });
  $('#runRename').addEventListener('click', () => { const s = sheet(); const n = prompt('Rename run sheet', s.name); if (n != null && n.trim()) { s.name = n.trim().slice(0, 60); save(); render(); } });
  $('#runDel').addEventListener('click', () => {
    const s = sheet(); if (!confirm(`Delete the run sheet “${s.name}” and its ${s.beats.length} beats?`)) return;
    data.sheets = data.sheets.filter(x => x !== s); if (!data.sheets.length) newSheet('Next session', true); data.sel = data.sheets[0].id; sel = null; save(); render();
  });
  $('#runReset').addEventListener('click', resetSheet);
  $('#runImport').addEventListener('click', () => {
    const titles = (TT.notes?.campaignNotes?.() || []).map(n => n.title);
    $('#runImportSel').innerHTML = titles.map(t => `<option>${esc(t)}</option>`).join('') || '<option value="">No notes yet</option>';
    $('#runImportBox').hidden = !$('#runImportBox').hidden;
  });
  $('#runImportGo').addEventListener('click', () => { const t = $('#runImportSel').value; if (t) { fromNote(t); $('#runImportBox').hidden = true; } });
  $('#runBarNext').addEventListener('click', next);
  $('#runBarPrev').addEventListener('click', prevBeat);
  $('#runBarRead').addEventListener('click', () => { const b = beatOf(sheet().cur); if (b?.read.trim()) { TT.dm.banner(b.read.trim()); toast('Read-aloud shown to players'); } });
  $('#runBarTitle').addEventListener('click', () => { sel = sheet().cur; TT.showTab('run'); render(); });
  document.addEventListener('click', e => { const b = e.target.closest('[data-open-note]'); if (b) TT.notes.open(b.dataset.openNote); });
  document.addEventListener('keydown', e => {
    if (document.body.dataset.tab !== 'run' || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey || document.body.classList.contains('dlg-open')) return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); next(); }
    else if (e.key === 'p' || e.key === 'P') { e.preventDefault(); prevBeat(); }
  });
  window.addEventListener('campaignchange', () => { load(); render(); });
  window.addEventListener('tabchange', e => { if (e.detail === 'run') renderEditor(); });

  TT.runsheet = { next, go, data: () => data, current: () => sheet(), applyPlan, restore, planOf, parseHeadings, select: id => { if (data.sheets.some(x => x.id === id)) { data.sel = id; sel = null; save(); render(); } } };
  load(); render();
}
