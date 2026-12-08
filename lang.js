// Handouts tab: writing in other languages. A letter in Elvish shows as Elvish on screen: players whose character
// speaks the language read it, everyone else sees the script. The real text never reaches players who can't read it.
{
  const { esc, $, store } = TT;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };

  // Each language is drawn in a real writing system that looks the part; the letters are shuffled per language.
  const SCRIPTS = {
    runic: 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟᚴᛘ',
    tifinagh: 'ⴰⴱⴳⴷⴹⴻⴼⴽⵀⵃⵄⵅⵇⵉⵊⵍⵎⵏⵓⵔⵕⵖⵙⵚⵛⵜ',
    glagolitic: 'ⰀⰁⰂⰃⰄⰅⰆⰇⰈⰉⰊⰋⰌⰍⰎⰏⰐⰑⰒⰓⰔⰕⰖⰗⰘⰙ',
    coptic: 'ⲀⲂⲄⲆⲈⲊⲌⲎⲐⲒⲔⲖⲘⲚⲜⲞⲠⲢⲤⲦⲨⲪⲬⲮⲰϢ',
    ogham: 'ᚁᚂᚃᚄᚅᚆᚇᚈᚉᚊᚋᚌᚍᚎᚏᚐᚑᚒᚓᚔᚕᚖᚗᚘᚙᚚ',
    syllabics: 'ᐁᐃᐅᐊᐯᐱᐳᐸᑌᑎᑐᑕᑫᑭᑯᑲᒉᒋᒍᒐᒣᒥᒧᒪᓀᓂ',
    armenian: 'ԱԲԳԴԵԶԷԸԹԺԻԼԽԾԿՀՁՂՃՄՅՆՇՈՉՊ',
    symbols: '☉☽♁♃♄♅♆✦✧⚑⚐⚔⚒⚓⚖⚗☩☨⚚✠⛢⛤⛧⚶⚷⚸',
  };
  const LANGS = {
    Dwarvish: 'runic', Elvish: 'tifinagh', Giant: 'runic', Gnomish: 'runic', Goblin: 'runic', Halfling: 'armenian', Orc: 'runic',
    Abyssal: 'glagolitic', Celestial: 'coptic', Draconic: 'armenian', 'Deep Speech': 'syllabics', Infernal: 'glagolitic',
    Primordial: 'coptic', Sylvan: 'ogham', Undercommon: 'syllabics', "Thieves' Cant": 'symbols', Druidic: 'ogham', Common: 'armenian',
  };
  // a fixed shuffle per language, so the same word always looks the same
  function alphabet(lang) {
    const g = [...SCRIPTS[LANGS[lang] || 'runic']];
    let h = 2166136261; for (const ch of lang) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
    for (let i = g.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [g[i], g[j]] = [g[j], g[i]]; }
    return g;
  }
  function encode(text, lang) {
    const a = alphabet(lang);
    return [...String(text).normalize('NFKD').replace(/[̀-ͯ]/g, '')].map(ch => {
      const c = ch.toLowerCase().charCodeAt(0) - 97;
      if (c >= 0 && c < 26) return a[c % a.length];
      if (/[0-9]/.test(ch)) return a[(Number(ch) * 7 + 3) % a.length];
      return ch;
    }).join('');
  }

  // ---------- data ----------
  // letter: { id, title, lang, text, readers: { playerName: true|false } (manual), }
  const key = () => 'tt.letters.' + TT.campaigns.current().id;
  let list = [], sel = null, showing = null;   // showing: { id, to }
  const load = () => { list = store.get(key(), []); sel = null; };
  const save = () => store.set(key(), list);
  const get = id => list.find(l => l.id === id);
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // Can this player read it? The DM's tick wins; otherwise their D&D Beyond character's languages decide.
  function canRead(l, pl) {
    if (pl.table) return { yes: false, why: 'the table screen shows the script' };
    const m = l.readers?.[norm(pl.name)];
    if (m != null) return { yes: m, why: m ? 'you said so' : 'you said no' };
    const langs = TT.party?.languagesOfPlayer(pl.name);
    if (langs) return { yes: langs.some(x => norm(x) === norm(l.lang)), why: 'from D&D Beyond' };
    return { yes: false, why: 'not linked to D&D Beyond' };
  }
  function sendTo(pl, l) {
    const r = canRead(l, pl);
    TT.dm.send(pl, { t: 'letter', id: l.id, title: l.title, lang: l.lang, read: r.yes, text: r.yes ? l.text : encode(l.text, l.lang) });
  }
  function show(id, to) {
    const l = get(id); if (!l) return;
    const ps = TT.dm.players(), ts = to === 'all' ? TT.dm.everyone() : ps.filter(p => p.c.peer === to);
    if (!ts.length) { toast(ps.length ? 'That player has left.' : 'No players at the table yet.'); return; }
    showing = { id, to };
    ts.forEach(pl => sendTo(pl, l));
    const readers = ts.filter(pl => !pl.table && canRead(l, pl).yes).map(p => p.name);
    toast(`Showing “${l.title}”. ${readers.length ? 'Can read it: ' + readers.join(', ') : 'Nobody can read it.'}`);
    renderEd();
  }
  function hide() { TT.dm.broadcast({ t: 'letter.hide' }); showing = null; renderEd(); }
  TT.dm.on('join', pl => { if (showing?.to === 'all') { const l = get(showing.id); if (l) setTimeout(() => sendTo(pl, l), 700); } setTimeout(renderEd, 900); });
  TT.dm.on('leave', () => renderEd());

  // ---------- rendering ----------
  function renderList() {
    $('#lgList').innerHTML = list.map(l => `<button class="item${l.id === sel ? ' active' : ''}" data-lg="${esc(l.id)}"><span>${esc(l.title)}</span><span class="muted small">${esc(l.lang)}${showing?.id === l.id ? ' · <span class="ember">showing</span>' : ''}</span></button>`).join('') || '<div class="empty">No writing yet.</div>';
  }
  function renderEd() {
    const l = get(sel);
    $('#lgEd').hidden = !l; if (!l) return;
    if (document.activeElement !== $('#lgTitle')) $('#lgTitle').value = l.title;
    if (document.activeElement !== $('#lgText')) $('#lgText').value = l.text;
    $('#lgLang').value = l.lang;
    $('#lgPreview').textContent = encode(l.text || 'The text will look like this', l.lang);
    const ps = TT.dm.players();
    $('#lgReaders').innerHTML = ps.map(pl => { const r = canRead(l, pl); return `<label class="row small"><input type="checkbox" class="switch" data-lgr="${esc(pl.name)}"${r.yes ? ' checked' : ''}> ${esc(pl.name)} <span class="muted">(${esc(r.why)})</span></label>`; }).join('') || '<p class="muted small" style="margin:0">When players join, you can choose who reads it. Characters linked on the Party tab use their D&amp;D Beyond languages.</p>';
    const fill = $('#lgTo'), keep = fill.value;
    fill.innerHTML = '<option value="all">Everyone</option>' + ps.map(p => `<option value="${esc(p.c.peer)}">Only ${esc(p.name)}</option>`).join('');
    fill.value = [...fill.options].some(o => o.value === keep) ? keep : 'all';
    $('#lgHide').disabled = !showing;
    renderList();
  }

  // ---------- controls ----------
  $('#lgLang').innerHTML = Object.keys(LANGS).sort().map(n => `<option>${esc(n)}</option>`).join('');
  $('#lgNew').addEventListener('click', () => { const l = { id: uid(), title: 'A letter', lang: 'Elvish', text: '', readers: {} }; list.unshift(l); sel = l.id; save(); renderEd(); $('#lgText').focus(); });
  $('#lgList').addEventListener('click', e => { const b = e.target.closest('[data-lg]'); if (b) { sel = b.dataset.lg; renderEd(); } });
  $('#lgTitle').addEventListener('input', e => { const l = get(sel); if (!l) return; l.title = e.target.value.slice(0, 80) || 'Writing'; save(); renderList(); });
  $('#lgText').addEventListener('input', e => { const l = get(sel); if (!l) return; l.text = e.target.value.slice(0, 3000); save(); $('#lgPreview').textContent = encode(l.text || 'The text will look like this', l.lang); });
  $('#lgLang').addEventListener('change', e => { const l = get(sel); if (!l) return; l.lang = e.target.value; save(); renderEd(); });
  $('#lgReaders').addEventListener('change', e => {
    const t = e.target, l = get(sel); if (!l || !t.dataset.lgr) return;
    l.readers = { ...(l.readers || {}), [norm(t.dataset.lgr)]: t.checked }; save(); renderEd();
    // already showing? update that player's copy (e.g. after Comprehend Languages or a good check)
    const pl = TT.dm.players().find(p => p.name === t.dataset.lgr);
    if (pl && showing?.id === l.id && (showing.to === 'all' || showing.to === pl.c.peer)) { sendTo(pl, l); toast(t.checked ? `${pl.name} can now read it` : `${pl.name} now sees the script`); }
  });
  $('#lgShow').addEventListener('click', () => sel && show(sel, $('#lgTo').value));
  $('#lgHide').addEventListener('click', hide);
  $('#lgDel').addEventListener('click', () => { const l = get(sel); if (!l || !confirm(`Delete “${l.title}”?`)) return; if (showing?.id === l.id) hide(); list = list.filter(x => x !== l); sel = null; save(); renderEd(); renderList(); $('#lgEd').hidden = true; });
  window.addEventListener('campaignchange', () => { showing = null; load(); renderList(); renderEd(); });

  TT.lang = { encode, LANGS };
  load(); renderList(); renderEd();
}
