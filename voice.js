// Party tab: voice commands. The DM talks to the players as usual ("Cass, Rudy, but not Martin: you're frightened",
// "everyone takes 12 fire damage", "scratch that") and the party tracker follows along.
// Speech is cut into short clips at natural pauses and sent to Gemini, which picks out definite game changes.
// Hands-free: always listening; hold the ignore key for jokes and asides. Push-to-talk: hold the key while speaking.
{
  const { esc, $, store } = TT;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---------- settings ----------
  const S = Object.assign({ mode: 'hands', act: 'auto', key: 'Backquote', dev: '', sens: 12 }, store.get('tt.voice', {}));
  const saveS = () => store.set('tt.voice', S);
  const keyName = code => ({ Backquote: '` (backtick)', Space: 'Space', ControlRight: 'Right Ctrl', AltRight: 'Right Alt', ShiftRight: 'Right Shift', CapsLock: 'Caps Lock' }[code] || code.replace(/^Key/, '').replace(/^Digit/, ''));

  // ---------- microphone and speech detection ----------
  const TAP = `class T extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(2048);this.n=0}process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===2048){this.port.postMessage(this.b.slice(0));this.n=0}}}return true}}registerProcessor('tt-tap',T)`;
  let ctx = null, stream = null, node = null, src = null;
  let listening = false, holding = false, busy = false;
  let rate = 48000;
  let nf = -60;                          // noise floor estimate (dB)
  let speechRun = 0, silRun = 0, inSpeech = false;
  const pre = [];                        // a little audio from just before speech starts
  let win = null;                        // { t0, blocks: [], speech (s), lastVoice }
  const queue = [];
  const coverage = [];                   // [{ a, b }] times we were listening hands-free (for the transcript)
  const ignored = [];                    // [{ a, b }] times the ignore key was held
  const lines = [];                      // [{ t, text }] what the DM said, for the session transcript
  let covNow = null;

  async function start() {
    if (listening) return;
    if (!TT.ai?.hasKey()) { toast('Add a Gemini API key first (Notes & AI → ⚙).'); $('#vErr').textContent = 'Voice commands need a Gemini API key (Notes & AI → ⚙).'; return; }
    $('#vErr').textContent = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(S.dev ? { deviceId: { exact: S.dev } } : {}) } });
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      rate = ctx.sampleRate;
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' })));
      src = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, 'tt-tap');
      node.port.onmessage = e => onBlock(e.data);
      src.connect(node);
      const mute = ctx.createGain(); mute.gain.value = 0; node.connect(mute); mute.connect(ctx.destination);   // keeps the worklet running
      stream.getAudioTracks()[0].addEventListener('ended', () => { stop(); $('#vErr').textContent = 'The microphone was disconnected.'; });
      listening = true; nf = -60; win = null;
      if (S.mode === 'hands') covNow = { a: Date.now(), b: null };
      listMics();
      setState(S.mode === 'hands' ? 'listen' : 'ptt');
    } catch (e) {
      $('#vErr').textContent = e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in the address bar and try again.' : 'Couldn’t start listening: ' + e.message;
      stop();
    }
    render();
  }
  function stop() {
    if (win && S.mode === 'hands') flush();
    listening = false; holding = false;
    if (covNow) { covNow.b = Date.now(); coverage.push(covNow); covNow = null; }
    try { src?.disconnect(); node?.disconnect(); } catch {}
    stream?.getTracks().forEach(t => t.stop()); stream = null;
    ctx?.close().catch(() => {}); ctx = null;
    setState('off'); render();
  }
  async function listMics() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default');
      $('#vMic').innerHTML = '<option value="">Default microphone</option>' + devs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Microphone ' + (i + 1))}</option>`).join('');
      $('#vMic').value = devs.some(d => d.deviceId === S.dev) ? S.dev : '';
    } catch {}
  }

  const BLOCK_MS = () => 2048 / rate * 1000;
  function onBlock(b) {
    if (!listening) return;
    let s = 0; for (let i = 0; i < b.length; i++) s += b[i] * b[i];
    const db = 10 * Math.log10(s / b.length + 1e-12);
    // the noise floor drifts down quickly and up slowly
    nf = db < nf ? nf + (db - nf) * 0.2 : nf + (db - nf) * 0.002;
    const voiced = db > Math.max(nf + S.sens, -58);
    meter(db, voiced);
    const now = Date.now();

    if (S.mode === 'ptt') {
      if (holding) { win ||= { t0: now, blocks: [], speech: 0, lastVoice: now }; win.blocks.push(b); if (voiced) win.speech += BLOCK_MS() / 1000; }
      return;
    }
    if (holding) return;   // ignoring: nothing is kept

    pre.push(b); if (pre.length > 8) pre.shift();
    if (voiced) { speechRun++; silRun = 0; } else { silRun++; speechRun = 0; }
    if (!inSpeech && speechRun >= 3) {
      inSpeech = true;
      if (!win) win = { t0: now - pre.length * BLOCK_MS(), blocks: [], speech: 0, lastVoice: now };
      win.blocks.push(...pre); pre.length = 0;
      setState('hear');
    } else if (win) {
      win.blocks.push(b);
      if (voiced) { win.speech += BLOCK_MS() / 1000; win.lastVoice = now; }
    }
    if (inSpeech && silRun * BLOCK_MS() > 700) { inSpeech = false; setState('listen'); }
    if (win) {
      const quiet = now - win.lastVoice, len = (now - win.t0) / 1000;
      // send at a natural pause: quickly for short commands, a little later inside longer talk
      if ((!inSpeech && (quiet > 1200 || (win.speech > 6 && quiet > 700))) || len > 18) flush();
    }
  }
  function flush() {
    const w = win; win = null; inSpeech = false; speechRun = 0;
    if (!w || w.speech < 0.6) return;
    w.t1 = Date.now();
    queue.push(w);
    while (queue.length > 3) queue.shift();   // falling behind: drop the oldest
    pump();
  }

  // ---------- holding the key ----------
  function holdStart() {
    if (!listening || holding) return;
    holding = true;
    if (S.mode === 'hands') { flush(); ignored.push({ a: Date.now(), b: null }); setState('ignore'); }
    else { win = { t0: Date.now(), blocks: [], speech: 0, lastVoice: Date.now() }; setState('talk'); }
  }
  function holdEnd() {
    if (!holding) return;
    holding = false;
    if (S.mode === 'hands') { const g = ignored[ignored.length - 1]; if (g && g.b == null) g.b = Date.now(); pre.length = 0; setState('listen'); }
    else { flush(); setState('ptt'); }
  }
  const typing = el => /INPUT|TEXTAREA|SELECT/.test(el?.tagName) || el?.isContentEditable;
  let capturing = false;
  window.addEventListener('keydown', e => {
    if (capturing) { e.preventDefault(); e.stopPropagation(); S.key = e.code; saveS(); capturing = false; render(); return; }
    if (e.code !== S.key || e.repeat || !listening || (typing(e.target) && e.key.length === 1)) return;
    e.preventDefault(); e.stopPropagation(); holdStart();
  }, true);
  window.addEventListener('keyup', e => { if (e.code === S.key && holding) { e.preventDefault(); holdEnd(); } }, true);
  window.addEventListener('blur', () => { if (holding) holdEnd(); });
  const hb = $('#vHold');
  hb.addEventListener('pointerdown', e => { e.preventDefault(); hb.setPointerCapture(e.pointerId); holdStart(); });
  ['pointerup', 'pointercancel'].forEach(t => hb.addEventListener(t, holdEnd));

  // ---------- understanding what was said ----------
  function wav16k(blocks) {
    const n = blocks.reduce((a, b) => a + b.length, 0), ratio = rate / 16000, len = Math.floor(n / ratio);
    const all = new Float32Array(n); let o = 0; for (const b of blocks) { all.set(b, o); o += b.length; }
    const pcm = new Int16Array(len);
    for (let i = 0; i < len; i++) {   // average the samples that fall into each output sample
      const a = Math.floor(i * ratio), z = Math.min(n, Math.floor((i + 1) * ratio)); let s = 0; for (let k = a; k < z; k++) s += all[k];
      pcm[i] = Math.max(-1, Math.min(1, s / Math.max(1, z - a))) * 32767;
    }
    const h = new DataView(new ArrayBuffer(44)), w = (p, str) => [...str].forEach((c, i) => h.setUint8(p + i, c.charCodeAt(0)));
    w(0, 'RIFF'); h.setUint32(4, 36 + pcm.byteLength, true); w(8, 'WAVE'); w(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
    h.setUint32(24, 16000, true); h.setUint32(28, 32000, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, pcm.byteLength, true);
    return new Blob([h.buffer, pcm.buffer], { type: 'audio/wav' });
  }
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  const SCHEMA = {
    type: 'OBJECT', required: ['transcript', 'commands'],
    properties: {
      transcript: { type: 'STRING' },
      commands: { type: 'ARRAY', items: { type: 'OBJECT', required: ['op', 'quote'], properties: {
        op: { type: 'STRING', enum: ['condition_add', 'condition_remove', 'damage', 'heal', 'set_hp', 'temp_hp', 'undo'] },
        targets: { type: 'ARRAY', items: { type: 'STRING' } },
        condition: { type: 'STRING' }, level: { type: 'INTEGER' }, amount: { type: 'INTEGER' },
        damage_type: { type: 'STRING' }, half: { type: 'BOOLEAN' }, to_full: { type: 'BOOLEAN' }, quote: { type: 'STRING' },
      } } },
    },
  };
  function prompt(spoken, note = '') {
    const roster = TT.party.roster().map(c => ({ name: c.name, also_called: c.aliases.filter(a => a !== c.name), player: c.player || undefined, hp: c.hp != null ? `${c.hp}/${c.max}${c.temp ? ' +' + c.temp + ' temp' : ''}` : undefined, conditions: c.conditions.length ? c.conditions : undefined }));
    const room = TT.mode?.inPerson?.();
    return `You follow a Dungeon Master running a D&D 5e game. ${spoken ? (room ? 'This audio is the DM’s microphone at an in-person table, so players may be heard too. Only the DM’s declarations count: ignore players describing what they do or reporting their own numbers ("I attack", "I’m at 12").' : 'This audio is only the DM’s microphone. The DM is talking to the players, not to you.') : 'This is a note the DM typed.'}
Pick out only clear, definite changes the DM declares about the player characters in the roster:
- a condition starting or ending (${TT.party.CONDS.join(', ')}; exhaustion has levels 1-6),
- damage a character takes (amount; damage type if said: ${TT.party.DMG.join(', ')}; half=true only if the DM says they take half),
- healing (amount), or healing back to full / max hit points (op "heal" with to_full=true and no amount),
- setting hit points to a number ("you're at 30 hit points", "you drop to 0", "you're at 1 HP": op "set_hp", amount = the new HP),
- temporary hit points,
- "scratch that", "undo that", "never mind, that's wrong" right after a change: op "undo".
Leave out: questions ("are you frightened?"), possibilities ("if you fail you'll be..."), rules talk, recaps of earlier sessions, anything about monsters or NPCs, damage the players deal, and anything said by players.
Names: match each name the DM uses to a roster character (they use first names, nicknames and player names). "Everyone", "you all", "the party" means every character; "everyone but X" or "X, Y, but not Z" leaves those out. Put the roster "name" in targets, one entry per character.
Numbers said in words become digits. When unsure whether something is a command, leave it out.
Roster: ${JSON.stringify(roster)}
Return JSON: "transcript" is what the DM ${spoken ? 'said' : 'wrote'} (empty if nothing understandable), and "commands" the changes (often none).${spoken ? '' : '\n\nThe note: ' + note}`;
  }
  async function understand(parts, isText) {
    TT.voice.calls++;
    const text = await TT.ai.generate({ contents: [{ role: 'user', parts }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA } }, undefined, { model: 'fast' });
    let j; try { j = JSON.parse(text); } catch { j = { transcript: '', commands: [] }; }
    return { transcript: String(j.transcript || '').slice(0, 2000), commands: Array.isArray(j.commands) ? j.commands.slice(0, 12) : [] };
  }
  async function pump() {
    if (busy || !queue.length) return;
    busy = true;
    while (queue.length) {
      const w = queue.shift();
      setState('think');
      try {
        const r = await understand([{ inlineData: { mimeType: 'audio/wav', data: await b64(wav16k(w.blocks)) } }, { text: prompt(true) }]);
        if (r.transcript) { lines.push({ t: w.t0, t1: w.t1, text: r.transcript }); if (lines.length > 4000) lines.shift(); }
        handle(r, w.t0);
      } catch (e) {
        if (e.status === 429) { $('#vErr').textContent = 'Gemini’s free limit is reached for the moment. Waiting a little before listening again…'; await sleep(30000); $('#vErr').textContent = ''; }
        else $('#vErr').textContent = 'Couldn’t understand that clip: ' + e.message;
      }
      setState(listening ? (holding ? (S.mode === 'hands' ? 'ignore' : 'talk') : S.mode === 'hands' ? 'listen' : 'ptt') : 'off');
    }
    busy = false;
  }
  async function typed(text) {
    if (!TT.ai?.hasKey()) { toast('Add a Gemini API key first (Notes & AI → ⚙).'); return; }
    $('#vType').disabled = true;
    try { handle(await understand([{ text: prompt(false, text) }], true), Date.now(), true); }
    catch (e) { toast('Couldn’t read that: ' + e.message); }
    $('#vType').disabled = false;
  }

  // ---------- acting on it ----------
  const groups = [];   // [{ id, at, quote, items: [{ text, undo }], state: 'applied'|'suggested'|'undone'|'dismissed', cmds }]
  function handle(r, t0, fromTyping) {
    if (S.showText && r.transcript && !fromTyping) TT.party.log('🎙 “' + r.transcript + '”');
    if (r.transcript && !fromTyping) TT.vcues?.hear(r.transcript);
    for (const c of r.commands) {
      if (c.op === 'undo') { undoLast(c.quote); continue; }
      const targets = [], unknown = [];
      for (const n of c.targets || []) { const k = TT.party.resolve(n); if (k) { if (!targets.includes(k)) targets.push(k); } else unknown.push(n); }
      if (unknown.length) TT.party.log(`❓ Didn’t recognise ${unknown.map(u => '“' + u + '”').join(', ')}. Add them as a nickname on the character.`);
      if (!targets.length) continue;
      const cmd = { ...c, targets };
      const g = { id: uid(), at: Date.now(), quote: c.quote || r.transcript, cmd, items: [], state: 'suggested' };
      if (S.act === 'auto' || fromTyping) { g.items = TT.party.apply(cmd); g.state = 'applied'; }
      else g.preview = describe(cmd);
      groups.unshift(g); groups.length = Math.min(groups.length, 50);
    }
    renderLog();
  }
  function describe(c) {
    const names = c.targets.map(k => TT.party.roster().find(x => x.key === k)?.name.replace(/^Copy of\s+/i, '').split(' ')[0]).join(', ');
    return c.op === 'condition_add' ? `${names}: ${c.condition}` : c.op === 'condition_remove' ? `${names}: no longer ${c.condition}` : c.op === 'damage' ? `${names}: ${c.amount}${c.damage_type ? ' ' + c.damage_type : ''} damage${c.half ? ' (half)' : ''}` : c.op === 'heal' ? (c.to_full ? `${names}: heal to full` : `${names}: heal ${c.amount}`) : c.op === 'set_hp' ? `${names}: set to ${c.amount} HP` : `${names}: ${c.amount} temp HP`;
  }
  function undoGroup(g) {
    if (g.state !== 'applied') return;
    [...g.items].reverse().forEach(i => i.undo?.());
    g.state = 'undone'; renderLog();
  }
  function undoLast(quote) {
    const g = groups.find(x => x.state === 'applied' && Date.now() - x.at < 3 * 60 * 1000);
    if (g) { undoGroup(g); TT.party.log(`↩ Undid “${g.quote}”${quote ? ' (' + quote + ')' : ''}`); }
    else { const s = groups.find(x => x.state === 'suggested'); if (s) { s.state = 'dismissed'; renderLog(); } }
  }
  function renderLog() {
    $('#vLog').innerHTML = groups.slice(0, 30).map(g => `<li class="v-item ${g.state}" data-g="${esc(g.id)}">
      <div class="small muted">${new Date(g.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · “${esc(g.quote || '')}”</div>
      <div>${g.state === 'suggested' ? esc(g.preview) : g.items.map(i => esc(i.text)).join('<br>') || '<span class="muted">Nothing changed</span>'}</div>
      <div class="hstack">${g.state === 'applied' && g.items.some(i => i.undo) ? '<button class="small ghost" data-vundo>Undo</button>' : ''}${g.state === 'suggested' ? '<button class="small primary" data-vok>Apply</button><button class="small ghost" data-vno>Dismiss</button>' : ''}${g.state === 'undone' ? '<span class="small muted">Undone</span>' : ''}${g.state === 'dismissed' ? '<span class="small muted">Dismissed</span>' : ''}</div>
    </li>`).join('') || '<li class="muted small">Changes you announce will show up here.</li>';
  }

  // ---------- rendering ----------
  const STATES = { off: 'Off', listen: 'Listening', hear: 'Hearing you…', think: 'Understanding…', ignore: 'Ignoring (key held)', talk: 'Listening (key held)', ptt: 'Hold the key to talk' };
  let st = 'off';
  function setState(s) { st = s; const el = $('#vState'); el.textContent = STATES[s]; el.dataset.s = s; }
  let lvlT = 0;
  function meter(db, voiced) {
    const now = performance.now(); if (now - lvlT < 60) return; lvlT = now;
    const el = $('#vLvl'); el.style.width = Math.max(0, Math.min(100, (db + 70) * 1.6)).toFixed(0) + '%'; el.classList.toggle('on', voiced && !holding);
  }
  function render() {
    $('#vStart').textContent = listening ? '■ Stop listening' : '🎙 Start listening';
    $('#vStart').classList.toggle('primary', !listening);
    document.querySelectorAll('[name=vMode]').forEach(r => { r.checked = r.value === S.mode; });
    document.querySelectorAll('[name=vAct]').forEach(r => { r.checked = r.value === S.act; });
    $('#vKey').textContent = capturing ? 'Press a key…' : keyName(S.key);
    $('#vHold').textContent = S.mode === 'hands' ? 'Hold to ignore' : 'Hold to talk';
    $('#vHold').disabled = !listening;
    $('#vKeyHelp').textContent = S.mode === 'hands' ? 'Hold it while you joke or talk off-topic: nothing you say is acted on.' : 'Hold it while you announce a change.';
    $('#vSens').value = S.sens; $('#vShow').checked = !!S.showText;
    $('#vCalls').textContent = TT.voice.calls ? `${TT.voice.calls} clip${TT.voice.calls === 1 ? '' : 's'} sent to Gemini this session` : '';
    if (!listening) setState('off');
  }

  // ---------- controls ----------
  $('#vStart').addEventListener('click', () => listening ? stop() : start());
  document.querySelectorAll('[name=vMode]').forEach(r => r.addEventListener('change', () => { const was = listening; if (was) stop(); S.mode = r.value; saveS(); render(); if (was) start(); }));
  document.querySelectorAll('[name=vAct]').forEach(r => r.addEventListener('change', () => { S.act = r.value; saveS(); }));
  $('#vKeyBtn').addEventListener('click', () => { capturing = true; render(); });
  $('#vMic').addEventListener('focus', listMics, { once: true });
  $('#vMic').addEventListener('change', e => { S.dev = e.target.value; saveS(); if (listening) { stop(); start(); } });
  $('#vSens').addEventListener('input', e => { S.sens = Number(e.target.value); saveS(); });
  $('#vShow').addEventListener('change', e => { S.showText = e.target.checked; saveS(); });
  $('#vTypeForm').addEventListener('submit', e => { e.preventDefault(); const t = $('#vType').value.trim(); if (!t) return; $('#vType').value = ''; typed(t); });
  $('#vLog').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const g = groups.find(x => x.id === b.closest('[data-g]')?.dataset.g); if (!g) return;
    if (b.hasAttribute('data-vundo')) undoGroup(g);
    else if (b.hasAttribute('data-vok')) { g.items = TT.party.apply(g.cmd); g.state = 'applied'; renderLog(); }
    else if (b.hasAttribute('data-vno')) { g.state = 'dismissed'; renderLog(); }
  });
  setInterval(() => { if (document.body.dataset.tab === 'party') $('#vCalls').textContent = TT.voice.calls ? `${TT.voice.calls} clip${TT.voice.calls === 1 ? '' : 's'} sent to Gemini this session` : ''; }, 3000);

  // in person the mic hears the whole table, so switch to push-to-talk (once; the DM can switch back)
  window.addEventListener('modechange', e => {
    if (e.detail.play === 'inperson' && e.detail.prev?.play === 'online' && S.mode !== 'ptt') {
      const was = listening; if (was) stop(); S.mode = 'ptt'; saveS(); render(); if (was) start();
      toast('Voice commands switched to push-to-talk, since your mic hears the whole table.');
    }
  });
  TT.voice = {
    calls: 0,
    on: () => listening,
    busy: () => busy || queue.length > 0,
    // the DM's words between two times, if hands-free listening covered all of it (for the session transcript)
    linesBetween(a, b) {
      const spans = [...coverage, ...(covNow ? [{ a: covNow.a, b: Date.now() }] : [])];
      if (!spans.some(s => s.a <= a + 5000 && s.b >= b - 5000)) return null;
      if (ignored.some(g => g.a < b && (g.b ?? Date.now()) > a)) return null;
      return lines.filter(l => l.t >= a && l.t < b).map(l => ({ t: l.t, text: l.text }));
    },
    typed,
  };
  render(); renderLog();
}
