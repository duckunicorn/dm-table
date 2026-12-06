// Soundboard: voice cues. Say a trigger phrase ("roll initiative") and a scene, track, ambience, sound effect,
// Spotify playlist or screen effect starts. Uses the words voice commands already hear (Party tab), so it costs
// nothing extra; holding the ignore key keeps it quiet too. Saved per campaign.
{
  const { esc, $, store } = TT;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const COOLDOWN = 30000;   // a cue won't fire again for 30 seconds, so talking about it doesn't restart the music

  const TYPES = {
    scene: 'Play scene', music: 'Play music', amb: 'Start ambience', sfx: 'Play sound effect',
    spotify: 'Play on Spotify', moment: 'Screen effect', stop: 'Stop music',
  };
  // cue: { id, words: 'roll initiative, roll for initiative', type, ref, name, on }
  const key = () => 'tt.vcues.' + TT.campaigns.current().id;
  let cues = store.get(key(), []);
  const save = () => store.set(key(), cues);
  const fired = new Map();   // id -> last time

  const norm = s => ' ' + String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
  const phrases = c => String(c.words || '').split(/[,;\n]/).map(w => norm(w)).filter(w => w.trim());

  function options(type) {
    if (type === 'scene') return TT.dm.scenes().map(s => ({ id: s.name, name: s.name }));
    if (type === 'music') return TT.dm.musicList();
    if (type === 'amb') return TT.dm.ambList();
    if (type === 'sfx') return TT.dm.sfxList();
    if (type === 'moment') return Object.entries(TT.fx?.MOMENTS || {}).map(([id, name]) => ({ id, name }));
    return [];
  }
  const spUri = link => {
    const m = String(link || '').match(/(?:open\.spotify\.com\/(?:intl-\w+\/)?|spotify:)(playlist|album|track|artist)[/:]([A-Za-z0-9]{10,})/);
    return m ? `spotify:${m[1]}:${m[2]}` : null;
  };
  const LABEL = { scene: 'Scene', music: 'Music', amb: 'Ambience', sfx: 'Sound effect', spotify: 'Spotify', moment: 'Screen effect' };
  const what = c => c.type === 'stop' ? 'Stop music' : `${LABEL[c.type]}: ${c.name || c.ref}`;

  function run(c) {
    switch (c.type) {
      case 'scene': if (!TT.dm.scenes().some(s => s.name === c.ref)) return 'that scene was deleted'; TT.dm.applyScene(c.ref, { quiet: true }); break;
      case 'music': TT.dm.playMusic(c.ref); break;
      case 'amb': TT.dm.ambOn(c.ref); break;
      case 'sfx': TT.dm.playSfx(c.ref); break;
      case 'moment': TT.dm.moment(c.ref); break;
      case 'stop': TT.dm.stopMusic(); break;
      case 'spotify': if (!TT.spotify?.connected()) return 'Spotify isn’t connected'; TT.spotify.play(c.ref); break;
    }
    return '';
  }
  function fire(c, how) {
    const err = run(c);
    fired.set(c.id, Date.now());
    const msg = err ? `Voice cue “${c.words.split(',')[0].trim()}” didn’t play: ${err}` : `🎵 ${how === 'test' ? 'Test' : 'Heard “' + c.words.split(',')[0].trim() + '”'}: ${what(c)}`;
    toast(msg);
    if (how !== 'test') TT.party?.log?.(msg);
    renderList();
  }
  // called by voice.js with the words of each clip
  function hear(text) {
    const t = norm(text), now = Date.now();
    for (const c of cues) {
      if (!c.on || now - (fired.get(c.id) || 0) < COOLDOWN) continue;
      if (phrases(c).some(p => t.includes(p))) fire(c, 'voice');
    }
  }

  // ---------- panel ----------
  function renderRef() {
    const type = $('#vcType').value;
    const opts = options(type);
    $('#vcRef').hidden = type === 'spotify' || type === 'stop';
    $('#vcLink').hidden = type !== 'spotify';
    $('#vcRef').innerHTML = opts.length ? opts.map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('') : `<option value="">${type === 'scene' ? 'No scenes saved yet' : 'Nothing to pick yet'}</option>`;
    $('#vcHint').textContent = type === 'spotify' ? (TT.spotify?.connected() ? 'Paste a Spotify playlist, album or song link. It plays on your Spotify.' : 'Connect Spotify first (Spotify switch in the Music panel).') : type === 'scene' ? 'Scenes can combine music, ambience, Spotify and weather.' : '';
  }
  function renderList() {
    const now = Date.now();
    $('#vcList').innerHTML = cues.map(c => {
      const last = fired.get(c.id), cool = last && now - last < COOLDOWN;
      return `<div class="vc-item${c.on ? '' : ' off'}" data-vc="${esc(c.id)}">
        <label class="row small" title="On or off"><input type="checkbox" class="switch" data-vcon ${c.on ? 'checked' : ''} aria-label="Cue on"></label>
        <div class="vc-text"><b>“${esc(c.words)}”</b><span class="small muted">→ ${esc(what(c))}${cool ? ' · just played' : ''}</span></div>
        <button class="icon ghost small" data-vctest title="Play it now" aria-label="Test this cue">▶</button>
        <button class="icon ghost small" data-vcdel title="Delete" aria-label="Delete this cue">✕</button>
      </div>`;
    }).join('') || '<div class="muted small">No cues yet. Try “roll initiative” → your combat scene.</div>';
  }
  function renderState() {
    const on = !!TT.voice?.on?.();
    $('#vcState').textContent = on ? 'Listening' : 'Off';
    $('#vcState').dataset.s = on ? 'listen' : 'off';
    $('#vcOff').hidden = on || !cues.some(c => c.on);
  }

  $('#vcType').innerHTML = Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('#vcType').value = 'scene';
  $('#vcType').addEventListener('change', renderRef);
  $('#vcType').addEventListener('focus', renderRef);
  $('#vcRef').addEventListener('focus', () => { const v = $('#vcRef').value; renderRef(); $('#vcRef').value = v; });
  $('#vcForm').addEventListener('submit', e => {
    e.preventDefault();
    const words = $('#vcWords').value.trim().replace(/\s+/g, ' ');
    if (!phrases({ words }).length) { toast('Type the words that should trigger it, like “roll initiative”.'); return; }
    const type = $('#vcType').value;
    let ref = '', name = '';
    if (type === 'spotify') { ref = spUri($('#vcLink').value); if (!ref) { toast('Paste a Spotify playlist, album or song link.'); return; } name = ref.split(':')[1]; }
    else if (type !== 'stop') { ref = $('#vcRef').value; if (!ref) { toast('Pick what it should play.'); return; } name = $('#vcRef').selectedOptions[0]?.textContent || ref; }
    const clash = cues.find(c => phrases(c).some(p => phrases({ words }).includes(p)));
    if (clash && !confirm(`“${words}” overlaps with the cue “${clash.words}”. Both will fire. Add it anyway?`)) return;
    cues.push({ id: uid(), words: words.slice(0, 200), type, ref, name: name.slice(0, 80), on: true });
    save(); renderList(); renderState();
    $('#vcWords').value = ''; $('#vcLink').value = '';
  });
  $('#vcList').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const c = cues.find(x => x.id === b.closest('[data-vc]')?.dataset.vc); if (!c) return;
    if (b.hasAttribute('data-vctest')) fire(c, 'test');
    else if (b.hasAttribute('data-vcdel')) { cues = cues.filter(x => x !== c); save(); renderList(); renderState(); }
  });
  $('#vcList').addEventListener('change', e => {
    if (!e.target.hasAttribute('data-vcon')) return;
    const c = cues.find(x => x.id === e.target.closest('[data-vc]')?.dataset.vc); if (!c) return;
    c.on = e.target.checked; save(); renderList(); renderState();
  });
  $('#vcListen').addEventListener('click', () => { if (!TT.voice?.on?.()) $('#vStart').click(); setTimeout(renderState, 800); });
  window.addEventListener('campaignchange', () => { cues = store.get(key(), []); fired.clear(); renderList(); renderState(); });
  setInterval(() => { renderState(); if (cues.some(c => fired.has(c.id))) renderList(); }, 3000);

  TT.vcues = { hear, list: () => cues };
  renderRef(); renderList(); renderState();
}
