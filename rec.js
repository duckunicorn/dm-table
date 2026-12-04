// Recording tab: a small mixing desk and multitrack recorder for turning sessions into a podcast.
// Every source (each player's mic, your mic, the table's sound) is recorded as its own track, plus a full mix.
// Players who share their mic also record themselves locally in better quality and send that file at the end.
{
  const { esc, $, store } = TT;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const hms = ms => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const mb = b => (b / 1048576).toFixed(b > 104857600 ? 0 : 1) + ' MB';
  const safe = s => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'track';

  // ---------- storage: chunks are saved as they arrive, so a crash or closed tab loses at most a few seconds ----------
  const DB = {
    db: null,
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('dm-table-rec', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('sessions', { keyPath: 'id' }); r.result.createObjectStore('chunks', { keyPath: 'k' }); };
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => rej(r.error);
      });
    },
    req(store_, mode, fn) {
      return new Promise((res, rej) => { const q = fn(this.db.transaction(store_, mode).objectStore(store_)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    },
    sessions() { return this.req('sessions', 'readonly', s => s.getAll()); },
    putSession(v) { return this.req('sessions', 'readwrite', s => s.put(JSON.parse(JSON.stringify(v)))); },
    delSession(id) { return this.req('sessions', 'readwrite', s => s.delete(id)); },
    putChunk(track, seq, blob) { return this.req('chunks', 'readwrite', s => s.put({ k: track + ':' + String(seq).padStart(7, '0'), track, seq, blob })); },
    range: t => IDBKeyRange.bound(t + ':', t + ':\uffff'),
    chunks(track) { return this.req('chunks', 'readonly', s => s.getAll(this.range(track))); },
    delChunks(track) { return this.req('chunks', 'readwrite', s => s.delete(this.range(track))); },
  };
  let sessions = [];
  const saveSession = s => DB.putSession(s).catch(() => {});

  // ---------- the mixing desk ----------
  const FX = { off: 'No filter', rumble: 'Cut rumble', voice: 'Podcast voice', gate: 'Podcast voice + gate' };
  const FX_HELP = 'Cut rumble removes low hum and desk thumps. Podcast voice also evens out loud and quiet moments and adds a little clarity. The gate silences the mic between words, which hides background noise.';
  let ctx = null, mixBus = null, mixDest = null, gateOk = false;
  const chans = new Map();   // key -> channel
  const GATE = `class G extends AudioWorkletProcessor{static get parameterDescriptors(){return[{name:'threshold',defaultValue:-50},{name:'enabled',defaultValue:0}]}
constructor(){super();this.env=0;this.g=1;this.hold=0}
process(i,o,p){const a=i[0],b=o[0];if(!a||!a.length)return true;const en=p.enabled[0]>0.5,th=Math.pow(10,p.threshold[0]/20),n=a[0].length;
for(let k=0;k<n;k++){let x=0;for(let c=0;c<a.length;c++)x=Math.max(x,Math.abs(a[c][k]));this.env=Math.max(x,this.env*0.9997);
if(this.env>th)this.hold=sampleRate*0.25;else if(this.hold>0)this.hold--;const t=!en||this.hold>0?1:0;this.g+=(t-this.g)*(t>this.g?0.02:0.0004);
for(let c=0;c<b.length;c++)b[c][k]=(a[c]||a[0])[k]*this.g}return true}}
registerProcessor('tt-gate',G)`;

  async function ensureCtx() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
      mixBus = ctx.createGain(); mixBus.gain.value = 0.8;
      mixDest = ctx.createMediaStreamDestination();
      const lim = limiter();
      mixBus.connect(lim); lim.connect(mixDest);
      try { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([GATE], { type: 'text/javascript' }))); gateOk = true; } catch { gateOk = false; }
    }
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch {} }
    return ctx;
  }
  // a brick-wall-ish safety limiter so a shout or a loud effect doesn't distort
  function limiter() {
    const l = ctx.createDynamicsCompressor();
    l.threshold.value = -4; l.knee.value = 0; l.ratio.value = 20; l.attack.value = 0.002; l.release.value = 0.1;
    return l;
  }
  const prefsKey = ch => 'tt.rec.ch.' + (ch.kind === 'player' ? 'p:' + ch.name.toLowerCase() : ch.kind);
  const defaults = kind => kind === 'table' ? { vol: 0.8, mute: false, fx: 'off', listen: false } : { vol: 1, mute: false, fx: 'voice', listen: false };

  function addChannel(key, name, kind, stream) {
    removeChannel(key);
    const ch = { key, name, kind, inputs: [] };
    ch.set = { ...defaults(kind), ...store.get(prefsKey(ch), {}) };
    ch.hp = ctx.createBiquadFilter(); ch.hp.type = 'highpass'; ch.hp.Q.value = 0.7;
    ch.peq = ctx.createBiquadFilter(); ch.peq.type = 'peaking'; ch.peq.frequency.value = 3200; ch.peq.Q.value = 0.8;
    ch.comp = ctx.createDynamicsCompressor();
    ch.gate = gateOk ? new AudioWorkletNode(ctx, 'tt-gate', { channelCount: kind === 'table' ? 2 : 1, channelCountMode: 'explicit', outputChannelCount: [kind === 'table' ? 2 : 1] }) : ctx.createGain();
    ch.gain = ctx.createGain();
    ch.lim = limiter();
    ch.an = ctx.createAnalyser(); ch.an.fftSize = 1024;
    ch.mon = ctx.createGain(); ch.mon.gain.value = 0;
    ch.dest = ctx.createMediaStreamDestination();
    if (kind !== 'table') { ch.dest.channelCount = 1; }
    ch.hp.connect(ch.peq); ch.peq.connect(ch.comp); ch.comp.connect(ch.gate); ch.gate.connect(ch.gain); ch.gain.connect(ch.lim);
    ch.lim.connect(ch.an); ch.lim.connect(mixBus); ch.lim.connect(ch.dest); ch.lim.connect(ch.mon); ch.mon.connect(ctx.destination);
    chans.set(key, ch);
    if (stream) addInput(ch, stream);
    applySet(ch);
    if (rec) startTrack(ch);
    renderMixer();
    return ch;
  }
  function addInput(ch, stream) {
    // Chrome only lets remote WebRTC audio into Web Audio while an element is playing it
    const el = new Audio(); el.muted = true; el.srcObject = stream; el.play().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    src.connect(ch.hp);
    ch.inputs.push({ stream, src, el });
  }
  function dropInput(ch, stream) {
    ch.inputs = ch.inputs.filter(x => { if (x.stream !== stream) return true; try { x.src.disconnect(); } catch {} x.el.srcObject = null; return false; });
  }
  function removeChannel(key) {
    const ch = chans.get(key); if (!ch) return;
    stopTrack(ch);
    ch.inputs.forEach(x => { try { x.src.disconnect(); } catch {} x.el.srcObject = null; });
    [ch.hp, ch.peq, ch.comp, ch.gate, ch.gain, ch.lim, ch.mon].forEach(n => { try { n.disconnect(); } catch {} });
    chans.delete(key);
    renderMixer();
  }
  function applySet(ch) {
    const s = ch.set, t = ctx.currentTime;
    const voice = s.fx === 'voice' || s.fx === 'gate';
    ch.hp.frequency.setTargetAtTime(s.fx === 'off' ? 10 : 85, t, 0.02);
    ch.peq.gain.setTargetAtTime(voice ? 3 : 0, t, 0.02);
    ch.comp.threshold.setTargetAtTime(voice ? -26 : 0, t, 0.02);
    ch.comp.ratio.setTargetAtTime(voice ? 3.5 : 1, t, 0.02);
    ch.comp.knee.setTargetAtTime(voice ? 10 : 0, t, 0.02);
    ch.comp.attack.setTargetAtTime(0.005, t, 0.02);
    ch.comp.release.setTargetAtTime(0.2, t, 0.02);
    if (ch.gate.parameters) { ch.gate.parameters.get('enabled').setValueAtTime(s.fx === 'gate' ? 1 : 0, t); ch.gate.parameters.get('threshold').setValueAtTime(-48, t); }
    const makeup = voice ? 1.7 : 1;
    ch.gain.gain.setTargetAtTime(s.mute ? 0 : s.vol * makeup, t, 0.03);
    ch.mon.gain.setTargetAtTime(s.listen ? 1 : 0, t, 0.03);
    store.set(prefsKey(ch), s);
  }

  // ---------- sources ----------
  let dmMic = null;
  async function addDmMic() {
    $('#recErr').textContent = '';
    await ensureCtx();
    try {
      const id = $('#recMicDev').value;
      const ns = $('#recNs').checked;
      const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: ns, noiseSuppression: ns, autoGainControl: false, channelCount: 1, ...(id ? { deviceId: { exact: id } } : {}) } });
      dmMic?.getTracks().forEach(t => t.stop());
      dmMic = st;
      addChannel('dm', 'You (DM)', 'dm', st);
      st.getAudioTracks()[0].addEventListener('ended', () => { removeChannel('dm'); dmMic = null; renderSources(); });
      listMics();
    } catch (e) { $('#recErr').textContent = e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in the address bar and try again.' : 'Couldn’t open the microphone: ' + e.message; }
    renderSources();
  }
  function removeDmMic() { dmMic?.getTracks().forEach(t => t.stop()); dmMic = null; removeChannel('dm'); renderSources(); }
  async function listMics() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default');
      const keep = $('#recMicDev').value;
      $('#recMicDev').innerHTML = '<option value="">Default microphone</option>' + devs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Microphone ' + (i + 1))}</option>`).join('');
      $('#recMicDev').value = keep;
    } catch {}
  }

  // The table's own sound: soundboard, effects and any live share (Pocket Bard etc.)
  let tableLive = null;
  async function setTable(on) {
    store.set('tt.rec.table', on);
    if (!on) { removeChannel('table'); tableLive = null; renderSources(); return; }
    await ensureCtx();
    const eng = TT.dm.engine;
    if (!eng.ctx) await eng.unlock();
    const tap = eng.tap();
    if (!tap) { $('#recErr').textContent = 'Click anywhere on the page first so the browser lets sound start.'; return; }
    const ch = chans.get('table') || addChannel('table', 'Table sound', 'table', tap);
    syncLive(ch);
    renderSources();
  }
  function syncLive(ch = chans.get('table')) {
    if (!ch) return;
    const live = TT.dm.liveStream();
    if (live === tableLive) return;
    if (tableLive) dropInput(ch, tableLive);
    tableLive = live;
    if (live) addInput(ch, live);
  }
  setInterval(() => syncLive(), 2000);

  // Players' microphones arrive through the DM screen's connection.
  TT.dm.on('mic', async (pl, stream) => {
    const key = 'p:' + pl.c.peer;
    if (!stream) { removeChannel(key); return; }
    await ensureCtx();
    addChannel(key, pl.name, 'player', stream);
    toast(pl.name + ' shared their mic');
  });

  // ---------- recording ----------
  let rec = null;   // the session being recorded
  const mimeType = () => ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'].find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
  const extOf = mime => /ogg/.test(mime) ? 'ogg' : /mp4/.test(mime) ? 'm4a' : 'webm';

  function startTrack(ch, isMix) {
    if (!rec || (isMix ? rec : ch).mr) return;
    const mime = mimeType();
    let mr;
    try { mr = new MediaRecorder((isMix ? mixDest : ch.dest).stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: isMix || ch.kind === 'table' ? 160000 : 96000 }); }
    catch (e) { $('#recErr').textContent = 'This browser can’t record audio here: ' + e.message; return; }
    const name = isMix ? 'Full mix' : ch.kind === 'player' ? ch.name : ch.name;
    const t = { id: uid(), name, kind: isMix ? 'mix' : ch.kind, offset: Date.now() - rec.started, mime: mr.mimeType || mime, bytes: 0 };
    rec.tracks.push(t);
    let seq = 0;
    const session = rec;
    mr.ondataavailable = e => {
      if (!e.data || !e.data.size) return;
      t.bytes += e.data.size;
      const k = seq++;
      DB.putChunk(t.id, k, e.data).catch(() => { $('#recErr').textContent = 'Storage is full: the recording can’t be saved. Stop and free up space.'; });
    };
    mr.onstop = () => { t.length = Date.now() - session.started - t.offset; saveSession(session); };
    mr.start(2000);
    (isMix ? rec : ch).mr = mr;
    saveSession(rec);
  }
  function stopTrack(ch) { if (ch?.mr && ch.mr.state !== 'inactive') ch.mr.stop(); if (ch) ch.mr = null; }

  async function start() {
    $('#recErr').textContent = '';
    if (!window.MediaRecorder) { $('#recErr').textContent = 'This browser can’t record. Use Chrome, Edge or Firefox on a computer.'; return; }
    await ensureCtx();
    if (store.get('tt.rec.table', true) && !chans.has('table')) await setTable(true);
    if (!chans.size) { $('#recErr').textContent = 'Nothing to record yet. Add your mic, turn on the table’s sound, or ask players to share their mics.'; return; }
    try { await navigator.storage?.persist?.(); } catch {}
    const c = TT.campaigns.current();
    const name = $('#recName').value.trim() || `${c.name} – ${new Date().toLocaleDateString()}`;
    rec = { id: uid(), name, campaign: c.id, started: Date.now(), tracks: [], markers: [], ended: null };
    sessions.unshift(rec);
    startTrack(null, true);
    for (const ch of chans.values()) startTrack(ch);
    await saveSession(rec);
    TT.dm.setRec({ on: true, sid: rec.id, since: TT.now() });
    renderRec(); renderList();
    window.addEventListener('beforeunload', warn);
  }
  async function stop() {
    if (!rec) return;
    const s = rec;
    const all = [s, ...chans.values()].map(x => x.mr).filter(m => m && m.state !== 'inactive');
    await Promise.all(all.map(m => new Promise(r => { m.addEventListener('stop', () => setTimeout(r, 50), { once: true }); m.stop(); })));
    s.mr = null; chans.forEach(ch => { ch.mr = null; });
    s.ended = Date.now();
    rec = null;
    await saveSession(s);
    TT.dm.setRec({ on: false, sid: s.id });
    window.removeEventListener('beforeunload', warn);
    renderRec(); renderList();
    toast('Recording saved. Players’ studio tracks will arrive in a moment.');
  }
  const warn = e => { e.preventDefault(); e.returnValue = ''; };
  setInterval(() => { if (rec) { rec.lastAt = Date.now(); saveSession(rec); } }, 10000);
  function mark() {
    if (!rec) return;
    const label = $('#recMarkLbl').value.trim() || 'Marker ' + (rec.markers.length + 1);
    rec.markers.push({ t: Date.now() - rec.started, label });
    $('#recMarkLbl').value = '';
    saveSession(rec); renderRec();
    toast('Marked ' + hms(Date.now() - rec.started) + ' · ' + label);
  }
  TT.rec = { active: () => !!rec };

  // ---------- studio-quality tracks sent by players at the end ----------
  const incoming = new Map();   // tid -> { session, track, got }
  TT.dm.on('data:up', async (pl, d) => {
    const s = sessions.find(x => x.id === d.sid);
    if (!s || typeof d.tid !== 'string' || !/^[\w-]{6,64}$/.test(d.tid)) return;
    let inc = incoming.get(d.tid);
    if (!inc) {
      let t = s.tracks.find(x => x.id === 'st-' + d.tid);
      if (!t) {
        t = { id: 'st-' + d.tid, name: pl.name + ' (studio)', kind: 'studio', offset: Math.max(0, Math.round((Number(d.startedAt) || s.started) - s.started)), mime: String(d.mime || 'audio/webm').slice(0, 60), bytes: 0, total: Number(d.total) || 0, length: Number(d.length) || 0 };
        s.tracks.push(t);
      }
      inc = { s, t }; incoming.set(d.tid, inc);
    }
    if (d.data && d.data.byteLength) {
      await DB.putChunk(inc.t.id, Number(d.seq) || 0, new Blob([d.data])).catch(() => {});
      inc.t.bytes += d.data.byteLength;
    }
    if (d.done) { inc.t.done = true; incoming.delete(d.tid); await saveSession(inc.s); TT.dm.send(pl, { t: 'up.ok', tid: d.tid }); toast(pl.name + '’s studio track arrived'); }
    renderListSoon();
  });

  // ---------- downloads ----------
  async function trackBlob(t) {
    const cs = (await DB.chunks(t.id)).sort((a, b) => a.seq - b.seq);
    return new Blob(cs.map(c => c.blob), { type: (t.mime || 'audio/webm').split(';')[0] });
  }
  const fileName = (s, t, i) => `${String(i + 1).padStart(2, '0')} ${safe(t.name)}${t.offset > 1500 ? ' (starts at ' + hms(t.offset).replace(/:/g, '-') + ')' : ''}.${extOf(t.mime || '')}`;
  const markersAudacity = s => s.markers.map(m => `${(m.t / 1000).toFixed(3)}\t${(m.t / 1000).toFixed(3)}\t${m.label}`).join('\n') + '\n';
  const chapters = s => s.markers.map(m => `${hms(m.t)} ${m.label}`).join('\n') + '\n';
  const timeline = s => `${s.name}\nRecorded ${new Date(s.started).toLocaleString()}\n\nTrack start times (line them up at these points in your editor):\n` + s.tracks.map((t, i) => `${fileName(s, t, i)}  →  starts at ${hms(t.offset)}${t.kind === 'studio' ? ' (approximate, recorded on the player’s device; nudge to line up with the mix)' : ''}`).join('\n') + '\n';
  function save(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }

  async function downloadAll(s, btn) {
    const total = s.tracks.reduce((a, t) => a + t.bytes, 0);
    if (total > 1.5 * 1073741824) { toast('That’s too big for one zip file. Download the tracks one by one.'); return; }
    btn.disabled = true; const old = btn.textContent; btn.textContent = 'Zipping…';
    try {
      const JSZip = await TT.loadLib('JSZip');
      const z = new JSZip();
      for (const [i, t] of s.tracks.entries()) z.file(fileName(s, t, i), await trackBlob(t));
      z.file('timeline.txt', timeline(s));
      if (s.markers.length) { z.file('markers (Audacity labels).txt', markersAudacity(s)); z.file('chapters.txt', chapters(s)); }
      save(await z.generateAsync({ type: 'blob', compression: 'STORE' }), safe(s.name) + '.zip');
    } catch (e) { toast('Couldn’t make the zip: ' + e.message); }
    btn.disabled = false; btn.textContent = old;
  }
  async function delSession(s) {
    if (!confirm(`Delete the recording “${s.name}”? This can’t be undone.`)) return;
    for (const t of s.tracks) await DB.delChunks(t.id).catch(() => {});
    await DB.delSession(s.id).catch(() => {});
    sessions = sessions.filter(x => x !== s);
    renderList();
  }

  // ---------- rendering ----------
  function renderSources() {
    $('#recMicAdd').hidden = !!dmMic; $('#recMicDrop').hidden = !dmMic;
    $('#recTable').checked = chans.has('table');
  }
  function renderMixer() {
    const list = [...chans.values()].sort((a, b) => ({ dm: 0, table: 1, player: 2 }[a.kind] - { dm: 0, table: 1, player: 2 }[b.kind]));
    $('#mixer').innerHTML = list.map(ch => `<div class="strip" data-ch="${esc(ch.key)}">
      <div class="strip-top"><b>${esc(ch.name)}</b><span class="small muted">${ch.kind === 'table' ? 'soundboard + live share' : ch.kind === 'dm' ? 'your mic' : 'player mic'}</span><span class="rec-dot" title="Recording">●</span></div>
      <div class="meter"><i></i></div>
      <div class="hstack"><button class="small" data-chmute aria-pressed="${ch.set.mute}">Mute</button><button class="small" data-chlisten aria-pressed="${ch.set.listen}" title="Hear this source on your speakers (use headphones to avoid echo)">Listen</button></div>
      <label class="row small muted">Volume <input type="range" min="0" max="2" step="0.01" value="${ch.set.vol}" data-chvol aria-label="${esc(ch.name)} volume"></label>
      <select class="small" data-chfx aria-label="${esc(ch.name)} filter" title="${esc(FX_HELP)}">${Object.entries(FX).filter(([k]) => k !== 'gate' || gateOk).map(([k, v]) => `<option value="${k}"${k === ch.set.fx ? ' selected' : ''}>${v}</option>`).join('')}</select>
    </div>`).join('') || '<div class="empty">No sources yet. Add your mic, turn on the table’s sound, or tick “Ask players to share their mics”.</div>';
    renderRec();
  }
  function renderRec() {
    const on = !!rec;
    $('#recBtn').textContent = on ? '■ Stop recording' : '● Start recording';
    $('#recBtn').classList.toggle('danger', on); $('#recBtn').classList.toggle('primary', !on);
    $('#recMark').disabled = !on;
    $('#recName').disabled = on;
    $('#recBadge').hidden = !on;
    document.querySelectorAll('.strip').forEach(el => el.classList.toggle('recording', on && !!chans.get(el.dataset.ch)?.mr));
    $('#recInfo').textContent = on ? `${rec.tracks.length} tracks · ${rec.markers.length} marker${rec.markers.length === 1 ? '' : 's'}` : '';
    tickTime();
  }
  function tickTime() { $('#recTime').textContent = rec ? hms(Date.now() - rec.started) : '0:00'; }
  setInterval(tickTime, 500);
  let listT = null; const renderListSoon = () => { clearTimeout(listT); listT = setTimeout(renderList, 400); };
  function renderList() {
    const cid = TT.campaigns.current().id;
    const mine = sessions.filter(s => s.campaign === cid).sort((a, b) => b.started - a.started);
    const other = sessions.length - mine.length;
    $('#recList').innerHTML = mine.map(s => {
      const dur = (s.ended || Date.now()) - s.started;
      const size = s.tracks.reduce((a, t) => a + t.bytes, 0);
      return `<div class="rec-sess" data-sess="${esc(s.id)}">
        <div class="hstack" style="justify-content:space-between"><b>${esc(s.name)}</b><span class="small muted">${new Date(s.started).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${hms(dur)} · ${mb(size)}${s.ended ? '' : ' · <span class="ember">recording</span>'}</span></div>
        <ul>${s.tracks.map((t, i) => `<li><span>${esc(t.name)}${t.offset > 1500 ? ` <span class="muted small">starts at ${hms(t.offset)}</span>` : ''}${t.kind === 'studio' && !t.done ? ` <span class="muted small">receiving ${t.total ? Math.min(99, Math.round(t.bytes / t.total * 100)) + '%' : '…'}</span>` : ''}</span><span class="muted small">${mb(t.bytes)}</span><button class="small" data-dl="${esc(t.id)}" ${!s.ended || (t.kind === 'studio' && !t.done) ? 'disabled' : ''}>Download</button></li>`).join('')}</ul>
        ${s.markers.length ? `<details class="small"><summary>${s.markers.length} marker${s.markers.length === 1 ? '' : 's'}</summary><p>${s.markers.map(m => `${hms(m.t)} ${esc(m.label)}`).join('<br>')}</p></details>` : ''}
        <div class="hstack">${s.ended ? `<button class="small primary" data-zip>Download all (.zip)</button>${s.markers.length ? '<button class="small" data-marks>Markers for Audacity</button>' : ''}<button class="small ghost danger" data-sdel>Delete</button>` : ''}</div>
      </div>`;
    }).join('') || '<div class="empty">No recordings for this campaign yet.</div>';
    $('#recOther').textContent = other ? `${other} recording${other === 1 ? '' : 's'} in other campaigns.` : '';
    storageInfo();
  }
  async function storageInfo() {
    try { const e = await navigator.storage.estimate(); $('#recStore').textContent = `Browser storage: ${mb(e.usage || 0)} used of about ${mb(e.quota || 0)} available.`; } catch {}
  }
  // meters
  const buf = new Float32Array(1024);
  (function meter() {
    for (const ch of chans.values()) {
      const el = document.querySelector(`.strip[data-ch="${CSS.escape(ch.key)}"] .meter i`); if (!el) continue;
      ch.an.getFloatTimeDomainData(buf);
      let pk = 0; for (const v of buf) pk = Math.max(pk, Math.abs(v));
      el.style.width = Math.min(100, pk * 110).toFixed(0) + '%';
      el.classList.toggle('hot', pk > 0.95);
    }
    requestAnimationFrame(meter);
  })();

  // ---------- controls ----------
  $('#recBtn').addEventListener('click', () => rec ? stop() : start());
  $('#recMark').addEventListener('click', mark);
  $('#recMarkLbl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); mark(); } });
  document.addEventListener('keydown', e => {
    if (document.body.dataset.tab !== 'rec' || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'm' || e.key === 'M') { e.preventDefault(); mark(); }
  });
  $('#recMicAdd').addEventListener('click', addDmMic);
  $('#recMicDrop').addEventListener('click', removeDmMic);
  $('#recMicDev').addEventListener('focus', listMics, { once: true });
  $('#recMicDev').addEventListener('change', () => { if (dmMic) addDmMic(); });
  $('#recNs').checked = store.get('tt.rec.ns', true);
  $('#recNs').addEventListener('change', e => { store.set('tt.rec.ns', e.target.checked); if (dmMic) addDmMic(); });
  $('#recTable').addEventListener('change', e => setTable(e.target.checked));
  $('#recAsk').addEventListener('change', e => TT.dm.setRec({ ask: e.target.checked }));
  $('#mixer').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const ch = chans.get(b.closest('[data-ch]')?.dataset.ch); if (!ch) return;
    if (b.hasAttribute('data-chmute')) ch.set.mute = !ch.set.mute;
    else if (b.hasAttribute('data-chlisten')) ch.set.listen = !ch.set.listen;
    else return;
    b.setAttribute('aria-pressed', String(b.hasAttribute('data-chmute') ? ch.set.mute : ch.set.listen));
    applySet(ch);
  });
  $('#mixer').addEventListener('input', e => {
    const ch = chans.get(e.target.closest('[data-ch]')?.dataset.ch); if (!ch) return;
    if (e.target.hasAttribute('data-chvol')) { ch.set.vol = Number(e.target.value); applySet(ch); }
  });
  $('#mixer').addEventListener('change', e => {
    const ch = chans.get(e.target.closest('[data-ch]')?.dataset.ch); if (!ch) return;
    if (e.target.hasAttribute('data-chfx')) { ch.set.fx = e.target.value; applySet(ch); }
  });
  $('#recList').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    const s = sessions.find(x => x.id === b.closest('[data-sess]')?.dataset.sess); if (!s) return;
    if (b.dataset.dl) {
      const i = s.tracks.findIndex(t => t.id === b.dataset.dl), t = s.tracks[i];
      b.disabled = true; try { save(await trackBlob(t), safe(s.name) + ' - ' + fileName(s, t, i)); } finally { b.disabled = false; }
    }
    else if (b.hasAttribute('data-zip')) downloadAll(s, b);
    else if (b.hasAttribute('data-marks')) save(new Blob([markersAudacity(s)], { type: 'text/plain' }), safe(s.name) + ' markers.txt');
    else if (b.hasAttribute('data-sdel')) delSession(s);
  });
  window.addEventListener('campaignchange', renderList);
  window.addEventListener('tabchange', e => { if (e.detail === 'rec') { renderList(); if (store.get('tt.rec.table', true) && !chans.has('table') && TT.dm.engine.ctx) setTable(true); } });

  (async () => {
    $('#recAsk').checked = false;
    try {
      await DB.open();
      sessions = await DB.sessions();
      // a recording interrupted by a crash or closed tab: keep what was saved
      for (const s of sessions) if (!s.ended) { s.ended = s.lastAt || s.started; s.interrupted = true; saveSession(s); }
    } catch { $('#recErr').textContent = 'This browser can’t store recordings (private browsing?).'; }
    renderSources(); renderMixer(); renderList();
  })();
}
