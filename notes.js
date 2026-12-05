// Notes & AI tab: campaign notes kept in this browser, plus a Gemini assistant
// that can read your notes and look up 5e SRD rules, monsters, spells and items (Open5e).
{
  const { esc, $, store } = TT;
  const CATS = ['NPCs', 'Locations', 'Factions', 'Quests', 'Lore', 'Items', 'Sessions', 'Other'];
  const O5 = 'https://api.open5e.com/v2/';
  const SRD_DOCS = ['srd-2014', 'srd-2024'];
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2400); };

  // ---------- tabs ----------
  const TABS = { sound: 'Sound', run: 'Run', party: 'Party', table: 'Table', rec: 'Rec', notes: 'Notes' };
  function showTab(t) {
    if (!TABS[t]) t = 'sound';
    document.body.dataset.tab = t;
    for (const [k, id] of Object.entries(TABS)) {
      const panel = $('#tab' + id), btn = $('#tabBtn' + id);
      if (panel) panel.hidden = k !== t;
      if (btn) btn.setAttribute('aria-selected', String(k === t));
    }
    store.set('tt.tab', t);
    window.dispatchEvent(new CustomEvent('tabchange', { detail: t }));
  }
  for (const [k, id] of Object.entries(TABS)) $('#tabBtn' + id)?.addEventListener('click', () => showTab(k));
  TT.showTab = showTab;
  showTab(store.get('tt.tab', 'sound'));

  // ---------- storage (IndexedDB, separate from sounds) ----------
  const DB = {
    db: null,
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('dm-table-notes', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('notes', { keyPath: 'id' });
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => rej(r.error);
      });
    },
    req(mode, fn) {
      return new Promise((res, rej) => { const q = fn(this.db.transaction('notes', mode).objectStore('notes')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    },
    all() { return this.req('readonly', s => s.getAll()); },
    put(v) { return this.req('readwrite', s => s.put(v)); },
    del(id) { return this.req('readwrite', s => s.delete(id)); },
  };

  let all = [];            // every note, all campaigns
  let notes = [];          // notes in the current campaign
  let cur = null;          // id of the open note
  const camp = () => TT.campaigns.current();
  const scope = () => { const id = camp().id; notes = all.filter(n => n.campaign === id); };
  let mode = store.get('tt.noteMode', 'edit');
  let q = '', catFilter = '';
  const byTitle = t => notes.find(n => n.title.trim().toLowerCase() === String(t || '').trim().toLowerCase());
  const curNote = () => notes.find(n => n.id === cur) || null;

  async function saveNote(n) {
    n.updated = Date.now();
    if (!n.campaign) n.campaign = camp().id;
    if (!all.includes(n)) all.push(n);
    if (n.campaign === camp().id && !notes.includes(n)) notes.push(n);
    try { await DB.put(n); } catch { toast('Could not save. Is this a private window?'); }
  }

  // ---------- tiny, safe markdown ----------
  function inline(t) {
    let h = esc(t);
    h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
    h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    h = h.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<i>$2</i>');
    h = h.replace(/(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, '$1<i>$2</i>');
    h = h.replace(/\[\[([^\]]+)\]\]/g, (m, name) => `<button type="button" class="wl${byTitle(unesc(name)) ? '' : ' missing'}" data-wl="${name}">${name}</button>`);
    h = h.replace(/\[([^\]]+)\]\((https:\/\/[^)\s"]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return h;
  }
  const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  function md(src) {
    const L = String(src || '').replace(/\r/g, '').split('\n');
    const out = [];
    let i = 0;
    const isBlock = l => /^(#{1,6}\s|>\s?|\s*[-*+]\s+|\s*\d+[.)]\s+|\|)/.test(l);
    while (i < L.length) {
      const l = L[i];
      if (!l.trim()) { i++; continue; }
      let m;
      if ((m = l.match(/^(#{1,6})\s+(.*)/))) { const n = Math.min(3, m[1].length); out.push(`<h${n}>${inline(m[2])}</h${n}>`); i++; continue; }
      if (/^>\s?/.test(l)) { const b = []; while (i < L.length && /^>\s?/.test(L[i])) b.push(L[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${b.map(inline).join('<br>')}</blockquote>`); continue; }
      if (/^\|/.test(l) && i + 1 < L.length && /^\|?\s*:?-{2,}/.test(L[i + 1])) {
        const row = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        const head = row(l); i += 2;
        const body = [];
        while (i < L.length && /^\|/.test(L[i])) body.push(row(L[i++]));
        out.push(`<table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        continue;
      }
      if (/^\s*[-*+]\s+/.test(l) || /^\s*\d+[.)]\s+/.test(l)) {
        const ordered = /^\s*\d/.test(l);
        const re = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*+]\s+/;
        const items = [];
        while (i < L.length && re.test(L[i])) items.push(L[i++].replace(re, ''));
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.map(x => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }
      const p = [];
      while (i < L.length && L[i].trim() && (p.length === 0 || !isBlock(L[i]))) p.push(L[i++]);
      out.push(`<p>${p.map(inline).join('<br>')}</p>`);
    }
    return out.join('');
  }

  // ---------- note list + editor ----------
  $('#ncat').innerHTML += CATS.map(c => `<option>${esc(c)}</option>`).join('');
  $('#nCat').innerHTML = CATS.map(c => `<option>${esc(c)}</option>`).join('');

  function renderList() {
    const term = q.trim().toLowerCase();
    const shown = notes
      .filter(n => !catFilter || n.cat === catFilter)
      .filter(n => !term || (n.title + ' ' + n.tags.join(' ') + ' ' + n.body).toLowerCase().includes(term))
      .sort((a, b) => b.updated - a.updated);
    $('#noteList').innerHTML = shown.map(n => {
      const snip = n.body.replace(/[#*_>`\[\]|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
      return `<button class="note-item${n.id === cur ? ' active' : ''}" data-note="${esc(n.id)}"><b>${esc(n.title || 'Untitled')}</b><span>${esc(n.cat)}${snip ? ' · ' + esc(snip) : ''}</span></button>`;
    }).join('') || `<div class="empty">${notes.length ? 'No matching notes.' : 'No notes yet.'}</div>`;
  }

  function renderEditor() {
    const n = curNote();
    $('#noteEmpty').hidden = !!n;
    $('#editor').hidden = !n;
    if (!n) return;
    if (document.activeElement !== $('#nTitle')) $('#nTitle').value = n.title;
    $('#nCat').value = n.cat;
    if (document.activeElement !== $('#nTags')) $('#nTags').value = n.tags.join(', ');
    if (document.activeElement !== $('#nBody')) $('#nBody').value = n.body;
    $('#modeEdit').setAttribute('aria-pressed', String(mode === 'edit'));
    $('#modeRead').setAttribute('aria-pressed', String(mode === 'read'));
    $('#nBody').hidden = mode !== 'edit';
    $('#nRead').hidden = mode !== 'read';
    if (mode === 'read') $('#nRead').innerHTML = md(n.body) || '<p class="muted">This note is empty.</p>';
    $('#savedLbl').textContent = 'Saved ' + new Date(n.updated).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function open(id) { cur = id; store.set('tt.curNote.' + camp().id, id); renderList(); renderEditor(); }
  async function create(title = '', cat) {
    const n = { id: uid(), title, cat: cat || catFilter || 'NPCs', tags: [], body: '', created: Date.now(), updated: Date.now() };
    await saveNote(n);
    mode = 'edit';
    open(n.id);
    $('#nTitle').focus();
    return n;
  }

  let saveT = null;
  function edited() {
    const n = curNote(); if (!n) return;
    n.title = $('#nTitle').value;
    n.cat = $('#nCat').value;
    n.tags = $('#nTags').value.split(',').map(s => s.trim()).filter(Boolean);
    n.body = $('#nBody').value;
    $('#savedLbl').textContent = 'Saving…';
    clearTimeout(saveT);
    saveT = setTimeout(async () => { await saveNote(n); renderList(); $('#savedLbl').textContent = 'Saved'; }, 500);
  }
  ['nTitle', 'nTags', 'nBody'].forEach(id => $('#' + id).addEventListener('input', edited));
  $('#nCat').addEventListener('change', edited);
  $('#newNote').addEventListener('click', () => create());
  $('#newNote2').addEventListener('click', () => create());
  $('#nq').addEventListener('input', e => { q = e.target.value; renderList(); });
  $('#ncat').addEventListener('change', e => { catFilter = e.target.value; renderList(); });
  $('#modeEdit').addEventListener('click', () => { mode = 'edit'; store.set('tt.noteMode', mode); renderEditor(); });
  $('#modeRead').addEventListener('click', () => { mode = 'read'; store.set('tt.noteMode', mode); renderEditor(); });

  let delArmed = null;
  $('#delNote').addEventListener('click', async () => {
    const n = curNote(); if (!n) return;
    if (delArmed !== n.id) {
      delArmed = n.id; $('#delNote').textContent = 'Click again to delete';
      setTimeout(() => { delArmed = null; $('#delNote').textContent = 'Delete'; }, 3000);
      return;
    }
    delArmed = null; $('#delNote').textContent = 'Delete';
    await DB.del(n.id).catch(() => {});
    notes = notes.filter(x => x.id !== n.id); all = all.filter(x => x.id !== n.id);
    cur = null; renderList(); renderEditor();
    toast('Deleted “' + (n.title || 'Untitled') + '”');
  });

  document.addEventListener('click', async e => {
    const item = e.target.closest('[data-note]');
    if (item) { open(item.dataset.note); return; }
    const wl = e.target.closest('[data-wl]');
    if (wl) {
      const t = wl.dataset.wl;
      const n = byTitle(t);
      if (n) { mode = 'read'; open(n.id); } else { const nn = await create(t, 'Other'); $('#nBody').focus(); toast('Created “' + nn.title + '”'); }
    }
  });

  // backup + restore
  $('#exportNotes').addEventListener('click', () => {
    const c = camp();
    const blob = new Blob([JSON.stringify({ app: 'dm-table', version: 2, exported: new Date().toISOString(), campaign: { name: c.name, kind: c.kind }, notes }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'dm-table-' + (c.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'notes') + '-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('#importNotes').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const list = Array.isArray(data) ? data : data.notes;
      if (!Array.isArray(list)) throw new Error('bad file');
      let added = 0, updated = 0;
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const n = { id: String(raw.id || uid()), title: String(raw.title || 'Untitled').slice(0, 120), cat: CATS.includes(raw.cat) ? raw.cat : 'Other',
          tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [], body: String(raw.body || ''), created: Number(raw.created) || Date.now(), updated: Number(raw.updated) || Date.now(), campaign: camp().id };
        const ex = all.find(x => x.id === n.id);
        if (ex && ex.campaign === n.campaign && ex.updated >= n.updated) continue;
        if (ex && ex.campaign !== n.campaign) n.id = uid(); // same note restored into another campaign: keep both
        else if (ex) { Object.assign(ex, n); updated++; await DB.put(ex); continue; }
        all.push(n); notes.push(n); added++;
        await DB.put(n);
      }
      renderList(); renderEditor();
      toast(`Restored into “${camp().name}”: ${added} new, ${updated} updated`);
    } catch { toast('That file isn’t a DM Table notes backup.'); }
  });

  // ---------- assistant ----------
  let aiMode = store.get('tt.aiMode', 'ask');
  let history = [];       // Gemini contents
  let busy = null;        // AbortController while a request runs
  const key = () => store.get('tt.gKey', '');
  const srdOnly = () => store.get('tt.srdOnly', true);
  $('#srdOnly').checked = srdOnly();
  $('#srdOnly').addEventListener('change', e => store.set('tt.srdOnly', e.target.checked));

  function setAiMode(m) {
    aiMode = m; store.set('tt.aiMode', m);
    $('#aiModeAsk').setAttribute('aria-pressed', String(m === 'ask'));
    $('#aiModeLook').setAttribute('aria-pressed', String(m === 'look'));
    $('#aiIn').placeholder = m === 'ask' ? 'Ask about rules, monsters, spells or your campaign…' : 'Monster, spell, item or rule name (no AI, no key needed)';
    $('#aiSend').textContent = m === 'ask' ? 'Send' : 'Search';
    renderChips();
  }
  $('#aiModeAsk').addEventListener('click', () => setAiMode('ask'));
  $('#aiModeLook').addEventListener('click', () => setAiMode('look'));
  $('#aiGear').addEventListener('click', () => {
    const open = $('#aiSettings').hidden;
    $('#aiSettings').hidden = !open;
    $('#aiGear').setAttribute('aria-expanded', String(open));
  });

  $('#gKey').value = key() ? '••••••••••••' : '';
  $('#gKeySave').addEventListener('click', async () => {
    const v = $('#gKey').value.trim();
    if (!v || /^•+$/.test(v)) return;
    store.set('tt.gKey', v);
    $('#gKey').value = '••••••••••••';
    await loadModels(true);
  });
  $('#gKeyForget').addEventListener('click', () => {
    store.del('tt.gKey'); store.del('tt.gModel');
    $('#gKey').value = '';
    $('#gModel').innerHTML = '<option value="">Save a key to load models</option>';
    toast('Key removed from this browser');
    renderChips();
  });
  $('#gModel').addEventListener('change', e => store.set('tt.gModel', e.target.value));
  $('#gModelRefresh').addEventListener('click', () => loadModels(true));

  // Pick a sensible default: the newest general "flash" model, else newest "pro".
  function rankModel(name) {
    const n = name.replace(/^models\//, '');
    if (/(image|tts|audio|live|embedding|aqa|imagen|veo|learnlm|computer-use|robotics|nano|gemma)/i.test(n)) return -1;
    const v = parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
    let s = v * 100;
    if (/flash/.test(n) && !/lite/.test(n)) s += 30;
    else if (/pro/.test(n)) s += 20;
    else if (/lite/.test(n)) s += 10;
    if (/(preview|exp)/.test(n)) s -= 15;
    if (/latest/.test(n)) s += 2;
    return s;
  }
  async function loadModels(announce) {
    if (!key()) return;
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key() } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error?.message || 'HTTP ' + r.status);
      const models = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && rankModel(m.name) >= 0)
        .sort((a, b) => rankModel(b.name) - rankModel(a.name));
      if (!models.length) throw new Error('No chat models are available for this key.');
      const saved = store.get('tt.gModel', '');
      const pick = models.find(m => m.name === saved) ? saved : models[0].name;
      $('#gModel').innerHTML = models.map(m => `<option value="${esc(m.name)}">${esc(m.displayName || m.name.replace(/^models\//, ''))}</option>`).join('');
      $('#gModel').value = pick;
      store.set('tt.gModel', pick);
      if (announce) { toast('Key works. Using ' + ($('#gModel').selectedOptions[0]?.textContent || pick)); $('#aiSettings').hidden = true; $('#aiGear').setAttribute('aria-expanded', 'false'); }
      renderChips();
    } catch (e) {
      $('#gModel').innerHTML = '<option value="">Couldn’t load models</option>';
      if (announce) addMsg('err', 'That key didn’t work: ' + e.message);
    }
  }

  // ---------- chat rendering ----------
  const chat = $('#chat');
  const scroll = () => { chat.scrollTop = chat.scrollHeight; };
  function addMsg(kind, content, isHtml) {
    const d = document.createElement('div');
    d.className = 'msg ' + kind;
    if (isHtml) d.innerHTML = content; else d.textContent = content;
    chat.appendChild(d); scroll();
    return d;
  }
  function addTool(text) {
    const d = document.createElement('div'); d.className = 'tool'; d.textContent = text;
    chat.appendChild(d); scroll(); return d;
  }
  function renderChips() {
    const n = curNote();
    let chips;
    if (aiMode === 'look') chips = ['Goblin', 'Fireball', 'Grappling', 'Bag of Holding'];
    else if (!key()) { $('#aiChips').innerHTML = `<button type="button" data-setup="1">Set up Gemini to use the assistant</button>`; return; }
    else chips = ['Stat block for a bandit captain', 'How does grappling work?', 'Ideas for a tavern encounter', ...(n && n.title ? [`What do my notes say about ${n.title}?`] : [])];
    $('#aiChips').innerHTML = chat.children.length > 2 ? '' : chips.map(c => `<button type="button" data-chip="${esc(c)}">${esc(c)}</button>`).join('');
  }
  $('#aiChips').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.setup) { $('#aiSettings').hidden = false; $('#aiGear').setAttribute('aria-expanded', 'true'); $('#gKey').focus(); return; }
    $('#aiIn').value = b.dataset.chip; submit();
  });

  // ---------- SRD (Open5e) ----------
  // Open5e can be slow on searches it hasn't cached, so wait up to 30 s and retry once before giving up.
  async function o5(path, signal, wait = 30000) {
    for (let attempt = 0; ; attempt++) {
      const c = new AbortController();
      let timedOut = false;
      const t = setTimeout(() => { timedOut = true; c.abort(); }, wait);
      const stop = () => c.abort();
      signal?.addEventListener('abort', stop);
      try {
        const r = await fetch(O5 + path, { signal: c.signal });
        if (r.status >= 500 && attempt === 0) continue;
        if (!r.ok) throw new Error('Open5e returned an error (' + r.status + ')');
        return await r.json();
      } catch (e) {
        if (signal?.aborted) throw new Error('stopped');
        if (attempt === 0 && (timedOut || e instanceof TypeError)) continue;
        if (timedOut) throw new Error('Open5e (the free rules database) didn’t answer in time. It may be busy; try again in a minute.');
        if (e instanceof TypeError) throw new Error('couldn’t reach Open5e (the free rules database). Check your connection and try again.');
        throw e;
      } finally { clearTimeout(t); signal?.removeEventListener('abort', stop); }
    }
  }
  const docKey = d => typeof d === 'string' ? d.replace(/\/$/, '').split('/').pop() : d?.key || null;
  const docName = d => typeof d === 'string' ? (d.includes('2024') ? 'SRD 5.2 (2024)' : d.includes('srd') ? 'SRD 5.1 (2014)' : d) : (d?.display_name || d?.name || '');
  const docOk = d => { if (!srdOnly()) return true; const k = docKey(d); return !k || SRD_DOCS.includes(k); };
  const TYPES = { creature: 'creatures', monster: 'creatures', spell: 'spells', item: 'items', equipment: 'items', weapon: 'items', armor: 'items', magic_item: 'magicitems', rule: 'rules' };

  async function searchSrd(query, type, signal) {
    query = String(query || '').trim().slice(0, 80);
    if (!query) return [];
    const docs = srdOnly() ? '&document__key__in=' + SRD_DOCS.join(',') : '';
    const ep = TYPES[String(type || '').toLowerCase()];
    let results = [];
    // Name matches are quick, so check every category at once; slow full-text search is only the fallback.
    const eps = ep ? [ep] : ['spells', 'creatures', 'magicitems', 'items', 'rules'];
    const byName = await Promise.allSettled(eps.map(e => o5(`${e}/?name__icontains=${encodeURIComponent(query)}&limit=10${docs}&fields=key,name,challenge_rating,level,rarity,category,document`, signal, 20000)
      .then(j => (j.results || []).filter(x => docOk(x.document)).map(x => ({ name: x.name, type: e, source: docName(x.document), ref: `${e}/${x.key}`,
        detail: e === 'creatures' ? `CR ${x.challenge_rating}` : e === 'spells' ? (x.level ? `level ${x.level}` : 'cantrip') : (x.rarity?.name || x.category?.name || '') })))));
    results = byName.flatMap(r => r.status === 'fulfilled' ? r.value : []);
    if (signal?.aborted) throw new Error('stopped');
    if (!results.length && byName.every(r => r.status === 'rejected')) throw byName[0].reason;
    if (!results.length) {
      const j = await o5(`search/?query=${encodeURIComponent(query)}&limit=25`, signal);
      results = (j.results || []).filter(r => docOk(r.document) && r.route && r.object_pk).map(r => ({
        name: r.object_name, type: r.object_model, source: docName(r.document),
        ref: r.route.replace(/^v2\//, '').replace(/\/$/, '') + '/' + r.object_pk,
        snippet: String(r.text || '').replace(/\s+/g, ' ').slice(0, 160),
      }));
    }
    // exact name matches first
    const ql = query.toLowerCase();
    const rank = x => (x.name?.toLowerCase() === ql ? 4 : 0) + (x.name?.toLowerCase().startsWith(ql) ? 2 : 0) + (/2024/.test(x.source) ? 1 : 0);
    results.sort((a, b) => rank(b) - rank(a));
    return results.slice(0, 10);
  }

  const T = s => String(s ?? '').trim();
  const signed = n => (n >= 0 ? '+' : '') + n;
  const titleCase = s => String(s).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  // Turn an Open5e entry into (a) compact data for the model and (b) a card for the DM.
  function compact(kind, x) {
    const src = docName(x.document);
    if (kind === 'creatures') {
      const order = a => a.slice().sort((p, q) => (p.order_in_statblock ?? 0) - (q.order_in_statblock ?? 0));
      const acts = order(x.actions || []);
      const group = t => acts.filter(a => (a.action_type || 'ACTION') === t).map(a => ({ name: a.name, desc: T(a.desc) }));
      const ri = x.resistances_and_immunities || {};
      const senses = [['darkvision', x.darkvision_range], ['blindsight', x.blindsight_range], ['tremorsense', x.tremorsense_range], ['truesight', x.truesight_range]]
        .filter(s => s[1]).map(s => `${s[0]} ${s[1]} ft.`).concat(`passive Perception ${x.passive_perception}`).join(', ');
      const speed = Object.entries(x.speed || {}).filter(([k, v]) => k !== 'unit' && v && v !== true).map(([k, v]) => (k === 'walk' ? '' : k + ' ') + v + ' ft.').join(', ');
      return {
        name: x.name, source: src,
        size: x.size?.name, type: x.type?.name, alignment: x.alignment,
        armor_class: x.armor_class + (x.armor_detail ? ` (${x.armor_detail})` : ''),
        hit_points: `${x.hit_points}${x.hit_dice ? ` (${x.hit_dice})` : ''}`,
        speed, ability_scores: x.ability_scores, saving_throws: x.saving_throws, skills: x.skill_bonuses,
        damage_vulnerabilities: ri.damage_vulnerabilities_display || undefined,
        damage_resistances: ri.damage_resistances_display || undefined,
        damage_immunities: ri.damage_immunities_display || undefined,
        condition_immunities: ri.condition_immunities_display || undefined,
        senses, languages: x.languages?.as_string || '—',
        challenge: `${x.challenge_rating} (${x.experience_points ?? '?'} XP)`,
        traits: (x.traits || []).map(t => ({ name: t.name, desc: T(t.desc) })),
        actions: group('ACTION'), bonus_actions: group('BONUS_ACTION'), reactions: group('REACTION'), legendary_actions: group('LEGENDARY_ACTION'),
      };
    }
    if (kind === 'spells') {
      const comps = [x.verbal && 'V', x.somatic && 'S', x.material && `M (${x.material_specified || 'material'})`].filter(Boolean).join(', ');
      return { name: x.name, source: src, level: x.level, school: x.school?.name, casting_time: titleCase(x.casting_time || ''), range: x.range_text, components: comps,
        duration: (x.concentration ? 'Concentration, ' : '') + titleCase(x.duration || ''), ritual: x.ritual, classes: (x.classes || []).map(c => c.name).join(', '),
        description: T(x.desc), at_higher_levels: T(x.higher_level) || undefined };
    }
    if (kind === 'items' || kind === 'magicitems') {
      return { name: x.name, source: src, category: x.category?.name, rarity: x.rarity?.name, requires_attunement: x.requires_attunement ? (x.attunement_detail || true) : undefined,
        cost: x.cost, weight: x.weight ? `${x.weight} ${x.weight_unit || 'lb'}` : undefined, description: T(x.desc).slice(0, 4000),
        weapon: x.weapon ? { damage: x.weapon.damage_dice, type: x.weapon.damage_type?.name, properties: (x.weapon.properties || []).map(p => p.property?.name || p.name).filter(Boolean) } : undefined,
        armor: x.armor ? { ac: x.armor.ac_display || x.armor.ac_base, category: x.armor.category } : undefined };
    }
    return { name: x.name, source: src, text: T(x.desc || x.text || x.description || '').slice(0, 6000) };
  }

  function card(kind, c) {
    const P = (label, v) => v ? `<p><b>${esc(label)}</b> ${esc(v)}</p>` : '';
    const list = (title, arr) => arr && arr.length ? `${title ? `<hr><b style="color:var(--gold)">${esc(title)}</b>` : ''}${arr.map(a => `<p><b><i>${esc(a.name)}.</i></b> ${esc(a.desc)}</p>`).join('')}` : '';
    let h = `<h4>${esc(c.name)}</h4>`;
    if (kind === 'creatures') {
      const ab = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'];
      const sc = c.ability_scores || {};
      const fmtMods = o => o && Object.keys(o).length ? Object.entries(o).map(([k, v]) => `${titleCase(k).slice(0, k.length > 3 && ab.includes(k) ? 3 : 99)} ${signed(v)}`).join(', ') : '';
      h += `<div class="sub">${esc([c.size, c.type].filter(Boolean).join(' ').toLowerCase())}${c.alignment ? ', ' + esc(c.alignment) : ''}</div>`;
      h += P('Armor Class', c.armor_class) + P('Hit Points', c.hit_points) + P('Speed', c.speed);
      h += `<hr><div class="abil">${ab.map(a => { const v = sc[a] ?? 10; return `<div><b>${a.slice(0, 3).toUpperCase()}</b>${v} (${signed(Math.floor((v - 10) / 2))})</div>`; }).join('')}</div><hr>`;
      h += P('Saving Throws', fmtMods(c.saving_throws)) + P('Skills', fmtMods(c.skills)) + P('Damage Vulnerabilities', c.damage_vulnerabilities) + P('Damage Resistances', c.damage_resistances)
        + P('Damage Immunities', c.damage_immunities) + P('Condition Immunities', c.condition_immunities) + P('Senses', c.senses) + P('Languages', c.languages) + P('Challenge', c.challenge);
      h += list('', c.traits) + list('Actions', c.actions) + list('Bonus Actions', c.bonus_actions) + list('Reactions', c.reactions) + list('Legendary Actions', c.legendary_actions);
    } else if (kind === 'spells') {
      h += `<div class="sub">${c.level ? `Level ${c.level} ${esc(c.school || '')}` : `${esc(c.school || '')} cantrip`}${c.ritual ? ' (ritual)' : ''}</div>`;
      h += P('Casting Time', c.casting_time) + P('Range', c.range) + P('Components', c.components) + P('Duration', c.duration) + P('Classes', c.classes);
      h += `<hr><div class="md">${md(c.description)}</div>` + (c.at_higher_levels ? `<p><b><i>At Higher Levels.</i></b> ${esc(c.at_higher_levels)}</p>` : '');
    } else if (kind === 'items' || kind === 'magicitems') {
      h += `<div class="sub">${esc([c.category, c.rarity].filter(Boolean).join(', '))}${c.requires_attunement ? ' (requires attunement' + (typeof c.requires_attunement === 'string' ? ' ' + esc(c.requires_attunement) : '') + ')' : ''}</div>`;
      if (c.weapon) h += P('Damage', [c.weapon.damage, c.weapon.type].filter(Boolean).join(' ')) + P('Properties', c.weapon.properties.join(', '));
      if (c.armor) h += P('AC', c.armor.ac);
      h += P('Cost', c.cost) + P('Weight', c.weight) + (c.description ? `<div class="md">${md(c.description)}</div>` : '');
    } else {
      h += `<div class="md">${md(c.text)}</div>`;
    }
    h += `<div class="src"><span>${esc(c.source || 'Open5e')}</span><button type="button" data-savecard="1">Save to notes</button></div>`;
    const d = document.createElement('div');
    d.className = 'card'; d.innerHTML = h;
    d._data = { kind, c };
    chat.appendChild(d); scroll();
    return d;
  }

  function cardToMarkdown(kind, c) {
    const lines = [`# ${c.name}`, `*${c.source}*`, ''];
    const skip = new Set(['name', 'source', 'traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions', 'description', 'text', 'ability_scores', 'at_higher_levels']);
    if (c.ability_scores) lines.push('| STR | DEX | CON | INT | WIS | CHA |', '|---|---|---|---|---|---|', '| ' + ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'].map(a => c.ability_scores[a]).join(' | ') + ' |', '');
    for (const [k, v] of Object.entries(c)) {
      if (skip.has(k) || v == null || v === '' || v === false) continue;
      const val = typeof v === 'object' ? Object.entries(v).map(([a, b]) => `${titleCase(a)} ${typeof b === 'number' ? signed(b) : Array.isArray(b) ? b.join(', ') : b}`).join(', ') : v;
      if (val) lines.push(`**${titleCase(k)}:** ${val}`);
    }
    if (c.description) lines.push('', c.description);
    if (c.at_higher_levels) lines.push('', `**At Higher Levels.** ${c.at_higher_levels}`);
    if (c.text) lines.push('', c.text);
    for (const [k, t] of [['traits', ''], ['actions', 'Actions'], ['bonus_actions', 'Bonus Actions'], ['reactions', 'Reactions'], ['legendary_actions', 'Legendary Actions']]) {
      if (!c[k] || !c[k].length) continue;
      if (t) lines.push('', `## ${t}`);
      else lines.push('');
      c[k].forEach(a => lines.push(`**${a.name}.** ${a.desc}`, ''));
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  chat.addEventListener('click', async e => {
    const sv = e.target.closest('[data-savecard]');
    if (sv) {
      const { kind, c } = sv.closest('.card')._data;
      const cat = kind === 'creatures' ? 'NPCs' : kind === 'items' || kind === 'magicitems' ? 'Items' : 'Lore';
      let n = byTitle(c.name);
      if (!n) { n = { id: uid(), title: c.name, cat, tags: ['srd'], body: '', created: Date.now(), updated: Date.now() }; }
      n.body = n.body ? n.body.trimEnd() + '\n\n' + cardToMarkdown(kind, c) : cardToMarkdown(kind, c);
      await saveNote(n); renderList();
      sv.textContent = 'Saved ✓'; sv.disabled = true;
      return;
    }
    const undo = e.target.closest('[data-undo]');
    if (undo) {
      const snap = undoSnaps.get(undo.dataset.undo);
      if (!snap) return;
      if (snap.before) { const n = notes.find(x => x.id === snap.before.id); Object.assign(n, snap.before); await DB.put(n); }
      else { notes = notes.filter(x => x.id !== snap.id); all = all.filter(x => x.id !== snap.id); await DB.del(snap.id).catch(() => {}); if (cur === snap.id) cur = null; }
      undoSnaps.delete(undo.dataset.undo);
      undo.replaceWith(document.createTextNode(' (undone)'));
      renderList(); renderEditor();
      return;
    }
    const lk = e.target.closest('[data-look]');
    if (lk) { lk.disabled = true; await showEntry(lk.dataset.look); lk.disabled = false; return; }
    const sn = e.target.closest('[data-shownote]');
    if (sn) { const n = byTitle(sn.dataset.shownote); if (n) noteCard(n); return; }
    const sh = e.target.closest('[data-showho]');
    if (sh) { const h = TT.handouts?.get(sh.dataset.showho); if (h) handoutCard(h); return; }
    const np = e.target.closest('[data-npc]');
    if (np) { npcAction(np); return; }
  });

  async function fetchEntry(ref, signal) {
    if (!/^[a-z]+\/[\w.\-]+$/i.test(ref)) throw new Error('Unknown reference ' + ref);
    const kind = ref.split('/')[0];
    const x = await o5(ref + '/', signal);
    return { kind, c: compact(kind, x) };
  }
  async function showEntry(ref) {
    try { const { kind, c } = await fetchEntry(ref); card(kind, c); }
    catch (e) { addMsg('err', 'Couldn’t load that entry: ' + e.message); }
  }

  // ---------- notes search for the assistant ----------
  function searchNotes(query) {
    const words = String(query || '').toLowerCase().split(/\W+/).filter(w => w.length > 1);
    if (!words.length) return [];
    return notes.map(n => {
      const t = n.title.toLowerCase(), g = n.tags.join(' ').toLowerCase(), b = n.body.toLowerCase();
      let s = 0, first = -1;
      for (const w of words) {
        if (t.includes(w)) s += 6;
        if (g.includes(w)) s += 3;
        let i = b.indexOf(w), c = 0;
        if (i >= 0 && (first < 0 || i < first)) first = i;
        while (i >= 0 && c < 20) { c++; i = b.indexOf(w, i + w.length); }
        s += c;
      }
      const st = Math.max(0, first - 80);
      return { s, title: n.title, category: n.cat, tags: n.tags, snippet: n.body.slice(st, st + 280).replace(/\s+/g, ' ') };
    }).filter(r => r.s > 0).sort((a, b) => b.s - a.s).slice(0, 8).map(({ s, ...r }) => r);
  }

  // ---------- tools the model can call ----------
  const FUNCS = [
    { name: 'search_notes', description: "Keyword search across the DM's campaign notes (NPCs, places, factions, lore, session recaps). Returns titles and snippets.", parameters: { type: 'object', properties: { query: { type: 'string', description: 'Keywords, e.g. a name or topic' } }, required: ['query'] } },
    { name: 'read_note', description: 'Read the full text of one campaign note by its exact title.', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
    { name: 'search_srd', description: 'Search the D&D 5e System Reference Document (2014 and 2024 rules) via Open5e for monsters, spells, items, magic items, conditions and rules. Returns names with a ref to pass to get_srd_entry.', parameters: { type: 'object', properties: { query: { type: 'string', description: 'Name or topic, e.g. "bandit captain", "fireball", "grappling"' }, type: { type: 'string', enum: ['any', 'creature', 'spell', 'item', 'magic_item', 'rule'], description: 'Narrow the search when you know the kind of thing' } }, required: ['query'] } },
    { name: 'get_srd_entry', description: 'Fetch the full official text of one SRD entry (stat block, spell, item or rule) using a ref from search_srd. The DM is shown a formatted card automatically.', parameters: { type: 'object', properties: { ref: { type: 'string', description: 'ref value from search_srd, e.g. "creatures/srd_goblin"' } }, required: ['ref'] } },
    { name: 'search_handouts', description: "Search the DM's handout gallery (maps, portraits, letters, item pictures) by name or description. You only get names and descriptions, not the images. Matching handouts are shown to the DM as thumbnails automatically.", parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    { name: 'save_note', description: 'Create or update a campaign note. Only call this when the DM explicitly asks to save, write down, add to, or update their notes.', parameters: { type: 'object', properties: { title: { type: 'string' }, category: { type: 'string', enum: CATS }, content: { type: 'string', description: 'Markdown text' }, mode: { type: 'string', enum: ['create', 'append', 'replace'], description: 'append adds to the end of an existing note; replace overwrites it' } }, required: ['title', 'content'] } },
  ];

  const undoSnaps = new Map();
  async function runTool(name, args, signal) {
    switch (name) {
      case 'search_notes': {
        addTool(`Searched your notes for “${args.query}”`);
        const r = searchNotes(args.query);
        return r.length ? { results: r } : { results: [], note: 'No matching notes.' };
      }
      case 'read_note': {
        const n = byTitle(args.title) || notes.find(x => x.title.toLowerCase().includes(String(args.title || '').toLowerCase()));
        addTool(n ? `Read your note “${n.title}”` : `Looked for a note called “${args.title}”`);
        return n ? { title: n.title, category: n.cat, tags: n.tags, content: n.body.slice(0, 20000) } : { error: 'No note with that title.' };
      }
      case 'search_srd': {
        addTool(`Searched the SRD for “${args.query}”`);
        const r = await searchSrd(args.query, args.type === 'any' ? '' : args.type, signal);
        return r.length ? { results: r } : { results: [], note: srdOnly() ? 'Not found in the official SRD. It may be from a non-SRD book.' : 'Not found.' };
      }
      case 'get_srd_entry': {
        const { kind, c } = await fetchEntry(String(args.ref || ''), signal);
        card(kind, c);
        return c;
      }
      case 'search_handouts': {
        const r = await (TT.handouts?.search(args.query) || []);
        addTool(`Searched your handouts for “${args.query}”`);
        r.slice(0, 4).forEach(h => handoutCard(h));
        return r.length ? { results: r.slice(0, 10).map(h => ({ name: h.name, description: h.desc || '' })) } : { results: [], note: 'No matching handouts.' };
      }
      case 'save_note': {
        const title = String(args.title || '').trim().slice(0, 120) || 'Untitled';
        const m = args.mode || 'create';
        let n = byTitle(title);
        const sid = uid();
        if (n) {
          undoSnaps.set(sid, { before: { ...n, tags: [...n.tags] } });
          n.body = m === 'replace' ? String(args.content || '') : (n.body.trimEnd() + '\n\n' + String(args.content || '')).trim();
          if (args.category && CATS.includes(args.category)) n.cat = args.category;
        } else {
          n = { id: uid(), title, cat: CATS.includes(args.category) ? args.category : 'Other', tags: [], body: String(args.content || ''), created: Date.now(), updated: Date.now() };
          undoSnaps.set(sid, { id: n.id });
        }
        await saveNote(n); renderList(); if (cur === n.id) renderEditor();
        const t = addTool(`${undoSnaps.get(sid).before ? 'Updated' : 'Created'} note “${n.title}”`);
        t.insertAdjacentHTML('beforeend', ` <button type="button" class="small" data-note="${esc(n.id)}">Open</button><button type="button" class="undo" data-undo="${sid}">Undo</button>`);
        return { ok: true, title: n.title };
      }
    }
    return { error: 'Unknown tool' };
  }

  function systemPrompt() {
    const n = curNote();
    const index = notes.slice().sort((a, b) => b.updated - a.updated).slice(0, 300).map(x => `- ${x.title} [${x.cat}]`).join('\n');
    const c = camp();
    return `You are the Dungeon Master's assistant inside DM Table, used while prepping and running D&D 5th edition games. Only the DM sees this chat, so spoilers are fine. Be concise and table-ready.

The DM is working on the ${c.kind === 'oneshot' ? 'one-shot' : 'campaign'} "${c.name}". The notes tools only see this ${c.kind === 'oneshot' ? 'one-shot' : 'campaign'}'s notes.

Rules, monsters, spells, items and conditions:
- Look them up with search_srd, then get_srd_entry. Base official numbers and wording only on what the tools return. Never invent official stats.
- ${srdOnly() ? 'Searches cover only the official SRD (2014 SRD 5.1 and 2024 SRD 5.2). Many monsters, spells and subclasses from published books are not in the SRD. If something isn\'t found, say so plainly and, if helpful, offer a homebrew version clearly labelled as homebrew.' : 'Searches include third-party Open5e books as well as the official SRD. Always say which book an entry comes from.'}
- When the 2014 and 2024 versions differ, say which one you're quoting.
- Content from non-SRD books such as Xanathar's Guide to Everything, Tasha's Cauldron of Everything, Volo's, Mordenkainen's or Monsters of the Multiverse isn't available to you. Don't reproduce it from memory. Say it's in that book and suggest the DM open it on D&D Beyond (or their copy), unless their own notes contain it.
- The DM already sees a formatted card for every get_srd_entry result, so don't repeat the whole stat block. Give the key points, tactics, or the direct answer.

The DM's campaign:
- Use search_notes and read_note for anything about their world, characters, places, factions or past sessions. Their notes are canon: don't contradict them. If the notes don't cover something, say so, then offer ideas clearly marked as suggestions.
- Only call save_note when the DM asks you to save, write down, or update a note.

Handouts: the DM keeps pictures (maps, portraits, letters, items) in a handout gallery. Use search_handouts to find one by name or description; you can't see the images themselves. The DM shows them to players from the Table tab.${handoutIndex()}

Formatting: short Markdown (headings, bullets, bold). Refer to notes as [[Note Title]] so they become links.

${n ? `The DM currently has the note "${n.title}" [${n.cat}] open.` : 'No note is open right now.'}
Notes in this campaign (${notes.length}):
${index || '(none yet)'}`;
  }

  async function gemini(contents, signal) {
    const model = store.get('tt.gModel', '') || 'models/gemini-flash-latest';
    const url = `https://generativelanguage.googleapis.com/v1beta/${model}:generateContent`;
    const r = await fetch(url, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key() },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt() }] }, contents, tools: [{ functionDeclarations: FUNCS }], generationConfig: { temperature: 0.6 } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const m = j.error?.message || 'HTTP ' + r.status;
      if (r.status === 429) throw new Error('Gemini rate limit reached. Wait a minute and try again. (' + m + ')');
      throw new Error(m);
    }
    return j;
  }

  async function ask(text) {
    if (!key()) {
      addMsg('err', 'Add a Gemini API key first (⚙ above). Or switch to “Look up”, which works without one.');
      $('#aiSettings').hidden = false;
      return;
    }
    addMsg('user', text);
    history.push({ role: 'user', parts: [{ text }] });
    const thinking = addTool('Thinking…');
    busy = new AbortController();
    $('#aiSend').textContent = 'Stop';
    try {
      for (let step = 0; step < 10; step++) {
        const j = await gemini(history, busy.signal);
        const cand = j.candidates?.[0];
        const content = cand?.content;
        if (!content || !content.parts) {
          const why = j.promptFeedback?.blockReason || cand?.finishReason || 'no answer';
          throw new Error('Gemini returned no answer (' + why + ').');
        }
        history.push({ role: 'model', parts: content.parts });
        const calls = content.parts.filter(p => p.functionCall);
        if (!calls.length) {
          const out = content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
          addMsg('bot', md(out || '(no text)'), true);
          break;
        }
        const responses = [];
        for (const p of calls) {
          const fc = p.functionCall;
          let result;
          try { result = await runTool(fc.name, fc.args || {}, busy.signal); }
          catch (e) { if (e.name === 'AbortError') throw e; result = { error: e.message }; addTool(`Lookup failed: ${e.message}`); }
          responses.push({ functionResponse: { name: fc.name, ...(fc.id ? { id: fc.id } : {}), response: { result } } });
        }
        history.push({ role: 'user', parts: responses });
        if (step === 9) addMsg('err', 'Stopped after too many lookups in a row. Try a more specific question.');
      }
    } catch (e) {
      if (e.name === 'AbortError') addTool('Stopped.');
      else addMsg('err', e.message);
      // keep history valid: drop a dangling model turn that asked for tools we didn't answer
      while (history.length && history[history.length - 1].role === 'model' && history[history.length - 1].parts.some(p => p.functionCall)) history.pop();
    } finally {
      thinking.remove();
      busy = null;
      $('#aiSend').textContent = 'Send';
      if (history.length > 60) history = history.slice(-40).filter((m, i, a) => !(i === 0 && m.role !== 'user'));
      renderChips();
    }
  }

  // Look up: your own notes and handouts first, then the official SRD.
  async function lookup(text) {
    addMsg('user', text);
    const lc = text.trim().toLowerCase();
    const mine = searchNotes(text).slice(0, 5);
    const hs = ((await TT.handouts?.search(text)) || []).slice(0, 5);
    const exactNote = byTitle(text), exactH = hs.find(h => h.name.trim().toLowerCase() === lc);
    if (exactNote) noteCard(exactNote);
    if (exactH) handoutCard(exactH);
    const t = addTool('Searching the SRD…');
    let r = [];
    try { r = await searchSrd(text, ''); }
    catch (e) { t.remove(); if (!exactNote && !exactH) addMsg('err', 'SRD lookup failed: ' + e.message); listMine(); return; }
    t.remove();
    const srdExact = r.filter(x => x.name.toLowerCase() === lc);
    const srdOne = (srdExact.length >= 1 && new Set(srdExact.map(x => x.type)).size === 1 && srdExact.length <= 2) || r.length === 1;
    const restMine = mine.filter(n => n.title !== exactNote?.title), restH = hs.filter(h => h !== exactH);
    function listMine(head = 'In your notes') {
      const h = (restMine.length ? `<p class="small muted" style="margin:4px 0">${head}:</p>` + restMine.map(n => `<p><button type="button" class="small" data-shownote="${esc(n.title)}">${esc(n.title)}</button> <span class="muted small">${esc(n.category)}${n.snippet ? ' · ' + esc(n.snippet.slice(0, 80)) + '…' : ''}</span></p>`).join('') : '')
        + (restH.length ? `<p class="small muted" style="margin:4px 0">Handouts:</p>` + restH.map(x => `<p><button type="button" class="small" data-showho="${esc(x.id)}">🖼 ${esc(x.name)}</button>${x.desc ? ` <span class="muted small">${esc(x.desc.slice(0, 80))}</span>` : ''}</p>`).join('') : '');
      if (h) addMsg('bot', h, true);
    }
    if (!r.length && !mine.length && !hs.length) { addMsg('bot', `<p>Nothing found for “${esc(text)}” in your notes, handouts${srdOnly() ? ' or the free SRD. Content from books like Xanathar’s or Tasha’s isn’t in the SRD; paste what you use into a note and it’ll show up here.' : ' or the SRD.'}</p>${ddbLink(text)}`, true); return; }
    if (!exactNote && !exactH && srdOne && r.length) { await showEntry((srdExact[0] || r[0]).ref); listMine('Also in your notes'); return; }
    listMine(exactNote || exactH ? 'Also in your notes' : 'In your notes');
    if (r.length && !(exactNote || exactH) || srdExact.length) {
      const show = (exactNote || exactH) ? (srdExact.length ? srdExact : []) : r;
      if (show.length) addMsg('bot', `<p class="small muted" style="margin:4px 0">${exactNote || exactH ? 'Also in the SRD' : 'In the SRD'}:</p>` + show.map(x => `<p><button type="button" class="small" data-look="${esc(x.ref)}">${esc(x.name)}</button> <span class="muted small">${esc([x.type, x.detail, x.source].filter(Boolean).join(' · '))}</span></p>`).join('') + ddbLink(text), true);
    }
  }
  function noteCard(n) {
    const body = n.body.length > 5000 ? n.body.slice(0, 5000) + '\n\n…' : n.body;
    addMsg('bot', `<div class="card"><h4>${esc(n.title)}</h4><div class="sub">Your note · ${esc(n.cat)}${n.tags.length ? ' · ' + esc(n.tags.join(', ')) : ''}</div><div class="md">${md(body) || '<p class="muted">(empty)</p>'}</div><div class="src"><button type="button" class="small" data-note="${esc(n.id)}">Open note</button></div></div>`, true);
  }
  function handoutCard(h) {
    const u = TT.handouts?.url(h.id);
    addMsg('bot', `<div class="card ho-card">${u ? `<img src="${esc(u)}" alt="${esc(h.name)}">` : ''}<h4>${esc(h.name)}</h4><div class="sub">Handout</div>${h.desc ? `<p>${esc(h.desc)}</p>` : ''}<div class="src"><button type="button" class="small" data-hoshow="${esc(h.id)}">Show to players</button><button type="button" class="small" data-hoopen="${esc(h.id)}">Open in Table tab</button></div></div>`, true);
  }
  function handoutIndex() {
    const l = TT.handouts?.list() || [];
    return l.length ? '\nHandouts in this campaign: ' + l.slice(0, 150).map(h => h.name).join('; ') : '';
  }

  // Books you own on D&D Beyond (Xanathar's, Tasha's…) open there in a new tab.
  const ddbLink = q => `<p class="small"><a href="https://www.dndbeyond.com/search?q=${encodeURIComponent(q)}" target="_blank" rel="noopener">Search D&amp;D Beyond for “${esc(q)}” ↗</a> <span class="muted">for books you own there</span></p>`;

  function submit() {
    if (busy) { busy.abort(); return; }
    const text = $('#aiIn').value.trim();
    if (!text) return;
    $('#aiIn').value = '';
    $('#aiChips').innerHTML = '';
    if (aiMode === 'look') lookup(text); else ask(text);
  }
  $('#aiForm').addEventListener('submit', e => { e.preventDefault(); submit(); });
  $('#aiIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  $('#aiClear').addEventListener('click', () => { if (busy) busy.abort(); history = []; chat.innerHTML = ''; renderChips(); });
  $('#askAbout').addEventListener('click', () => {
    const n = curNote(); if (!n) return;
    setAiMode('ask');
    $('#aiIn').value = `Read my note “${n.title}” and suggest what I could add or tie into the rest of my campaign.`;
    $('#aiIn').focus();
  });

  // ---------- campaigns & one-shots ----------
  function renderCampaigns() {
    const l = TT.campaigns.list(), c = camp();
    const opt = x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`;
    const camps = l.filter(x => x.kind !== 'oneshot'), shots = l.filter(x => x.kind === 'oneshot');
    $('#campSel').innerHTML = (camps.length ? `<optgroup label="Campaigns">${camps.map(opt).join('')}</optgroup>` : '')
      + (shots.length ? `<optgroup label="One-shots">${shots.map(opt).join('')}</optgroup>` : '')
      + `<option value="__manage">＋ New or manage…</option>`;
    $('#campSel').value = c.id;
    $('#impTarget').textContent = c.name;
    if (!$('#campDlg').hidden) renderCampDlg();
  }
  $('#campSel').addEventListener('change', e => {
    const v = e.target.value;
    if (v === '__manage') { e.target.value = camp().id; openDlg('campDlg'); renderCampDlg(); $('#campName').focus(); }
    else TT.campaigns.set(v);
  });
  window.addEventListener('campaignchange', () => {
    scope();
    const last = store.get('tt.curNote.' + camp().id, null);
    cur = last && notes.some(n => n.id === last) ? last : null;
    q = ''; $('#nq').value = ''; catFilter = ''; $('#ncat').value = '';
    if (busy) busy.abort();
    history = []; chat.innerHTML = '';
    renderCampaigns(); renderList(); renderEditor(); renderChips();
  });

  function openDlg(id) { $('#' + id).hidden = false; document.body.classList.add('dlg-open'); }
  function closeDlg(id) { $('#' + id).hidden = true; if (!document.querySelector('.gate.dlg:not([hidden])')) document.body.classList.remove('dlg-open'); }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { const d = document.querySelector('.gate.dlg:not([hidden])'); if (d) { e.stopImmediatePropagation(); closeDlg(d.id); } } }, true);

  let campDelArmed = null;
  function renderCampDlg() {
    const l = TT.campaigns.list(), curId = camp().id;
    $('#campList').innerHTML = l.map(c => {
      const n = all.filter(x => x.campaign === c.id).length;
      return `<div class="camp-row${c.id === curId ? ' on' : ''}">
        <input type="text" value="${esc(c.name)}" data-campname="${esc(c.id)}" aria-label="Name" maxlength="60">
        <select data-campkind="${esc(c.id)}" aria-label="Type"><option value="campaign"${c.kind !== 'oneshot' ? ' selected' : ''}>Campaign</option><option value="oneshot"${c.kind === 'oneshot' ? ' selected' : ''}>One-shot</option></select>
        <span class="muted small" title="${esc(TT.backup?.last(c.id) || '')}">${n} note${n === 1 ? '' : 's'}</span>
        <button type="button" class="small" data-campbak="${esc(c.id)}" title="${esc(TT.backup?.last(c.id) || '')}">Back up</button>
        ${c.id === curId ? '<span class="pill">Open</span>' : `<button type="button" class="small" data-campopen="${esc(c.id)}">Open</button>`}
        <button type="button" class="small danger" data-campdel="${esc(c.id)}"${l.length < 2 ? ' disabled title="You need at least one"' : ''}>${campDelArmed === c.id ? `Delete ${n} note${n === 1 ? '' : 's'} too?` : 'Delete'}</button>
      </div>`;
    }).join('');
  }
  $('#campList').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.campname) { TT.campaigns.update(t.dataset.campname, { name: t.value.trim().slice(0, 60) || 'Untitled' }); }
    if (t.dataset.campkind) { TT.campaigns.update(t.dataset.campkind, { kind: t.value }); }
  });
  $('#campList').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.campopen) { TT.campaigns.set(b.dataset.campopen); closeDlg('campDlg'); return; }
    const id = b.dataset.campdel; if (!id) return;
    if (campDelArmed !== id) { campDelArmed = id; renderCampDlg(); setTimeout(() => { if (campDelArmed === id) { campDelArmed = null; if (!$('#campDlg').hidden) renderCampDlg(); } }, 4000); return; }
    campDelArmed = null;
    const gone = all.filter(n => n.campaign === id);
    for (const n of gone) await DB.del(n.id).catch(() => {});
    all = all.filter(n => n.campaign !== id);
    const name = TT.campaigns.list().find(c => c.id === id)?.name;
    const wasCurrent = camp().id === id;
    TT.campaigns.remove(id);
    if (!wasCurrent) { scope(); renderCampaigns(); }
    renderCampDlg();
    toast(`Deleted “${name}” and ${gone.length} note${gone.length === 1 ? '' : 's'}`);
  });
  $('#campAdd').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#campName').value.trim(); if (!name) { $('#campName').focus(); return; }
    const c = TT.campaigns.add(name, $('#campKind').value);
    $('#campName').value = '';
    TT.campaigns.set(c.id);
    closeDlg('campDlg');
    toast(`Created “${c.name}”`);
  });
  $('#campClose').addEventListener('click', () => closeDlg('campDlg'));

  // ---------- import existing notes ----------
  const LIBS = {
    mammoth: ['https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js', 'sha384-/cXAMbzovUIKbBERjPmR3SnPTh8siWr5lsvFYj1Uq4XP0yaJUZJmsh0YXyGv5P0y'],
    JSZip: ['https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG'],
  };
  const lib = name => window[name] ? Promise.resolve(window[name]) : new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = LIBS[name][0]; sc.integrity = LIBS[name][1]; sc.crossOrigin = 'anonymous';
    sc.onload = () => res(window[name]); sc.onerror = () => rej(new Error('couldn’t load the ' + name + ' reader'));
    document.head.appendChild(sc);
  });
  TT.loadLib = lib;

  // PDF reader (Mozilla pdf.js). It's an ES module, so fetch it with an integrity check and import it from a blob.
  const PDFJS = {
    main: ['https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs', 'sha384-6MTG6VynDVMfHzijur0VKc9BdrA6HaXHZd+pK6iGWh2acDj3CibR0CRwHizMoy1N'],
    worker: ['https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.min.mjs', 'sha384-/+r9qqXFj/8aZJ0d2yiuf6sqAR9T1UyN6NdZoI8cMvzccicdUNx62wDS8JsPedce'],
  };
  let pdfjsP = null;
  function pdfjs() {
    return pdfjsP ||= (async () => {
      const blobUrl = async ([url, integrity]) => {
        const r = await fetch(url, { integrity, mode: 'cors', credentials: 'omit' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return URL.createObjectURL(new Blob([await r.text()], { type: 'text/javascript' }));
      };
      const [main, worker] = await Promise.all([blobUrl(PDFJS.main), blobUrl(PDFJS.worker)]);
      const m = await import(main);
      m.GlobalWorkerOptions.workerSrc = worker;
      return m;
    })().catch(e => { pdfjsP = null; throw new Error('couldn’t load the PDF reader (' + e.message + ')'); });
  }

  // Rebuild a page's lines from where the text sits, not the order it's stored in: many PDFs store
  // ligatures, kerned pairs and justified words as separate pieces, sometimes out of order.
  function layoutLines(items, view) {
    const runs = [];
    for (const it of items) {
      if (typeof it.str !== 'string' || !it.str.trim()) continue;
      const [a, b, c, d, x, y] = it.transform;
      if (Math.abs(b) > Math.abs(a) * 0.2 || Math.abs(c) > Math.abs(d) * 0.2) continue;   // skip rotated text (stamps, margin labels)
      const size = Math.round(Math.hypot(c, d) * 10) / 10 || it.height || 10;
      runs.push({ str: it.str, x, y, x1: x + (it.width || size * 0.5 * it.str.length), size });
    }
    if (!runs.length) return [];
    // columns: find a vertical gutter in the middle of the page that text pieces never cross
    const [vx0, , vx1] = view || [0, 0, 612, 792];
    const bins = new Array(Math.ceil((vx1 - vx0) / 2) + 1).fill(0);
    const body = runs.filter(r => r.str.trim().length > 1);
    body.forEach(r => { for (let i = Math.max(0, Math.floor((r.x - vx0) / 2)); i <= Math.min(bins.length - 1, Math.floor((r.x1 - vx0) / 2)); i++) bins[i]++; });
    let gutter = null, best = 0;
    for (let i = Math.floor(bins.length * 0.25); i < Math.floor(bins.length * 0.75); i++) {
      if (bins[i] > body.length * 0.02) continue;
      const gx = vx0 + i * 2;
      const score = Math.min(body.filter(r => r.x1 <= gx).length, body.filter(r => r.x >= gx).length);
      if (score > best && score >= 3) { best = score; gutter = gx; }
    }
    // rows: pieces that share a baseline (small offsets allowed for superscripts and jitter)
    runs.sort((p, q) => q.y - p.y || p.x - q.x);
    const rows = [];
    for (const r of runs) {
      const row = rows.find(w => Math.abs(w.y - r.y) <= Math.max(1.5, Math.min(w.size, r.size) * 0.35));
      if (row) { row.runs.push(r); row.size = Math.max(row.size, r.size); } else rows.push({ y: r.y, size: r.size, runs: [r] });
    }
    // within a row, split where there's a big gap (a column gutter) into segments
    const segs = [];
    for (const row of rows) {
      row.runs.sort((p, q) => p.x - q.x);
      let cur = null;
      for (const r of row.runs) {
        const gap = cur ? r.x - cur.x1 : 0;
        const acrossGutter = gutter != null && cur && cur.x1 <= gutter + 1 && r.x >= gutter - 1;
        if (!cur || acrossGutter || gap > Math.max(r.size, cur.size) * 1.6) {
          cur = { y: row.y, x: r.x, x1: r.x1, size: r.size, text: r.str, chars: r.str.length, sizes: [[r.size, r.str.length]] };
          segs.push(cur); continue;
        }
        if (r.x1 <= cur.x1 - 0.5 && r.x < cur.x1 - 0.5 && cur.text.endsWith(r.str)) continue;   // same text drawn twice (fake bold)
        const needSpace = gap > Math.min(r.size, cur.size) * 0.2 && !/\s$/.test(cur.text) && !/^\s/.test(r.str);
        cur.text += (needSpace ? ' ' : '') + r.str;
        cur.x1 = Math.max(cur.x1, r.x1); cur.chars += r.str.length; cur.sizes.push([r.size, r.str.length]);
      }
    }
    segs.forEach(sg => {
      const by = new Map(); sg.sizes.forEach(([z, k]) => by.set(z, (by.get(z) || 0) + k));
      sg.size = [...by].sort((p, q) => q[1] - p[1])[0][0];   // the size most of the segment is set in
      sg.text = sg.text.replace(/\s+/g, ' ').trim();
    });
    segs.forEach(sg => { sg.col = gutter == null ? 0 : sg.x1 <= gutter + 1 ? 0 : sg.x >= gutter - 1 ? 1 : -1; });   // -1 spans both columns
    // reading order: full-width blocks in place; between them, the left column then the right
    segs.sort((p, q) => q.y - p.y || p.x - q.x);
    const out = []; let band = [];
    const flushBand = () => { out.push(...band.filter(sg => sg.col === 0), ...band.filter(sg => sg.col === 1)); band = []; };
    for (const sg of segs) { if (sg.col === -1) { flushBand(); out.push(sg); } else band.push(sg); }
    flushBand();
    return out.map(sg => ({ text: sg.text, y: sg.y, size: sg.size, chars: sg.chars, x: sg.x, endX: sg.x1, col: sg.col }));
  }

  // PDF → Markdown. PDFs have no real headings, so bigger text becomes #/##/### and wrapped lines are rejoined.
  async function pdfToMd(buf, onPage) {
    const P = await pdfjs();
    const doc = await P.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, enableXfa: false, disableFontFace: true }).promise;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      onPage?.(n, doc.numPages);
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      pages.push(layoutLines(tc.items, page.view));
      page.cleanup();
    }
    await (doc.loadingTask?.destroy?.() ?? doc.destroy?.());
    const all = pages.flat();
    if (all.reduce((a, l) => a + l.text.length, 0) < 30 * pages.length && all.length < 5) throw new Error('no text found. It may be a scanned PDF, which needs OCR first');

    // drop running headers/footers and page numbers that repeat on most pages
    const key = t => t.toLowerCase().replace(/\d+/g, '#');
    if (pages.length >= 3) {
      const count = new Map();
      pages.forEach(ls => new Set([...ls.slice(0, 2), ...ls.slice(-2)].map(l => key(l.text))).forEach(k => count.set(k, (count.get(k) || 0) + 1)));
      pages.forEach((ls, i) => { pages[i] = ls.filter((l, j) => !((j < 2 || j >= ls.length - 2) && (count.get(key(l.text)) >= pages.length * 0.5 || /^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(l.text)))); });
    }

    // body size = the size most text is set in; clearly bigger, short lines are headings
    const bySize = new Map();
    pages.flat().forEach(l => bySize.set(l.size, (bySize.get(l.size) || 0) + l.chars));
    const body = [...bySize].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;
    const isHead = l => l.size >= body * 1.15 && l.text.length <= 90 && !/[.,;:]$/.test(l.text) && /\p{L}/u.test(l.text);
    const headSizes = [...new Set(pages.flat().filter(isHead).map(l => l.size))].sort((a, b) => b - a);
    // sizes within 5% share a level; at most three levels
    const levels = []; headSizes.forEach(sz => { if (!levels.length || levels[levels.length - 1] / sz > 1.05) levels.push(sz); });
    const levelOf = sz => { let k = 0; while (k < levels.length - 1 && sz < levels[k] / 1.05) k++; return Math.min(k + 1, 3); };

    const out = []; let para = '', prev = null;
    const flush = () => { if (para) out.push(para); para = ''; };
    const BULLET = /^[•●▪◦‣■□–-]\s+/;
    for (const ls of pages) {
      prev = null;
      // where full lines end on this page: a line that stops well short of it ended on purpose (list item, short line)
      const rightOf = {}; ls.filter(l => !isHead(l)).forEach(l => { rightOf[l.col] = Math.max(rightOf[l.col] || 0, l.endX || 0); });
      for (const l of ls) {
        if (isHead(l)) {
          flush();
          const lvl = levelOf(l.size);
          const last = out[out.length - 1];
          // a heading broken over two lines
          if (prev && isHead(prev) && levelOf(prev.size) === lvl && last?.startsWith('#'.repeat(lvl) + ' ') && Math.abs(prev.y - l.y) < l.size * 1.6) out[out.length - 1] = last + ' ' + l.text;
          else out.push('#'.repeat(lvl) + ' ' + l.text);
        } else {
          const gap = prev ? prev.y - l.y : 0;
          const right = prev ? rightOf[prev.col] || 0 : 0;
          const shortPrev = prev && !isHead(prev) && right && (prev.endX || 0) < right - Math.max(l.size * 4, (right - (prev.x ?? 0)) * 0.2);
          const colSwitch = prev && prev.col !== l.col;   // a paragraph can carry on into the next column
          const newPara = !prev || isHead(prev) || (colSwitch ? shortPrev || /[.!?:"”]$/.test(prev.text) : gap < 0 || gap > Math.max(l.size, prev.size) * 1.65 || shortPrev) || BULLET.test(l.text) || /^\d+[.)]\s/.test(l.text) && /[.!?:]$/.test(para);
          if (newPara) { flush(); para = l.text.replace(BULLET, '- '); }
          else if (/\p{L}[-‐‑\u00AD]$/u.test(para) && /^\p{Ll}/u.test(l.text)) para = para.slice(0, -1) + l.text;   // re-join hyphenated words
          else para += ' ' + l.text;
        }
        prev = l;
      }
      flush();
    }
    return out.join('\n\n');
  }

  // HTML (Google Docs, Word via mammoth, saved web pages) → Markdown
  function htmlToMd(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const out = [];
    const styleOf = el => (el.getAttribute && el.getAttribute('style')) || '';
    function inl(node) {
      let s = '';
      for (const c of node.childNodes) {
        if (c.nodeType === 3) { s += c.nodeValue.replace(/\s+/g, ' '); continue; }
        if (c.nodeType !== 1) continue;
        const t = c.tagName, st = styleOf(c);
        if (t === 'BR') { s += '\n'; continue; }
        if (['SCRIPT', 'STYLE', 'IMG', 'SVG'].includes(t)) continue;
        if (t === 'UL' || t === 'OL') continue;
        const inner = inl(c);
        const wrap = (m) => { const tr = inner.trim(); return tr ? (inner.match(/^\s*/)[0] + m + tr + m + inner.match(/\s*$/)[0]) : inner; };
        if (t === 'STRONG' || t === 'B' || /font-weight:\s*(bold|[6-9]00)/.test(st)) s += wrap('**');
        else if (t === 'EM' || t === 'I' || /font-style:\s*italic/.test(st)) s += wrap('*');
        else if (t === 'CODE') s += wrap('`');
        else if (t === 'A') { const h = c.getAttribute('href') || ''; s += /^https:\/\//.test(h) && inner.trim() ? `[${inner.trim()}](${h})` : inner; }
        else s += inner;
      }
      return s;
    }
    function list(el, depth) {
      let i = 0;
      for (const li of el.children) {
        if (li.tagName !== 'LI') continue;
        const txt = inl(li).replace(/\s+/g, ' ').trim();
        if (txt) out.push('  '.repeat(depth) + (el.tagName === 'OL' ? `${++i}. ` : '- ') + txt);
        for (const sub of li.querySelectorAll(':scope > ul, :scope > ol')) list(sub, depth + 1);
      }
    }
    function block(node) {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) { const t = c.nodeValue.replace(/\s+/g, ' ').trim(); if (t) out.push(t); continue; }
        if (c.nodeType !== 1) continue;
        const t = c.tagName;
        if (['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META', 'NAV', 'IMG', 'SVG'].includes(t)) continue;
        if (/^H[1-6]$/.test(t)) { const x = inl(c).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim(); if (x) out.push('#'.repeat(+t[1]) + ' ' + x); }
        else if (t === 'P') { const x = inl(c).replace(/[ \t]+/g, ' ').trim(); if (x) out.push(c.classList.contains('title') ? '# ' + x.replace(/\*\*/g, '') : x); }
        else if (t === 'UL' || t === 'OL') { list(c, 0); }
        else if (t === 'TABLE') {
          const rows = [...c.querySelectorAll('tr')].map(r => [...r.children].map(td => inl(td).replace(/\s+/g, ' ').replace(/\|/g, '/').trim()));
          if (rows.length) { const w = Math.max(...rows.map(r => r.length)); const pad = r => r.concat(Array(w - r.length).fill('')); out.push(['| ' + pad(rows[0]).join(' | ') + ' |', '|' + ' --- |'.repeat(w), ...rows.slice(1).map(r => '| ' + pad(r).join(' | ') + ' |')].join('\n')); }
        }
        else if (t === 'BLOCKQUOTE') { const x = inl(c).trim(); if (x) out.push(x.split('\n').map(l => '> ' + l.trim()).join('\n')); }
        else if (t === 'PRE') out.push(c.textContent.trim());
        else if (t === 'HR') continue;
        else block(c);
      }
    }
    block(doc.body || doc);
    return out.join('\n\n').replace(/\n{3,}/g, '\n\n');
  }

  function cleanMd(raw) {
    let t = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    let tags = [];
    const fm = t.match(/^---\n([\s\S]*?)\n---\n?/);
    if (fm) {
      const y = fm[1];
      const a = y.match(/^tags:\s*\[(.*)\]\s*$/m), b = y.match(/^tags:\s*\n((?:[ \t]*-[ \t]*.+\n?)+)/m), c = y.match(/^tags:\s*([^\[\n].*)$/m);
      if (a) tags = a[1].split(','); else if (b) tags = b[1].split('\n').map(x => x.replace(/^\s*-\s*/, '')); else if (c) tags = c[1].split(/[,\s]+/);
      tags = tags.map(x => x.trim().replace(/^["'#]|["']$/g, '')).filter(Boolean);
      t = t.slice(fm[0].length);
    }
    t = t.replace(/!\[\[[^\]]*\]\]/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '');                            // embeds / images
    t = t.replace(/\[\[([^\]|#]+?)(#[^\]|]*)?(\|[^\]]*)?\]\]/g, (m, a) => '[[' + a.split('/').pop().replace(/\.md$/i, '').trim() + ']]'); // Obsidian links
    t = t.replace(/\[([^\]]+)\]\((?!https?:)[^)\s]*\.md\)/gi, (m, a) => '[[' + a.replace(/\s[0-9a-f]{32}$/i, '') + ']]'); // Notion page links
    return { text: t.trim(), tags };
  }
  const baseName = p => p.split('/').pop().replace(/\.[^.]+$/, '').replace(/\s[0-9a-f]{32}$/i, '').replace(/[_]+/g, ' ').trim();

  const CAT_RULES = [
    ['Sessions', /\b(sessions?|recaps?|session logs?|journal|play ?log)\b/i],
    ['NPCs', /\b(npcs?|characters?|people|persons|villains?|allies|cast|personalities)\b/i],
    ['Locations', /\b(locations?|places?|cities|city|towns?|villages?|regions?|maps?|geography|dungeons?|settlements?|kingdoms?|realms?|planes?)\b/i],
    ['Factions', /\b(factions?|guilds?|organi[sz]ations?|orders?|cults?|noble houses?|clans?|tribes?)\b/i],
    ['Quests', /\b(quests?|plots?|hooks?|missions?|story ?arcs?|adventures?|threads?)\b/i],
    ['Items', /\b(items?|loot|treasure|artifacts?|equipment|weapons?|relics?)\b/i],
    ['Lore', /\b(lore|history|religions?|gods?|deities|pantheons?|myths?|legends?|cosmology|timelines?|calendars?|world ?building|setting)\b/i],
  ];
  function guessCat(folders, hint, title, body) {
    for (const src of [folders.join(' / '), hint || '', title || '']) for (const [cat, re] of CAT_RULES) if (src && re.test(src)) return cat;
    const head = String(body || '').slice(0, 400);
    if (/\b(race|species|class|alignment|occupation|age)\s*[:\-]/i.test(head)) return 'NPCs';
    if (/\b(population|ruler|government|climate|terrain)\s*[:\-]/i.test(head)) return 'Locations';
    return 'Other';
  }

  function splitDoc(d, mode) {
    const lines = d.text.split('\n');
    const heads = [];
    lines.forEach((l, i) => { const m = l.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/); if (m) heads.push({ i, lvl: m[1].length, title: m[2].replace(/\*\*|__/g, '').trim() }); });
    const own = (h, k) => { // text directly under heading h, before any deeper heading
      const next = heads.find((x, j) => j > k);
      return lines.slice(h.i + 1, next ? next.i : lines.length).join('\n').trim();
    };
    let lvl = mode === 'none' || mode === 'auto' ? 0 : +mode;
    if (mode === 'auto' && heads.length) {
      const top = Math.min(...heads.map(h => h.lvl));
      if (heads.filter(h => h.lvl === top).length >= 2) lvl = top;
      else if (heads.filter(h => h.lvl === top + 1).length >= 2) lvl = top + 1;
      // "## Factions" holding "### Black Lantern", "### Tidewardens"… → one note per ###, with ## as the category hint
      while (lvl && lvl < 6) {
        const at = heads.map((h, k) => [h, k]).filter(([h]) => h.lvl === lvl);
        const containers = at.filter(([h, k]) => {
          const kids = heads.slice(k + 1).findIndex(x => x.lvl <= lvl);
          const sub = heads.slice(k + 1, kids < 0 ? undefined : k + 1 + kids).filter(x => x.lvl === lvl + 1);
          return sub.length >= 1 && own(h, k).length < 200;
        });
        if (at.length && containers.length === at.length && heads.filter(h => h.lvl === lvl + 1).length >= 2) lvl++; else break;
      }
    }
    const folders = d.path.split('/').slice(0, -1);
    const firstLine = lines.findIndex(l => l.trim());
    if (!lvl || !heads.some(h => h.lvl === lvl)) {
      let title = d.name, body = d.text;
      if (heads[0] && heads[0].i === firstLine) { title = heads[0].title; body = lines.filter((_, i) => i !== heads[0].i).join('\n').trim(); }
      return [{ title, body, tags: d.tags, cat: guessCat(folders, '', title, body) }];
    }
    const out = [];
    const cuts = heads.filter(h => h.lvl <= lvl);
    const pre = lines.slice(0, cuts[0].i).join('\n').trim();
    if (pre) out.push({ title: d.name, body: pre, tags: d.tags, cat: guessCat(folders.concat(d.name), '', d.name, pre) });
    const hints = [];
    for (let k = 0; k < cuts.length; k++) {
      const h = cuts[k];
      const end = k + 1 < cuts.length ? cuts[k + 1].i : lines.length;
      const body = lines.slice(h.i + 1, end).join('\n').trim();
      if (h.lvl < lvl) {
        hints.length = h.lvl - 1; hints[h.lvl - 1] = h.title;
        // an intro paragraph under a higher heading becomes its own note
        if (body) out.push({ title: h.title, body, tags: d.tags, cat: guessCat(folders.concat(d.name), hints.slice(0, -1).filter(Boolean).join(' '), h.title, body) });
        continue;
      }
      const hint = hints.filter(Boolean).join(' / ');
      out.push({ title: h.title, body, tags: d.tags, cat: guessCat(folders, hint || d.name, h.title, body) });
    }
    return out;
  }

  const TEXT_EXT = /\.(md|markdown|txt|text)$/i, HTML_EXT = /\.html?$/i, DOCX_EXT = /\.docx$/i, PDF_EXT = /\.pdf$/i, ZIP_EXT = /\.zip$/i, JSON_EXT = /\.json$/i;
  async function readDocs(fileList) {
    const docs = [], skipped = [];
    const add = (path, text) => { const c = cleanMd(text); if (c.text) docs.push({ path, name: baseName(path), text: c.text, tags: c.tags }); };
    const docx = async (path, buf) => { const m = await lib('mammoth'); const r = await m.convertToHtml({ arrayBuffer: buf }); add(path, htmlToMd(r.value)); };
    const pdf = async (path, buf) => add(path, await pdfToMd(buf, (n, total) => { if (total > 3) $('#impStatus').textContent = `Reading ${baseName(path)}: page ${n} of ${total}…`; }));
    for (const f of fileList) {
      const path = (f.webkitRelativePath || f.name).replace(/\\/g, '/');
      if (/(^|\/)\.|__MACOSX/.test(path)) continue;
      try {
        if (TEXT_EXT.test(path)) add(path, await f.text());
        else if (HTML_EXT.test(path)) add(path, htmlToMd(await f.text()));
        else if (DOCX_EXT.test(path)) await docx(path, await f.arrayBuffer());
        else if (PDF_EXT.test(path)) await pdf(path, await f.arrayBuffer());
        else if (JSON_EXT.test(path)) {
          const data = JSON.parse(await f.text());
          const list = Array.isArray(data) ? data : data && data.notes;
          if (!Array.isArray(list)) throw new Error('not a DM Table backup');
          for (const n of list) if (n && n.title) docs.push({ path, name: String(n.title), text: String(n.body || ''), tags: Array.isArray(n.tags) ? n.tags.map(String) : [], whole: true, cat: CATS.includes(n.cat) ? n.cat : null });
        }
        else if (ZIP_EXT.test(path)) {
          const Z = await lib('JSZip');
          const zip = await Z.loadAsync(f);
          const entries = Object.values(zip.files).filter(e => !e.dir && !/(^|\/)\.|__MACOSX/.test(e.name));
          for (const e of entries) {
            if (TEXT_EXT.test(e.name)) add(e.name, await e.async('string'));
            else if (HTML_EXT.test(e.name)) add(e.name, htmlToMd(await e.async('string')));
            else if (DOCX_EXT.test(e.name)) await docx(e.name, await e.async('arraybuffer'));
            else if (PDF_EXT.test(e.name)) await pdf(e.name, await e.async('arraybuffer'));
          }
        }
        else if (!/\.(png|jpe?g|gif|webp|svg|canvas|css|js)$/i.test(path)) skipped.push(path);
      } catch (err) { skipped.push(path + ' (' + err.message + ')'); }
    }
    return { docs, skipped };
  }

  let impDocs = [], impItems = [];
  function buildItems() {
    const mode = $('#impSplit').value;
    impItems = [];
    for (const d of impDocs) {
      const parts = d.whole ? [{ title: d.name, body: d.text, tags: d.tags, cat: d.cat || guessCat([], '', d.name, d.text) }] : splitDoc(d, mode);
      for (const p of parts) impItems.push({ ...p, on: !!p.body.trim() || parts.length === 1, from: d.path });
    }
    // make titles unique within the batch
    const seen = new Map();
    for (const it of impItems) {
      const k = it.title.toLowerCase();
      if (seen.has(k)) it.title = `${it.title} (${baseName(it.from)})`;
      seen.set(it.title.toLowerCase(), 1);
      it.title = it.title.slice(0, 120);
    }
    renderImp();
  }
  function renderImp() {
    const n = impItems.filter(i => i.on).length;
    $('#impPreview').hidden = !impItems.length;
    $('#impCount').textContent = impItems.length ? `${impItems.length} note${impItems.length === 1 ? '' : 's'} found` : '';
    $('#impGo').disabled = !n;
    $('#impGo').textContent = `Import ${n} note${n === 1 ? '' : 's'}`;
    $('#impRows').innerHTML = impItems.map((it, i) => {
      const dup = byTitle(it.title);
      return `<tr><td><input type="checkbox" data-imp-on="${i}"${it.on ? ' checked' : ''} aria-label="Include"></td>
        <td><input type="text" value="${esc(it.title)}" data-imp-title="${i}" aria-label="Title">${dup ? '<div class="muted small">Already exists. This will be added to the end of it.</div>' : ''}</td>
        <td><select data-imp-cat="${i}" aria-label="Category">${CATS.map(c => `<option${c === it.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></td>
        <td class="muted small">${esc(it.body.replace(/\s+/g, ' ').slice(0, 90))}${it.body.length > 90 ? '…' : ''}</td></tr>`;
    }).join('');
  }
  $('#impRows').addEventListener('change', e => {
    const t = e.target, d = t.dataset;
    if (d.impOn) impItems[+d.impOn].on = t.checked;
    if (d.impTitle) impItems[+d.impTitle].title = t.value.trim().slice(0, 120) || 'Untitled';
    if (d.impCat) impItems[+d.impCat].cat = t.value;
    renderImp();
  });
  $('#impAllCat').addEventListener('change', e => { if (!e.target.value) return; impItems.forEach(i => { if (i.on) i.cat = e.target.value; }); e.target.value = ''; renderImp(); });
  $('#impSplit').addEventListener('change', () => { if (impDocs.length) buildItems(); });

  async function takeFiles(files) {
    files = [...(files || [])];
    if (!files.length) return;
    $('#impStatus').textContent = `Reading ${files.length} file${files.length === 1 ? '' : 's'}…`;
    try {
      const { docs, skipped } = await readDocs(files);
      impDocs = impDocs.concat(docs);
      $('#impStatus').textContent = (docs.length ? `Read ${docs.length} document${docs.length === 1 ? '' : 's'}.` : 'No notes found in those files.')
        + (skipped.length ? ` Skipped ${skipped.length}: ${skipped.slice(0, 4).join(', ')}${skipped.length > 4 ? '…' : ''}.`.replace(/\.\.$/, '.') : '');
      buildItems();
    } catch (err) { $('#impStatus').textContent = 'Couldn’t read those files: ' + err.message; }
  }
  const openImport = () => { impDocs = []; impItems = []; $('#impStatus').textContent = ''; $('#impPaste').value = ''; renderImp(); openDlg('impDlg'); };
  $('#importBtn').addEventListener('click', openImport);
  $('#importBtn2').addEventListener('click', openImport);
  $('#impClose').addEventListener('click', () => closeDlg('impDlg'));
  $('#impFiles').addEventListener('change', e => { takeFiles(e.target.files); e.target.value = ''; });
  $('#impFolder').addEventListener('change', e => { takeFiles(e.target.files); e.target.value = ''; });
  const impDrop = $('#impDrop');
  ['dragenter', 'dragover'].forEach(t => impDrop.addEventListener(t, e => { e.preventDefault(); impDrop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => impDrop.addEventListener(t, e => { e.preventDefault(); impDrop.classList.remove('over'); }));
  impDrop.addEventListener('drop', e => takeFiles(e.dataTransfer.files));
  $('#impPasteBtn').addEventListener('click', () => {
    const raw = $('#impPaste').value; if (!raw.trim()) return;
    const looksHtml = /<\/?(p|h\d|div|li|br)\b/i.test(raw);
    const c = cleanMd(looksHtml ? htmlToMd(raw) : raw);
    impDocs.push({ path: 'Pasted notes', name: 'Pasted notes', text: c.text, tags: c.tags });
    $('#impPaste').value = '';
    $('#impStatus').textContent = 'Added pasted text.';
    buildItems();
  });
  // Pasting from Google Docs or Word keeps headings when we read the HTML version of the clipboard.
  $('#impPaste').addEventListener('paste', e => {
    const html = e.clipboardData && e.clipboardData.getData('text/html');
    if (html && /<h\d|<li|<b|<strong/i.test(html)) { e.preventDefault(); const t = e.target; const md = htmlToMd(html); t.setRangeText(md, t.selectionStart, t.selectionEnd, 'end'); }
  });
  $('#impGo').addEventListener('click', async () => {
    const items = impItems.filter(i => i.on);
    let made = 0, merged = 0, firstId = null;
    for (const it of items) {
      const ex = byTitle(it.title);
      if (ex) { ex.body = (ex.body.trimEnd() + '\n\n' + it.body).trim(); ex.tags = [...new Set([...ex.tags, ...(it.tags || [])])]; await saveNote(ex); merged++; firstId = firstId || ex.id; }
      else { const n = { id: uid(), title: it.title, cat: it.cat, tags: [...new Set(it.tags || [])], body: it.body, created: Date.now(), updated: Date.now(), campaign: camp().id }; await saveNote(n); made++; firstId = firstId || n.id; }
    }
    closeDlg('impDlg');
    if (firstId) { mode = 'read'; open(firstId); } else renderList();
    toast(`Imported into “${camp().name}”: ${made} new${merged ? `, ${merged} added to existing notes` : ''}`);
  });

  // ---------- start ----------
  (async () => {
    try {
      await DB.open();
      all = (await DB.all()).map(n => ({ tags: [], body: '', title: '', cat: 'Other', ...n }));
      const first = TT.campaigns.list()[0].id;
      for (const n of all) if (!n.campaign || !TT.campaigns.list().some(c => c.id === n.campaign)) { n.campaign = first; await DB.put(n); }
    } catch { toast('Notes can’t be saved in this browser (private window?)'); }
    scope();
    const last = store.get('tt.curNote.' + camp().id, store.get('tt.curNote', null));
    if (last && notes.some(n => n.id === last)) cur = last;
    renderList(); renderEditor(); renderCampaigns();
    setAiMode(aiMode);
    if (key()) loadModels(false);
  })();

  // ---------- NPC on the spot: name + personality, no key needed ----------
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const NPC = {
    anc: {
      Human: [['Aldric', 'Mara', 'Tobin', 'Elsbeth', 'Garrick', 'Wren', 'Osric', 'Lysa', 'Bram', 'Hollis', 'Corin', 'Ysolde', 'Dunstan', 'Nell', 'Rowan', 'Tamsin', 'Edric', 'Petra'], ['Ashdown', 'Fairweather', 'Kettle', 'Marsh', 'Thatcher', 'Holloway', 'Brightwater', 'Crane', 'Dunmore', 'Pike', 'Vance', 'Mercer', 'Rook', 'Talbot']],
      Elf: [['Aelar', 'Caelynn', 'Thamior', 'Sariel', 'Erevan', 'Naivara', 'Ilphas', 'Lia', 'Varis', 'Shava', 'Riardon', 'Quelenna', 'Soveliss', 'Enna'], ['Amakiir', 'Galanodel', 'Holimion', 'Liadon', 'Nailo', 'Siannodel', 'Xiloscient', 'Ilphelkiir', 'Meliamne']],
      Dwarf: [['Thorin', 'Helja', 'Brottor', 'Dagnal', 'Eberk', 'Gunnloda', 'Rurik', 'Vistra', 'Tordek', 'Amber', 'Baern', 'Kathra', 'Oskar', 'Riswynn'], ['Battlehammer', 'Fireforge', 'Gorunn', 'Ironfist', 'Loderr', 'Rumnaheim', 'Strakeln', 'Ungart', 'Holderhek', 'Balderk']],
      Halfling: [['Milo', 'Cora', 'Perrin', 'Lidda', 'Roscoe', 'Merla', 'Wellby', 'Seraphina', 'Cade', 'Kithri', 'Finnan', 'Trym', 'Andry', 'Verna'], ['Brushgather', 'Goodbarrel', 'Greenbottle', 'Tealeaf', 'Thorngage', 'Underbough', 'Highhill', 'Tosscobble', 'Hilltopple']],
      Gnome: [['Alston', 'Bimpnottin', 'Fonkin', 'Nissa', 'Orryn', 'Roywyn', 'Zook', 'Ellyjobell', 'Wrenn', 'Dimble', 'Carlin', 'Lorilla'], ['Beren', 'Daergel', 'Folkor', 'Garrick', 'Nackle', 'Murnig', 'Ningel', 'Raulnor', 'Scheppen', 'Timbers', 'Turen']],
      'Half-orc': [['Dench', 'Baggi', 'Feng', 'Emen', 'Gell', 'Kansif', 'Holg', 'Myev', 'Krusk', 'Ovak', 'Shump', 'Volen', 'Thokk', 'Sutha'], ['of the Broken Tusk', 'Ironhide', 'Stonejaw', 'Redmane', 'Gravelhand', 'the Unbowed']],
      Tiefling: [['Akmenos', 'Nemeia', 'Damakos', 'Orianna', 'Kallista', 'Mordai', 'Rieta', 'Skamos', 'Ekemon', 'Lerissa', 'Hope', 'Torment', 'Carrion', 'Sorrow', 'Quill', 'Ash'], ['Vex', 'Moreau', 'Thorne', 'Blackwood', 'Sable', '']],
      Dragonborn: [['Arjhan', 'Akra', 'Balasar', 'Biri', 'Donaar', 'Kava', 'Ghesh', 'Sora', 'Kriv', 'Thava', 'Medrash', 'Harann', 'Pandjed', 'Uadjit'], ['Clethtinthiallor', 'Daardendrian', 'Delmirev', 'Kerrhylon', 'Myastan', 'Nemmonis', 'Yarjerit', 'Kimbatuul']],
    },
    weight: { Human: 40, Elf: 10, Dwarf: 12, Halfling: 10, Gnome: 7, 'Half-orc': 8, Tiefling: 8, Dragonborn: 5 },
    job: ['innkeeper', 'blacksmith', 'dockhand', 'temple acolyte', 'city guard', 'fence', 'herbalist', 'street urchin', 'merchant', 'retired adventurer', 'scribe', 'bard', 'farmer', 'noble’s steward', 'ferryman', 'gravedigger', 'alchemist’s apprentice', 'caravan master', 'bounty hunter', 'cartographer', 'pit fighter', 'tax collector', 'beggar who sees everything', 'hedge wizard', 'fishmonger', 'stablehand'],
    look: ['a jagged scar across one cheek', 'ink-stained fingers', 'far too many rings', 'one cloudy eye', 'a perfectly waxed moustache', 'freckles and a gap-toothed grin', 'a threadbare but spotless coat', 'a tattoo of a snake around the wrist', 'smells faintly of smoke', 'a missing ear', 'braids threaded with tiny bells', 'a nervous habit of checking the door', 'unusually tall and stooped', 'a pet rat on the shoulder', 'mud-caked boots', 'a holy symbol worn smooth from rubbing'],
    trait: ['laughs at their own jokes before the punchline', 'suspicious of anyone who smiles too much', 'endlessly curious and asks too many questions', 'blunt to the point of rudeness', 'flatters everyone shamelessly', 'speaks in grand, theatrical speeches', 'nervous and eager to please', 'calm in any crisis', 'collects gossip like coins', 'proud and quick to take offence', 'kind, but lies to avoid conflict', 'treats every deal as a contest', 'deeply superstitious', 'bored by everything except danger'],
    manner: ['taps the table while thinking', 'never makes eye contact', 'whistles tunelessly', 'cracks their knuckles', 'speaks in a whisper as if sharing secrets', 'finishes other people’s sentences', 'repeats the last word you said', 'constantly eating something', 'quotes proverbs, often wrongly', 'chews on a pipe they never light'],
    voice: ['slow and gravelly', 'fast and breathless', 'sing-song and cheerful', 'clipped and military', 'posh, with drawn-out vowels', 'a thick rural drawl', 'soft and raspy', 'booming, too loud for indoors', 'nasal and whiny', 'warm and grandmotherly'],
    want: ['to pay off a dangerous debt', 'revenge on a former partner', 'to get out of this town for good', 'to find a missing sibling', 'respect from their guild', 'a cure for a sick child', 'to prove a rival is a fraud', 'to recover a stolen family heirloom', 'to be left alone', 'fame, at almost any cost', 'to atone for an old mistake', 'enough coin to open their own shop'],
    secret: ['is informing for the local thieves’ guild', 'is secretly nobility in hiding', 'witnessed a murder and told no one', 'owes a favour to a hag', 'has been skimming from their employer for years', 'is a member of a forbidden cult (and regrets it)', 'can quietly cast a few spells', 'is the one who started the rumour everyone is chasing', 'is not who they say they are', 'knows a hidden way into the old keep'],
    flaw: ['can’t resist a bet', 'drinks too much when nervous', 'trusts the wrong people', 'holds grudges forever', 'is a coward when it matters', 'lies even when the truth would do'],
  };
  function makeNpc(anc) {
    if (!NPC.anc[anc]) { let r = Math.random() * 100; anc = Object.keys(NPC.weight).find(k => (r -= NPC.weight[k]) < 0) || 'Human'; }
    const [firsts, lasts] = NPC.anc[anc];
    const last = pick(lasts);
    return { name: (pick(firsts) + (last ? ' ' + last : '')).trim(), anc, job: pick(NPC.job), look: pick(NPC.look), trait: pick(NPC.trait), manner: pick(NPC.manner), voice: pick(NPC.voice), want: pick(NPC.want), secret: pick(NPC.secret), flaw: pick(NPC.flaw) };
  }
  const npcMd = n => `**${n.anc} ${n.job}**\n\n- **Looks:** ${n.look}\n- **Personality:** ${n.trait}\n- **Mannerism:** ${n.manner}\n- **Voice:** ${n.voice}\n- **Wants:** ${n.want}\n- **Flaw:** ${n.flaw}\n- **Secret:** ${n.secret}\n`;
  function npcCard(anc) {
    const n = makeNpc(anc);
    const d = addMsg('bot', `<div class="card npc-card"><h4>${esc(n.name)}</h4><div class="sub">${esc(n.anc)} ${esc(n.job)}</div>
      <p><b>Looks:</b> ${esc(n.look)}</p><p><b>Personality:</b> ${esc(n.trait)}</p><p><b>Mannerism:</b> ${esc(n.manner)}</p><p><b>Voice:</b> ${esc(n.voice)}</p>
      <p><b>Wants:</b> ${esc(n.want)}</p><p><b>Flaw:</b> ${esc(n.flaw)}</p><p><b>Secret:</b> ${esc(n.secret)}</p>
      <div class="src"><button type="button" class="small" data-npc="save">Save as note</button><button type="button" class="small" data-npc="again">Another</button><select class="small" data-npcanc aria-label="Ancestry for the next one"><option value="">Any ancestry</option>${Object.keys(NPC.anc).map(a => `<option${a === anc ? ' selected' : ''}>${esc(a)}</option>`).join('')}</select><button type="button" class="small" data-npc="ai">Flesh out with AI</button></div></div>`, true);
    d.querySelector('.card')._npc = n;
    renderChips();
  }
  async function npcAction(btn) {
    const cardEl = btn.closest('.card'), n = cardEl?._npc; if (!n) return;
    const act = btn.dataset.npc;
    if (act === 'again') npcCard(cardEl.querySelector('[data-npcanc]').value);
    else if (act === 'save') {
      let title = n.name, i = 2;
      while (byTitle(title)) title = n.name + ' (' + i++ + ')';
      const note = { id: uid(), title, cat: 'NPCs', tags: ['npc', n.anc.toLowerCase()], body: npcMd(n), created: Date.now(), updated: Date.now() };
      await saveNote(note); renderList();
      btn.textContent = 'Saved ✓'; btn.disabled = true;
      toast('Saved “' + title + '” to NPCs');
    } else if (act === 'ai') {
      setAiMode('ask');
      ask(`Flesh out this NPC for my campaign. Keep everything below, give them a short backstory, how they'd react to the party, two or three lines of dialogue in their voice, and one hook that ties them to something in my notes if anything fits.\n\n${n.name}\n${npcMd(n)}`);
    }
  }
  $('#npcBtn')?.addEventListener('click', () => { if (document.body.dataset.tab !== 'notes') TT.showTab('notes'); npcCard(''); });

  // ---------- for the other DM modules ----------
  TT.notes = {
    search: searchNotes, byTitle, md,
    // used by the recorder to save session recaps
    async create({ title, cat = 'Other', body = '', tags = [] }) {
      let t = String(title || 'Untitled').slice(0, 120), i = 2;
      while (byTitle(t)) t = `${title} (${i++})`;
      const note = { id: uid(), title: t, cat, tags, body, created: Date.now(), updated: Date.now() };
      await saveNote(note); renderList();
      return note;
    },
    open: id => { TT.showTab('notes'); open(id); },
    campaignNotes: () => notes.map(n => ({ title: n.title, cat: n.cat, body: n.body })),
  };
  // A plain Gemini call (no tools) for other parts of the DM screen.
  TT.ai = {
    hasKey: () => !!key(),
    // opts.model: 'fast' uses Flash-Lite (quick, generous free limits) for voice commands; otherwise the model picked in settings
    async generate(body, signal, opts = {}) {
      const model = opts.model === 'fast' ? 'models/gemini-flash-lite-latest' : (store.get('tt.gModel', '') || 'models/gemini-flash-latest');
      TT.ai.calls = (TT.ai.calls || 0) + 1;
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/${model}:generateContent`, {
        method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key() }, body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(j.error?.message || 'HTTP ' + r.status), { status: r.status });
      return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    },
  };
}
