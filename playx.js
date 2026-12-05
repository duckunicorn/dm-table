// Player page extras: your character's status, HP reminders, writing in other languages, and puzzles.
{
  const { esc, $ } = TT;
  const P = TT.play;

  // ---------- my character ----------
  P.on('me', d => {
    const bar = $('#meBar');
    if (d.hp == null && !(d.conds || []).length) { bar.hidden = true; return; }
    const low = d.max && d.hp / d.max <= 0.25;
    bar.innerHTML = `<b>${esc(String(d.name || '').replace(/^Copy of\s+/i, ''))}</b>${d.hp != null ? ` <span class="me-hp${low ? ' low' : ''}">❤ ${d.hp}/${d.max}${d.temp ? ` <span class="small">+${d.temp}</span>` : ''}</span>` : ''}${(d.conds || []).map(c => ` <span class="chip cond">${esc(c)}</span>`).join('')}`;
    bar.hidden = false;
    const was = P.lastConds || []; P.lastConds = d.conds || [];
    const added = P.lastConds.filter(c => !was.includes(c));
    if (was.length || added.length) for (const c of added) P.toast?.(`You are now ${c}`);
  });
  P.on('remind', d => {
    $('#remindText').textContent = String(d.text || '').slice(0, 600);
    $('#remind').classList.remove('hidden');
    navigator.vibrate?.(120);
  });
  $('#remindOk').addEventListener('click', () => $('#remind').classList.add('hidden'));

  // ---------- writing in other languages ----------
  let letter = null;
  P.on('letter', d => {
    letter = { title: String(d.title || '').slice(0, 80), lang: String(d.lang || '').slice(0, 40), read: !!d.read, text: String(d.text || '').slice(0, 3000) };
    showLetter();
  });
  P.on('letter.hide', () => { letter = null; $('#letter').classList.add('hidden'); $('#letterOpen').hidden = true; });
  function showLetter() {
    if (!letter) return;
    $('#letterTitle').textContent = letter.title;
    $('#letterLang').textContent = letter.read ? `Written in ${letter.lang}. You can read it.` : `Written in ${letter.lang}. You can’t read it.`;
    $('#letterText').textContent = letter.text;
    $('#letterText').classList.toggle('glyphs', !letter.read);
    $('#letter').classList.remove('hidden');
    $('#letterOpen').hidden = true;
  }
  $('#letterClose').addEventListener('click', () => { $('#letter').classList.add('hidden'); $('#letterOpen').hidden = !letter; });
  $('#letterOpen').addEventListener('click', showLetter);

  // ---------- puzzles ----------
  let pz = null;
  P.on('pz', d => {
    const v = d.v; if (!v || !TT.pz.TYPES[v.type]) return;
    const fresh = !pz || pz.id !== v.id;
    const justSolved = pz && !pz.solved && v.solved;
    pz = v;
    TT.pz.render($('#pzView'), v, a => P.send({ t: 'pz.act', id: v.id, a }));
    if (fresh || justSolved || !$('#pzBox').classList.contains('hidden')) { $('#pzBox').classList.remove('hidden'); $('#pzOpen').hidden = true; }
    else $('#pzOpen').hidden = false;
  });
  P.on('pz.end', () => { pz = null; $('#pzBox').classList.add('hidden'); $('#pzOpen').hidden = true; });
  $('#pzClose').addEventListener('click', () => { $('#pzBox').classList.add('hidden'); $('#pzOpen').hidden = !pz; });
  $('#pzOpen').addEventListener('click', () => { if (pz) { $('#pzBox').classList.remove('hidden'); $('#pzOpen').hidden = true; } });
}
