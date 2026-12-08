// Table tab: handouts (pictures you show on players' screens) and messages / whispers.
{
  const { esc, $, store } = TT;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2400); };
  const pretty = f => f.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const camp = () => TT.campaigns.current();

  // ---------- storage ----------
  const DB = {
    db: null,
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('dm-table-handouts', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('handouts', { keyPath: 'id' });
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => rej(r.error);
      });
    },
    req(mode, fn) {
      return new Promise((res, rej) => { const q = fn(this.db.transaction('handouts', mode).objectStore('handouts')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    },
    all() { return this.req('readonly', s => s.getAll()); },
    put(v) { return this.req('readwrite', s => s.put(v)); },
    del(id) { return this.req('readwrite', s => s.delete(id)); },
  };
  let all = [], list = [];
  const urls = new Map();
  let sel = null, showing = null, q = '';
  const scope = () => { list = all.filter(h => h.campaign === camp().id).sort((a, b) => b.created - a.created); };
  const url = id => { const h = all.find(x => x.id === id); if (!h) return null; if (!urls.has(id)) urls.set(id, URL.createObjectURL(h.blob)); return urls.get(id); };
  const get = id => all.find(x => x.id === id) || null;

  function search(query) {
    const words = String(query || '').toLowerCase().split(/\W+/).filter(w => w.length > 1);
    if (!words.length) return [];
    return list.map(h => {
      const n = h.name.toLowerCase(), d = (h.desc || '').toLowerCase();
      let s = 0;
      for (const w of words) { if (n.includes(w)) s += 5; if (d.includes(w)) s += 2; }
      if (n === String(query).trim().toLowerCase()) s += 20;
      return { s, h };
    }).filter(r => r.s > 0).sort((a, b) => b.s - a.s).map(r => ({ id: r.h.id, name: r.h.name, desc: r.h.desc || '' }));
  }

  // Shrink big photos so they reach players quickly (they're shown on phones and laptops, not printed).
  async function prepImage(file) {
    if (file.type === 'image/gif' || file.type === 'image/svg+xml') return { blob: file, w: 0, h: 0 };
    const bmp = await createImageBitmap(file);
    const max = 2000, k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 1.5 * 1048576 && /^image\/(jpeg|png|webp)$/.test(file.type)) { const r = { blob: file, w: bmp.width, h: bmp.height }; bmp.close?.(); return r; }
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const blob = await new Promise(res => c.toBlob(b => res(b), 'image/webp', 0.86)) || await new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.86));
    return { blob, w: c.width, h: c.height };
  }

  async function addFiles(files) {
    const imgs = [...(files || [])].filter(f => (f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(f.name));
    if (!imgs.length) { $('#hoMsg').textContent = 'Those don’t look like pictures.'; return; }
    if (!DB.db) { $('#hoMsg').textContent = 'This browser can’t store files (private browsing?).'; return; }
    let added = 0, first = null;
    for (const f of imgs) {
      try {
        const { blob, w, h } = await prepImage(f);
        const rec = { id: uid(), campaign: camp().id, name: pretty(f.name).slice(0, 80) || 'Handout', desc: '', blob, w, h, created: Date.now() + added };
        await DB.put(rec);
        all.push(rec); added++; first = first || rec;
      } catch { $('#hoMsg').textContent = 'Couldn’t read ' + f.name + '.'; }
    }
    scope(); render();
    if (first) { select(first.id); $('#hoName').focus(); $('#hoName').select(); }
    if (added) $('#hoMsg').textContent = `Added ${added} picture${added === 1 ? '' : 's'}. Give ${added === 1 ? 'it' : 'them'} a name and description so you (and the AI) can find ${added === 1 ? 'it' : 'them'} later.`;
  }

  // ---------- showing to players ----------
  async function sendTo(pl, h, opts) {
    pl.hoSent = pl.hoSent || new Set();
    if (!pl.hoSent.has(h.id)) {
      pl.hoSent.add(h.id);
      try { TT.dm.send(pl, { t: 'ho.img', id: h.id, mime: h.blob.type, data: await h.blob.arrayBuffer() }); }
      catch { pl.hoSent.delete(h.id); return; }
    }
    TT.dm.send(pl, { t: 'ho.show', id: h.id, name: opts.caption ? h.name : '', desc: opts.desc ? (h.desc || '') : '' });
  }
  function show(id, to = 'all', opts) {
    const h = get(id); if (!h) return;
    opts = opts || { caption: $('#hoCaption').checked, desc: $('#hoDescShow').checked };
    const players = TT.dm.players();
    const targets = to === 'all' ? TT.dm.everyone() : players.filter(p => p.c.peer === to);
    if (!targets.length) { toast(players.length ? 'That player has left.' : 'No players at the table yet. They’ll see it when they join.'); }
    if (to === 'all') showing = { id, to, opts };
    else if (showing?.to !== 'all') showing = { id, to, opts };
    targets.forEach(pl => sendTo(pl, h, opts));
    if (targets.length) toast(`Showing “${h.name}” to ${to === 'all' ? 'everyone' : targets[0].name}`);
    renderStatus();
  }
  function hide() {
    TT.dm.broadcast({ t: 'ho.hide' });
    showing = null; renderStatus();
  }
  TT.dm.on('join', pl => { if (showing?.to === 'all') { const h = get(showing.id); if (h) sendTo(pl, h, showing.opts); } renderPlayersSel(); });
  TT.dm.on('leave', () => renderPlayersSel());

  // ---------- rendering ----------
  function render() {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const items = list.filter(h => !words.length || words.every(w => (h.name + ' ' + (h.desc || '')).toLowerCase().includes(w)));
    $('#hoGrid').innerHTML = items.map(h => `<button class="ho-tile${h.id === sel ? ' active' : ''}${showing?.id === h.id ? ' live' : ''}" data-ho="${esc(h.id)}" title="${esc(h.desc || h.name)}"><img src="${esc(url(h.id))}" alt="" loading="lazy"><span>${esc(h.name)}</span></button>`).join('')
      || `<div class="empty">${list.length ? 'No matches.' : 'No handouts yet. Add maps, portraits, letters or item pictures.'}</div>`;
    renderDetail();
  }
  function renderDetail() {
    const h = get(sel);
    $('#hoDetail').hidden = !h; $('#hoNone').hidden = !!h;
    if (!h) return;
    $('#hoBig').src = url(h.id);
    $('#hoBig').alt = h.name;
    if (document.activeElement !== $('#hoName')) $('#hoName').value = h.name;
    if (document.activeElement !== $('#hoDesc')) $('#hoDesc').value = h.desc || '';
  }
  function renderStatus() {
    const h = showing && get(showing.id);
    const who = !showing ? '' : showing.to === 'all' ? 'everyone' : (TT.dm.players().find(p => p.c.peer === showing.to)?.name || 'one player');
    $('#hoStatus').innerHTML = h ? `<span class="dot live"></span> Showing <b>${esc(h.name)}</b> to ${esc(who)}` : '<span class="muted">Players aren’t seeing a handout.</span>';
    $('#hoHide').disabled = !h;
    document.querySelectorAll('.ho-tile').forEach(t => t.classList.toggle('live', t.dataset.ho === showing?.id));
  }
  function renderPlayersSel() {
    const ps = TT.dm.players();
    for (const id of ['#hoTo', '#msgTo']) {
      const s = $(id), keep = s.value;
      s.innerHTML = `<option value="all">Everyone</option>` + ps.map(p => `<option value="${esc(p.c.peer)}">${id === '#msgTo' ? 'Whisper to ' : 'Only '}${esc(p.name)}</option>`).join('');
      s.value = [...s.options].some(o => o.value === keep) ? keep : 'all';
    }
  }
  function select(id) { sel = id; render(); }

  // ---------- controls ----------
  $('#hoGrid').addEventListener('click', e => { const b = e.target.closest('[data-ho]'); if (b) select(b.dataset.ho); });
  $('#hoQ').addEventListener('input', e => { q = e.target.value; render(); });
  $('#hoFile').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });
  const drop = $('#hoDrop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));
  // paste a picture straight from the clipboard while on the Table tab
  document.addEventListener('paste', e => {
    if (document.body.dataset.tab !== 'table' || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  let saveT = null;
  const saveSel = () => { clearTimeout(saveT); saveT = setTimeout(async () => { const h = get(sel); if (h) { try { await DB.put(h); } catch {} } }, 400); };
  $('#hoName').addEventListener('input', e => { const h = get(sel); if (!h) return; h.name = e.target.value.slice(0, 80) || 'Handout'; saveSel(); const t = document.querySelector(`.ho-tile[data-ho="${CSS.escape(h.id)}"] span`); if (t) t.textContent = h.name; });
  $('#hoDesc').addEventListener('input', e => { const h = get(sel); if (!h) return; h.desc = e.target.value.slice(0, 2000); saveSel(); });
  $('#hoShow').addEventListener('click', () => sel && show(sel, $('#hoTo').value));
  $('#hoHide').addEventListener('click', hide);
  $('#hoDel').addEventListener('click', async () => {
    const h = get(sel); if (!h) return;
    if (!confirm(`Delete “${h.name}” from your handouts? This can’t be undone.`)) return;
    if (showing?.id === h.id) hide();
    try { await DB.del(h.id); } catch {}
    all = all.filter(x => x.id !== h.id); URL.revokeObjectURL(urls.get(h.id)); urls.delete(h.id);
    sel = null; scope(); render();
  });
  $('#hoCaption').checked = store.get('tt.hoCaption', true);
  $('#hoDescShow').checked = store.get('tt.hoDesc', false);
  $('#hoCaption').addEventListener('change', e => store.set('tt.hoCaption', e.target.checked));
  $('#hoDescShow').addEventListener('change', e => store.set('tt.hoDesc', e.target.checked));
  // buttons on handout cards in the assistant chat
  document.addEventListener('click', e => {
    const s = e.target.closest('[data-hoshow]'); if (s) { show(s.dataset.hoshow, 'all', { caption: $('#hoCaption').checked, desc: $('#hoDescShow').checked }); return; }
    const o = e.target.closest('[data-hoopen]'); if (o) { TT.showTab('table'); select(o.dataset.hoopen); }
  });
  window.addEventListener('campaignchange', () => { sel = null; scope(); render(); });

  // ---------- messages and whispers ----------
  const log = [];
  function sendMsg() {
    const text = $('#msgText').value.trim(); if (!text) return;
    const to = $('#msgTo').value;
    const players = TT.dm.players();
    const targets = to === 'all' ? TT.dm.everyone() : players.filter(p => p.c.peer === to);
    if (!targets.length) { toast(players.length ? 'That player has left.' : 'No players at the table yet.'); return; }
    const whisper = to !== 'all';
    targets.forEach(pl => TT.dm.send(pl, { t: 'msg', id: uid(), text: text.slice(0, 1000), whisper }));
    log.unshift({ text, to: whisper ? targets[0].name : 'everyone', at: new Date() });
    $('#msgText').value = '';
    $('#msgLog').innerHTML = log.slice(0, 30).map(m => `<li><span class="muted small">${m.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · to ${esc(m.to)}</span><br>${esc(m.text)}</li>`).join('');
    toast(whisper ? 'Whispered to ' + targets[0].name : 'Sent to everyone');
  }
  $('#msgForm').addEventListener('submit', e => { e.preventDefault(); sendMsg(); });
  $('#msgText').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMsg(); } });

  TT.handouts = { search, list: () => list, get, url, show };

  (async () => {
    try { await DB.open(); all = await DB.all(); } catch { $('#hoMsg').textContent = 'This browser can’t store handouts (private browsing?).'; }
    scope(); render(); renderStatus(); renderPlayersSel();
  })();
}
