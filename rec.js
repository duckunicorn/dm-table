// Recording tab: a small mixing desk and multitrack recorder for turning sessions into a podcast.
// Every source is its own track: each player's mic, your mic, sound effects, ambience, music and live share,
// plus a full mix and a mix without music (so you can lay copyright-free music under it later).
// Players who share their mic also record themselves locally in better quality and send that file at the end.
{
  const { esc, $, store } = TT;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const hms = ms => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
  const hhmmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(x => String(x).padStart(2, '0')).join(':'); };
  const mb = b => (b / 1048576).toFixed(b > 104857600 ? 0 : 1) + ' MB';
  const safe = s => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'track';
  const VOICE = k => k === 'dm' || k === 'player';
  const TABLE = ['sfx', 'amb', 'music', 'live'];
  const KIND = { dm: 'your mic', player: 'player mic', sfx: 'sound effects', amb: 'ambience', music: 'soundboard music', live: 'live share' };
  const TRACK_NAME = { sfx: 'Sound effects', amb: 'Ambience', music: 'Music (soundboard)', live: 'Live share' };

  // ---------- storage ----------
  // Chunks are saved as they arrive, so a crash or closed tab loses at most a few seconds.
  const DB = {
    db: null,
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('dm-table-rec', 2);
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks', { keyPath: 'k' });
          if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'k' });
        };
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => rej(r.error);
      });
    },
    req(store_, mode, fn) {
      return new Promise((res, rej) => { const q = fn(this.db.transaction(store_, mode).objectStore(store_)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    },
    sessions() { return this.req('sessions', 'readonly', s => s.getAll()); },
    putSession(v) { return this.req('sessions', 'readwrite', s => s.put(JSON.parse(JSON.stringify(v, (k, x) => k.startsWith('_') ? undefined : x)))); },
    delSession(id) { return this.req('sessions', 'readwrite', s => s.delete(id)); },
    putChunk(track, seq, blob) { return this.req('chunks', 'readwrite', s => s.put({ k: track + ':' + String(seq).padStart(7, '0'), track, seq, blob })); },
    range: t => IDBKeyRange.bound(t + ':', t + ':\uffff'),
    chunks(track) { return this.req('chunks', 'readonly', s => s.getAll(this.range(track))); },
    delChunks(track) { return this.req('chunks', 'readwrite', s => s.delete(this.range(track))); },
    kvGet(k) { return this.req('kv', 'readonly', s => s.get(k)).then(r => r?.v); },
    kvPut(k, v) { return this.req('kv', 'readwrite', s => s.put({ k, v })); },
  };
  let sessions = [];
  const saveSession = s => DB.putSession(s).catch(() => {});
  const storageErr = () => { $('#recErr').textContent = 'Browser storage is full, so the browser copy can’t be saved. Free up space, or rely on the folder copy.'; };

  // ---------- saving to a folder on this computer ----------
  const folder = { root: null };
  const canFolder = typeof window.showDirectoryPicker === 'function';
  const sessDirs = new Map();   // session id -> directory handle
  async function chooseFolder() {
    try {
      const h = await window.showDirectoryPicker({ id: 'dmtable-rec', mode: 'readwrite', startIn: 'music' });
      folder.root = h; await DB.kvPut('folder', h);
      toast('Recordings will be saved in “' + h.name + '”');
    } catch (e) { if (e.name !== 'AbortError') $('#recErr').textContent = 'Couldn’t use that folder: ' + e.message; }
    renderFolder();
  }
  async function folderOk() {
    if (!folder.root) return false;
    try {
      let p = await folder.root.queryPermission({ mode: 'readwrite' });
      if (p !== 'granted') p = await folder.root.requestPermission({ mode: 'readwrite' });
      return p === 'granted';
    } catch { return false; }
  }
  async function dirFor(s, create) {
    if (sessDirs.has(s.id)) return sessDirs.get(s.id);
    if (!folder.root || !s.dir) return null;
    try { const d = await folder.root.getDirectoryHandle(s.dir, { create }); sessDirs.set(s.id, d); return d; } catch { return null; }
  }
  // Writes a growing file. Chrome only finalizes a file when it's closed, so it's closed and reopened every few minutes.
  function fileWriter(dir, name) {
    let fh = null, w = null, size = 0, last = Date.now();
    const st = { failed: false, chain: null };
    const open = async keep => { fh = fh || await dir.getFileHandle(name, { create: true }); w = await fh.createWritable({ keepExistingData: keep }); if (keep) await w.seek(size); };
    const fail = e => { st.failed = true; console.warn('folder write failed', e); };
    st.chain = open(false).catch(fail);
    st.write = blob => {
      if (st.failed) return;
      st.chain = st.chain.then(async () => {
        if (st.failed) return;
        await w.write(blob); size += blob.size;
        if (Date.now() - last > 4 * 60 * 1000) { await w.close(); last = Date.now(); await open(true); }
      }).catch(fail);
    };
    st.close = () => (st.chain = st.chain.then(() => w?.close()).catch(fail));
    return st;
  }
  async function writeFile(dir, name, data) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); await w.write(data); await w.close();
  }

  // ---------- the mixing desk ----------
  const FX = { off: 'No filter', rumble: 'Cut rumble', voice: 'Podcast voice', gate: 'Podcast voice + gate' };
  const FX_HELP = 'Cut rumble removes low hum and desk thumps. Podcast voice also evens out loud and quiet moments and adds a little clarity. The gate silences the mic between words, which hides background noise.';
  let ctx = null, mixBus = null, mixDest = null, nmBus = null, nmDest = null, gateOk = false;
  const chans = new Map();   // key -> channel
  const GATE = `class G extends AudioWorkletProcessor{static get parameterDescriptors(){return[{name:'threshold',defaultValue:-50},{name:'enabled',defaultValue:0}]}
constructor(){super();this.env=0;this.g=1;this.hold=0}
process(i,o,p){const a=i[0],b=o[0];if(!a||!a.length)return true;const en=p.enabled[0]>0.5,th=Math.pow(10,p.threshold[0]/20),n=a[0].length;
for(let k=0;k<n;k++){let x=0;for(let c=0;c<a.length;c++)x=Math.max(x,Math.abs(a[c][k]));this.env=Math.max(x,this.env*0.9997);
if(this.env>th)this.hold=sampleRate*0.25;else if(this.hold>0)this.hold--;const t=!en||this.hold>0?1:0;this.g+=(t-this.g)*(t>this.g?0.02:0.0004);
for(let c=0;c<b.length;c++)b[c][k]=(a[c]||a[0])[k]*this.g}return true}}
registerProcessor('tt-gate',G)`;

  function limiter() {
    const l = ctx.createDynamicsCompressor();
    l.threshold.value = -4; l.knee.value = 0; l.ratio.value = 20; l.attack.value = 0.002; l.release.value = 0.1;
    return l;
  }
  async function ensureCtx() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
      mixBus = ctx.createGain(); mixBus.gain.value = 0.8; mixDest = ctx.createMediaStreamDestination();
      nmBus = ctx.createGain(); nmBus.gain.value = 0.8; nmDest = ctx.createMediaStreamDestination();
      const l1 = limiter(), l2 = limiter();
      mixBus.connect(l1); l1.connect(mixDest); nmBus.connect(l2); l2.connect(nmDest);
      try { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([GATE], { type: 'text/javascript' }))); gateOk = true; } catch { gateOk = false; }
    }
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch {} }
    return ctx;
  }
  const prefsKey = ch => 'tt.rec.ch.' + (ch.kind === 'player' ? 'p:' + ch.name.toLowerCase() : ch.kind);
  const defaults = kind => VOICE(kind) ? { vol: 1, mute: false, fx: 'voice', listen: false } : { vol: 1, mute: false, fx: 'off', listen: false };

  function addChannel(key, name, kind, stream) {
    removeChannel(key);
    const ch = { key, name, kind, inputs: [], lastVoice: Date.now(), check: checks.get(key) || null };
    ch.set = { ...defaults(kind), ...store.get(prefsKey(ch), {}) };
    const stereo = !VOICE(kind);
    ch.hp = ctx.createBiquadFilter(); ch.hp.type = 'highpass'; ch.hp.Q.value = 0.7;
    ch.peq = ctx.createBiquadFilter(); ch.peq.type = 'peaking'; ch.peq.frequency.value = 3200; ch.peq.Q.value = 0.8;
    ch.comp = ctx.createDynamicsCompressor();
    ch.gate = gateOk ? new AudioWorkletNode(ctx, 'tt-gate', { channelCount: stereo ? 2 : 1, channelCountMode: 'explicit', outputChannelCount: [stereo ? 2 : 1] }) : ctx.createGain();
    ch.gain = ctx.createGain();
    ch.lim = limiter();
    ch.an = ctx.createAnalyser(); ch.an.fftSize = 1024;            // what you hear (meters, mic-silence warnings)
    ch.mon = ctx.createGain(); ch.mon.gain.value = 0;
    ch.recG = ctx.createGain(); ch.recG.gain.value = off ? 0 : 1;   // what gets recorded (silenced while off the record)
    ch.anRec = ctx.createAnalyser(); ch.anRec.fftSize = 1024;
    ch.dest = ctx.createMediaStreamDestination();
    if (!stereo) ch.dest.channelCount = 1;
    ch.hp.connect(ch.peq); ch.peq.connect(ch.comp); ch.comp.connect(ch.gate); ch.gate.connect(ch.gain); ch.gain.connect(ch.lim);
    ch.lim.connect(ch.an); ch.lim.connect(ch.mon); ch.mon.connect(ctx.destination); ch.lim.connect(ch.recG);
    ch.recG.connect(ch.dest); ch.recG.connect(ch.anRec); ch.recG.connect(mixBus);
    if (kind !== 'music' && kind !== 'live') ch.recG.connect(nmBus);
    chans.set(key, ch);
    if (stream) addInput(ch, stream);
    applySet(ch);
    if (rec) { startRecorder(ch, ch.dest.stream, trackName(ch), kind); startTx(ch); }
    renderMixer();
    return ch;
  }
  const trackName = ch => TRACK_NAME[ch.kind] || ch.name;
  function addInput(ch, stream) {
    // Chrome only lets remote WebRTC audio into Web Audio while an element is playing it
    const el = new Audio(); el.muted = true; el.srcObject = stream; el.play().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    src.connect(ch.hp);
    ch.inputs.push({ stream, src, el });
  }
  function removeChannel(key) {
    const ch = chans.get(key); if (!ch) return;
    stopRecorder(ch); stopTx(ch);
    ch.inputs.forEach(x => { try { x.src.disconnect(); } catch {} x.el.srcObject = null; });
    [ch.hp, ch.peq, ch.comp, ch.gate, ch.gain, ch.lim, ch.mon, ch.recG].forEach(n => { try { n.disconnect(); } catch {} });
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

  // The table's own sound, split by kind: effects, ambience, music, and any live share (Pocket Bard etc.)
  let liveIn = null;
  async function setTable(on) {
    store.set('tt.rec.table', on);
    if (!on) { TABLE.forEach(k => removeChannel(k)); liveIn = null; renderSources(); return; }
    await ensureCtx();
    const eng = TT.dm.engine;
    if (!eng.ctx) await eng.unlock();
    if (!eng.bus) { $('#recErr').textContent = 'Click anywhere on the page first so the browser lets sound start.'; return; }
    for (const k of ['sfx', 'amb', 'music']) if (!chans.has(k)) addChannel(k, TRACK_NAME[k], k, eng.tap(k));
    liveIn = undefined; syncLive();
    renderSources();
  }
  function syncLive() {
    if (!chans.has('sfx')) return;   // the table's sound isn't being recorded
    const live = TT.dm.liveStream();
    if (live === liveIn) return;
    liveIn = live;
    if (live) addChannel('live', TRACK_NAME.live, 'live', live);
    else removeChannel('live');
  }
  setInterval(syncLive, 2000);

  // Players' microphones arrive through the DM screen's connection.
  TT.dm.on('mic', async (pl, stream) => {
    const key = 'p:' + pl.c.peer;
    if (!stream) {
      if (chans.has(key) && rec) { logSys(pl.name + '’s mic disconnected'); toast(pl.name + '’s mic disconnected'); }
      removeChannel(key); return;
    }
    await ensureCtx();
    addChannel(key, pl.name, 'player', stream);
    toast(pl.name + ' shared their mic');
  });

  // ---------- recording ----------
  let rec = null;      // the session being recorded
  let off = false;     // off the record
  const mimeType = () => ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'].find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
  const extOf = mime => /ogg/.test(mime) ? 'ogg' : /mp4|m4a/.test(mime) ? 'm4a' : /mpeg|mp3/.test(mime) ? 'mp3' : /wav/.test(mime) ? 'wav' : /aac/.test(mime) ? 'aac' : /flac/.test(mime) ? 'flac' : /3gpp/.test(mime) ? '3gp' : /amr/.test(mime) ? 'amr' : 'webm';
  const fileName = (s, t, i) => `${String(i + 1).padStart(2, '0')} ${safe(t.name)}${t.offset > 1500 ? ' (starts at ' + hms(t.offset).replace(/:/g, '-') + ')' : ''}.${extOf(t.mime || '')}`;
  const writers = new Map();   // track id -> folder writer

  function startRecorder(holder, stream, name, kind) {
    if (!rec || holder.mr) return;
    const mime = mimeType();
    let mr;
    try { mr = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: VOICE(kind) ? 96000 : 160000 }); }
    catch (e) { $('#recErr').textContent = 'This browser can’t record audio here: ' + e.message; return; }
    const session = rec;
    const t = { id: uid(), name, kind, offset: Date.now() - session.started, mime: mr.mimeType || mime, bytes: 0 };
    session.tracks.push(t);
    const dir = sessDirs.get(session.id);
    const fw = dir ? fileWriter(dir, fileName(session, t, session.tracks.length - 1)) : null;
    if (fw) writers.set(t.id, fw);
    let seq = 0;
    mr.ondataavailable = e => {
      if (!e.data || !e.data.size) return;
      t.bytes += e.data.size;
      DB.putChunk(t.id, seq++, e.data).catch(storageErr);
      fw?.write(e.data);
    };
    mr.onstop = () => { t.length = Date.now() - session.started - t.offset; fw?.close(); saveSession(session); };
    mr.start(2000);
    holder.mr = mr;
    saveSession(session);
  }
  function stopRecorder(holder) { if (holder?.mr && holder.mr.state !== 'inactive') holder.mr.stop(); if (holder) holder.mr = null; }

  // Speech for the transcript: small, self-contained 5-minute pieces per voice, so Gemini can transcribe each speaker.
  const TX_EVERY = 5 * 60 * 1000;
  function startTx(ch) {
    if (!rec || !VOICE(ch.kind) || ch.txTimer) return;
    const session = rec;
    const run = () => {
      if (rec !== session || !chans.has(ch.key)) return;
      const mime = mimeType();
      let mr;
      try { mr = new MediaRecorder(ch.dest.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 }); } catch { return; }
      const c = { id: uid(), speaker: ch.name, t0: Date.now() - session.started, voiced: 0, parts: [] };
      ch.txCur = c;
      mr.ondataavailable = e => { if (e.data?.size) c.parts.push(e.data); };
      mr.onstop = async () => {
        c.dur = Date.now() - session.started - c.t0;
        if (c.voiced >= 1500 && c.parts.length) {
          const blob = new Blob(c.parts, { type: (mr.mimeType || 'audio/webm').split(';')[0] });
          try { const e = { id: c.id, speaker: c.speaker, dm: ch.kind === 'dm', t0: c.t0, dur: c.dur, voiced: c.voiced }; await DB.putChunk('tx-' + c.id, 0, blob); session.tx.chunks.push(e); saveSession(session); autoTx(session, e); } catch {}
        }
      };
      mr.start();
      ch.tx = mr;
    };
    run();
    ch.txTimer = setInterval(() => { if (ch.tx && ch.tx.state !== 'inactive') ch.tx.stop(); ch.tx = null; run(); }, TX_EVERY);
  }
  function stopTx(ch) { clearInterval(ch.txTimer); ch.txTimer = null; if (ch.tx && ch.tx.state !== 'inactive') ch.tx.stop(); ch.tx = null; ch.txCur = null; }

  async function start() {
    $('#recErr').textContent = '';
    if (!window.MediaRecorder) { $('#recErr').textContent = 'This browser can’t record. Use Chrome, Edge or Opera on a computer.'; return; }
    await ensureCtx();
    const podcast = (TT.mode?.rec?.() ?? 'podcast') === 'podcast';
    if (podcast && store.get('tt.rec.table', true) && !chans.has('sfx')) await setTable(true);
    if (!podcast && !dmMic) await addDmMic();   // recap only: just your mic
    if (!chans.size) { $('#recErr').textContent = 'Nothing to record yet. Add your mic, turn on the table’s sound, or ask players to share their mics.'; return; }
    try { await navigator.storage?.persist?.(); } catch {}
    const c = TT.campaigns.current();
    const name = $('#recName').value.trim() || `${c.name} – ${new Date().toLocaleDateString()}`;
    const s = { id: uid(), name, campaign: c.id, started: Date.now(), tracks: [], markers: [], log: [], offs: [], tx: { chunks: [], lines: null }, ended: null };
    // the folder copy, if one is set up
    if (folder.root) {
      if (await folderOk()) {
        const d = new Date(), p = n => String(n).padStart(2, '0');
        s.dir = safe(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())} ${name}`);
        if (!await dirFor(s, true)) { s.dir = null; toast('Couldn’t write to your folder, so this one is in the browser only.'); }
      } else toast('No permission for your folder, so this one is in the browser only.');
    }
    s.started = Date.now();
    rec = s; off = false;
    sessions.unshift(s);
    const np = TT.dm.nowPlaying(), sp = TT.spotify?.nowPlaying?.();
    if (np) logMusic('Soundboard music: ' + np);
    if (sp) logMusic('Spotify: ' + sp);
    if (TT.dm.liveStream()) logMusic('Live share playing');
    if (podcast) {   // the mixes are for editing a podcast; recap only keeps just your voice
      startRecorder(s._mixH = {}, mixDest.stream, 'Full mix', 'mix');
      startRecorder(s._nmH = {}, nmDest.stream, 'Mix without music', 'mix');
    }
    for (const ch of chans.values()) { startRecorder(ch, ch.dest.stream, trackName(ch), ch.kind); startTx(ch); }
    await saveSession(s);
    TT.dm.setRec({ on: true, off: false, sid: s.id, since: TT.now() });
    renderRec(); renderList();
    window.addEventListener('beforeunload', warn);
  }
  async function stop() {
    if (!rec) return;
    const s = rec;
    if (off) setOff(false);
    const holders = [s._mixH, s._nmH, ...chans.values()];
    const all = holders.map(x => x?.mr).concat([...chans.values()].map(c => c.tx)).filter(m => m && m.state !== 'inactive');
    chans.forEach(ch => { clearInterval(ch.txTimer); ch.txTimer = null; });
    await Promise.all(all.map(m => new Promise(r => { m.addEventListener('stop', () => setTimeout(r, 80), { once: true }); m.stop(); })));
    holders.forEach(x => { if (x) x.mr = null; }); chans.forEach(ch => { ch.tx = null; ch.txCur = null; });
    delete s._mixH; delete s._nmH;
    s.ended = Date.now();
    s.markers.forEach(m => { if (m.type === 'cut' && m.end == null) m.end = s.ended - s.started; });
    rec = null;
    await saveSession(s);
    TT.dm.setRec({ on: false, off: false, sid: s.id });
    window.removeEventListener('beforeunload', warn);
    renderRec(); renderList();
    toast('Recording saved. Players’ studio tracks will arrive in a moment.');
    await finishFolder(s);
  }
  const warn = e => { e.preventDefault(); e.returnValue = ''; };
  setInterval(() => { if (rec) { rec.lastAt = Date.now(); saveSession(rec); } }, 10000);

  // After stopping: make sure every file reached the folder, add the extra files, and (if asked) free the browser copy.
  async function finishFolder(s) {
    const dir = await dirFor(s, false);
    if (!dir) return;
    let ok = true;
    for (const [i, t] of s.tracks.entries()) {
      if (t.kind === 'studio') continue;   // arrives later, saved when it does
      const fw = writers.get(t.id);
      if (fw) { await fw.chain; writers.delete(t.id); }
      if (!fw || fw.failed) {
        try { await writeFile(dir, fileName(s, t, i), await trackBlob(t)); } catch { ok = false; continue; }
      }
      t.inFolder = true;
    }
    try { await writeExtras(s, dir); } catch { ok = false; }
    if (ok && !$('#recKeep').checked) {
      for (const t of s.tracks) if (t.inFolder && t.kind !== 'studio') { await DB.delChunks(t.id).catch(() => {}); t.browser = false; }
    }
    await saveSession(s); renderList();
    toast(ok ? 'Saved to your folder: ' + s.dir : 'Some files couldn’t be saved to your folder. They’re still in the browser.');
  }
  async function writeExtras(s, dir) {
    dir = dir || await dirFor(s, false);
    if (!dir) return;
    for (const f of extras(s)) await writeFile(dir, f.name, f.text);
  }
  async function saveAllToFolder(s, btn) {
    if (!folder.root) { await chooseFolder(); if (!folder.root) return; }
    if (!await folderOk()) { toast('No permission for that folder.'); return; }
    btn.disabled = true;
    if (!s.dir) { const d = new Date(s.started), p = n => String(n).padStart(2, '0'); s.dir = safe(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())} ${s.name}`); }
    const dir = await dirFor(s, true);
    if (!dir) { toast('Couldn’t write to that folder.'); btn.disabled = false; return; }
    for (const [i, t] of s.tracks.entries()) {
      if (t.browser === false || (t.kind === 'studio' && !t.done)) continue;
      try { await writeFile(dir, fileName(s, t, i), await trackBlob(t)); t.inFolder = true; } catch {}
    }
    await writeExtras(s, dir);
    await saveSession(s); renderList();
    toast('Saved to ' + folder.root.name + '/' + s.dir);
  }

  // ---------- off the record ----------
  function setOff(on) {
    if (!rec) { off = false; renderRec(); return; }
    if (on === off) return;
    off = on;
    const t = Date.now() - rec.started;
    for (const ch of chans.values()) ch.recG.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, 0.02);
    if (on) rec.offs.push({ s: t, e: null });
    else { const o = rec.offs[rec.offs.length - 1]; if (o && o.e == null) o.e = t; }
    TT.dm.setRec({ off: on });
    saveSession(rec); renderRec();
    toast(on ? 'Off the record: nothing is being recorded' : 'Back on the record');
  }

  // ---------- markers, music log ----------
  const TYPES = { highlight: '★ Highlight', chapter: '§ Chapter', cut: '✂ Cut', note: '• Note' };
  function mark(type, label, opts = {}) {
    if (!rec || !TYPES[type]) return;
    const t = Date.now() - rec.started;
    const count = rec.markers.filter(m => m.type === type).length + 1;
    if (type === 'cut') {
      const open = rec.markers.find(m => m.type === 'cut' && m.end == null);
      if (open) { open.end = t; toast('Cut ends at ' + hms(t)); }
      else { rec.markers.push({ t, type, label: label || 'Cut ' + count, end: null }); toast('Cut starts at ' + hms(t) + '. Press again to end it.'); }
    } else {
      rec.markers.push({ t, type, label: label || (type === 'highlight' ? 'Highlight ' + count : type === 'chapter' ? 'Chapter ' + count : 'Marker ' + count), auto: !!opts.auto });
      if (!opts.auto) toast(TYPES[type] + ' at ' + hms(t));
    }
    saveSession(rec); renderRec();
  }
  function markFromUi(type) {
    mark(type, $('#recMarkLbl').value.trim());
    $('#recMarkLbl').value = '';
  }
  function logMusic(text) { if (rec) { rec.log.push({ t: Date.now() - rec.started, kind: 'music', text }); saveSession(rec); renderRec(); } }
  function logSys(text) { if (rec) { rec.log.push({ t: Date.now() - rec.started, kind: 'sys', text }); saveSession(rec); } }
  TT.rec = {
    active: () => !!rec,
    mark: (type, label, opts) => mark(type, label, opts),
    log: (kind, text) => kind === 'music' ? logMusic(text) : logSys(text),
    off: on => setOff(on),
  };

  // ---------- exports ----------
  function cuts(s) {
    const end = (s.ended || Date.now()) - s.started;
    return [
      ...s.markers.filter(m => m.type === 'cut').map(m => ({ s: m.t, e: m.end ?? end, label: '✂ ' + m.label })),
      ...(s.offs || []).map(o => ({ s: o.s, e: o.e ?? end, label: '✂ Off the record' })),
    ];
  }
  const sec = ms => (ms / 1000).toFixed(3);
  function markersAudacity(s) {
    const rows = [
      ...s.markers.filter(m => m.type !== 'cut').map(m => ({ s: m.t, e: m.t, label: (m.type === 'highlight' ? '★ ' : m.type === 'chapter' ? '§ ' : '') + m.label })),
      ...cuts(s),
    ].sort((a, b) => a.s - b.s);
    return rows.map(r => `${sec(r.s)}\t${sec(r.e)}\t${r.label}`).join('\n') + '\n';
  }
  function chapters(s) {
    const ch = s.markers.filter(m => m.type === 'chapter').sort((a, b) => a.t - b.t);
    if (!ch.length || ch[0].t > 1000) ch.unshift({ t: 0, label: 'Start' });
    return ch.map(m => `${hhmmss(m.t)} ${m.label}`).join('\n') + '\n';
  }
  const csvq = x => '"' + String(x).replace(/"/g, '""') + '"';
  function markersCsv(s) {
    const rows = [
      ...s.markers.map(m => ({ type: m.type, s: m.t, e: m.type === 'cut' ? m.end : null, label: m.label })),
      ...(s.offs || []).map(o => ({ type: 'off the record', s: o.s, e: o.e, label: '' })),
      ...(s.log || []).map(l => ({ type: l.kind === 'music' ? 'music' : 'note', s: l.t, e: null, label: l.text })),
    ].sort((a, b) => a.s - b.s);
    return 'type,start,end,start (h:m:s),label\n' + rows.map(r => [r.type, sec(r.s), r.e == null ? '' : sec(r.e), hhmmss(r.s), csvq(r.label)].join(',')).join('\n') + '\n';
  }
  const musicLog = s => (s.log || []).filter(l => l.kind === 'music').map(l => `${hhmmss(l.t)}  ${l.text}`).join('\n') + '\n';
  const musicAudacity = s => (s.log || []).filter(l => l.kind === 'music').map(l => `${sec(l.t)}\t${sec(l.t)}\t♪ ${l.text}`).join('\n') + '\n';
  const timeline = s => `${s.name}\nRecorded ${new Date(s.started).toLocaleString()}\n\nTrack start times (line them up at these points in your editor):\n` + s.tracks.map((t, i) => `${fileName(s, t, i)}  →  starts at ${hhmmss(t.offset)}${t.app ? ` (recorded with the player’s recorder app: the file starts a few seconds earlier. Line up the three-note beep near its start with ${hhmmss(t.beep)}.${Math.floor(t.beep % 1000 / 100)} in the mix. Parts said off the record are not silenced in this track)` : t.kind === 'studio' ? ' (approximate, recorded on the player’s device; nudge to line up with the mix)' : ''}`).join('\n')
    + `\n\nThe "Mix without music" track has everyone's voices plus sound effects and ambience, but no soundboard music and no live share, so you can add your own music.\n`
    + (s.offs?.length ? `\nOff the record (silent in every track): ${s.offs.map(o => hhmmss(o.s) + '–' + hhmmss(o.e ?? ((s.ended || Date.now()) - s.started))).join(', ')}\n` : '');
  const transcriptText = s => (s.tx?.lines || []).map(l => `[${hhmmss(l.t)}] ${l.speaker}: ${l.text}`).join('\n') + '\n';
  function extras(s) {
    const f = [{ name: 'timeline.txt', text: timeline(s) }];
    if (s.markers.length || s.offs?.length) f.push({ name: 'markers (Audacity labels).txt', text: markersAudacity(s) }, { name: 'chapters.txt', text: chapters(s) });
    if (s.markers.length || s.log?.length || s.offs?.length) f.push({ name: 'markers and music log.csv', text: markersCsv(s) });
    if (s.log?.some(l => l.kind === 'music')) f.push({ name: 'music log.txt', text: musicLog(s) }, { name: 'music log (Audacity labels).txt', text: musicAudacity(s) });
    if (s.tx?.lines?.length) f.push({ name: 'transcript.txt', text: transcriptText(s) });
    if (s.notes?.md) f.push({ name: 'show notes.md', text: s.notes.md });
    return f;
  }
  async function trackBlob(t) {
    const cs = (await DB.chunks(t.id)).sort((a, b) => a.seq - b.seq);
    return new Blob(cs.map(c => c.blob), { type: (t.mime || 'audio/webm').split(';')[0] });
  }
  function save(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  async function downloadAll(s, btn) {
    const tracks = s.tracks.filter(t => t.browser !== false && !(t.kind === 'studio' && !t.done));
    const total = tracks.reduce((a, t) => a + t.bytes, 0);
    if (total > 1.5 * 1073741824) { toast('That’s too big for one zip file. Download the tracks one by one, or save to a folder.'); return; }
    btn.disabled = true; const old = btn.textContent; btn.textContent = 'Zipping…';
    try {
      const JSZip = await TT.loadLib('JSZip');
      const z = new JSZip();
      for (const t of tracks) z.file(fileName(s, t, s.tracks.indexOf(t)), await trackBlob(t));
      for (const f of extras(s)) z.file(f.name, f.text);
      save(await z.generateAsync({ type: 'blob', compression: 'STORE' }), safe(s.name) + '.zip');
    } catch (e) { toast('Couldn’t make the zip: ' + e.message); }
    btn.disabled = false; btn.textContent = old;
  }
  async function delSession(s) {
    if (!confirm(`Delete the recording “${s.name}” from this browser? This can’t be undone.${s.dir ? ' Files already saved in your folder stay there.' : ''}`)) return;
    for (const t of s.tracks) await DB.delChunks(t.id).catch(() => {});
    for (const c of s.tx?.chunks || []) await DB.delChunks('tx-' + c.id).catch(() => {});
    await DB.delSession(s.id).catch(() => {});
    sessions = sessions.filter(x => x !== s);
    renderList();
  }

  // a player started their recorder app: mark the beep so their file can be lined up
  TT.dm.on('data:apprec', (pl, d) => {
    const s = sessions.find(x => x.id === d.sid);
    if (!s || s.ended) return;
    s.log.push({ t: Math.max(0, Math.round((Number(d.beepAt) || Date.now()) - s.started)), kind: 'sys', text: `${pl.name} started their recorder app (beep)` });
    saveSession(s); renderListSoon();
  });
  // ---------- studio-quality tracks sent by players at the end ----------
  const incoming = new Map();
  TT.dm.on('data:up', async (pl, d) => {
    const s = sessions.find(x => x.id === d.sid);
    if (!s || typeof d.tid !== 'string' || !/^[\w-]{6,64}$/.test(d.tid)) return;
    let inc = incoming.get(d.tid);
    if (!inc) {
      let t = s.tracks.find(x => x.id === 'st-' + d.tid);
      if (!t) {
        const app = d.src === 'app';
        t = { id: 'st-' + d.tid, name: pl.name + (app ? ' (recorder app)' : ' (studio)'), kind: 'studio', offset: Math.max(0, Math.round((Number(d.startedAt) || s.started) - s.started)), mime: String(d.mime || 'audio/webm').slice(0, 60), bytes: 0, total: Number(d.total) || 0, length: Number(d.length) || 0 };
        if (app) { t.app = true; t.beep = Math.max(0, Math.round((Number(d.beepAt) || s.started) - s.started)); }
        s.tracks.push(t);
      }
      inc = { s, t }; incoming.set(d.tid, inc);
    }
    if (d.data && d.data.byteLength) {
      await DB.putChunk(inc.t.id, Number(d.seq) || 0, new Blob([d.data])).catch(() => {});
      inc.t.bytes += d.data.byteLength;
    }
    if (d.done) {
      inc.t.done = true; incoming.delete(d.tid);
      await saveSession(inc.s);
      TT.dm.send(pl, { t: 'up.ok', tid: d.tid });
      toast(pl.name + '’s studio track arrived');
      const dir = await dirFor(inc.s, false);
      if (dir) { try { await writeFile(dir, fileName(inc.s, inc.t, inc.s.tracks.indexOf(inc.t)), await trackBlob(inc.t)); inc.t.inFolder = true; await writeExtras(inc.s, dir); await saveSession(inc.s); } catch {} }
    }
    renderListSoon();
  });

  // ---------- mic check ----------
  const checks = new Map();   // channel key -> result
  let checking = false;
  async function runCheck() {
    if (checking) return;
    checking = true;
    const id = uid();
    const players = TT.dm.players();
    TT.dm.broadcast({ t: 'check', id });
    const waiting = new Map(players.map(p => [p.c.peer, p.name]));
    const results = [];
    $('#recCheck').disabled = true;
    $('#checkPhase').textContent = players.length ? 'Everyone: say a sentence, then stay quiet. A short test tone plays at the end.' : '';
    renderChecks(results, waiting);
    const unsub = TT.dm.on('data:check.res', (pl, d) => {
      if (d.id !== id || !waiting.has(pl.c.peer)) return;
      waiting.delete(pl.c.peer);
      const r = d.noMic ? null : sanitize(d.r);
      const key = 'p:' + pl.c.peer;
      checks.set(key, r);
      const ch = chans.get(key); if (ch) ch.check = r;
      results.push({ name: pl.name, r, noMic: !!d.noMic });
      renderChecks(results, waiting); renderMixer();
    });
    if (dmMic) {
      const r = await TT.micCheck(dmMic, { onPhase: ph => { $('#checkPhase').textContent = 'Your mic: ' + ({ speak: 'say a sentence now…', quiet: 'now stay quiet…', tone: 'playing a test tone…' }[ph] || ''); } });
      checks.set('dm', r); const ch = chans.get('dm'); if (ch) ch.check = r;
      results.unshift({ name: 'You (DM)', r });
    }
    $('#checkPhase').textContent = waiting.size ? 'Waiting for players…' : '';
    const until = Date.now() + 25000;
    while (waiting.size && Date.now() < until) { renderChecks(results, waiting); await sleep(400); }
    $('#checkPhase').textContent = '';
    renderChecks(results, waiting, true); renderMixer();
    unsub?.();
    $('#recCheck').disabled = false; checking = false;
  }
  function sanitize(r) {
    if (!r || typeof r !== 'object') return null;
    const v = Array.isArray(r.verdicts) ? r.verdicts.slice(0, 5).map(x => ({ k: String(x.k || ''), msg: String(x.msg || '').slice(0, 200) })) : [];
    return { ok: !v.length, verdicts: v, summary: String(r.summary || '').slice(0, 120), speechDb: Number(r.speechDb) || null, noiseDb: Number(r.noiseDb) || null };
  }
  function renderChecks(results, waiting, done) {
    const li = results.map(x => `<li><b>${esc(x.name)}</b>: ${x.noMic ? '<span class="muted">hasn’t shared their mic</span>' : !x.r ? '<span class="muted">no result</span>' : x.r.ok ? '<span class="good">✓ Sounds good</span>' : x.r.verdicts.map(v => `<span class="warn">${esc(v.msg)}</span>`).join('<br>')}</li>`);
    for (const n of waiting.values()) li.push(`<li><b>${esc(n)}</b>: <span class="muted">${done ? 'didn’t answer (ask them to reload their page)' : 'checking…'}</span></li>`);
    $('#checkList').innerHTML = li.join('') || (done ? '<li class="muted">No players connected, and your mic isn’t added.</li>' : '');
  }

  // Mic-silence warnings while recording: a mic that dies mid-session is easy to miss.
  const actBuf = new Float32Array(1024);
  const rms = an => { an.getFloatTimeDomainData(actBuf); let s = 0; for (const v of actBuf) s += v * v; return Math.sqrt(s / actBuf.length); };
  setInterval(() => {
    const now = Date.now();
    for (const ch of chans.values()) {
      if (!VOICE(ch.kind)) continue;
      if (rms(ch.an) > 0.006) { ch.lastVoice = now; if (ch.silentWarned) { ch.silentWarned = false; renderMixer(); } }
      if (ch.txCur && rms(ch.anRec) > 0.006) ch.txCur.voiced += 250;
    }
  }, 250);
  setInterval(() => {
    if (!rec || off) return;
    const now = Date.now(), voices = [...chans.values()].filter(c => VOICE(c.kind));
    const someoneTalking = voices.some(c => now - c.lastVoice < 2 * 60 * 1000);
    for (const ch of voices) {
      if (ch.kind !== 'player' || ch.silentWarned || ch.set.mute) continue;
      if (now - ch.lastVoice > 10 * 60 * 1000 && someoneTalking) {
        ch.silentWarned = true;
        toast(`${ch.name}’s mic has been silent for 10 minutes. Muted or unplugged?`);
        logSys(ch.name + '’s mic silent for 10 minutes');
        renderMixer();
      }
    }
  }, 30000);

  // ---------- transcript and show notes (Gemini) ----------
  // Each speaker's pieces are decoded, silence is squeezed out (to keep uploads small), and Gemini transcribes them.
  async function toWav16k(blob) {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    let buf;
    try { buf = await ac.decodeAudioData(await blob.arrayBuffer()); } finally { ac.close(); }
    const rate = 16000, len = Math.ceil(buf.duration * rate);
    if (!len) return null;
    const oc = new OfflineAudioContext(1, len, rate);
    const src = oc.createBufferSource(); src.buffer = buf; src.connect(oc.destination); src.start();
    const pcm = (await oc.startRendering()).getChannelData(0);
    // keep only the voiced parts (plus a little padding), and remember how to map times back
    const fr = 1600, voiced = [];
    for (let i = 0; i < pcm.length; i += fr) { let s = 0; const e = Math.min(i + fr, pcm.length); for (let j = i; j < e; j++) s += pcm[j] * pcm[j]; voiced.push(Math.sqrt(s / (e - i)) > 0.006); }
    const keep = voiced.map((v, i) => voiced.slice(Math.max(0, i - 3), i + 4).some(Boolean));
    const segs = []; let cur = null;
    keep.forEach((k, i) => { if (k) { if (!cur) segs.push(cur = { a: i * fr, b: (i + 1) * fr }); else cur.b = (i + 1) * fr; } else cur = null; });
    const gap = Math.round(rate * 0.4);
    const total = segs.reduce((n, sg) => n + Math.min(sg.b, pcm.length) - sg.a + gap, 0);
    if (!total) return null;
    const out = new Int16Array(total), map = [];
    let o = 0;
    for (const sg of segs) {
      const b = Math.min(sg.b, pcm.length);
      map.push({ out: o / rate, src: sg.a / rate });
      for (let i = sg.a; i < b; i++) out[o++] = Math.max(-1, Math.min(1, pcm[i])) * 32767;
      o += gap;
    }
    const h = new DataView(new ArrayBuffer(44)), w = (p, str) => [...str].forEach((c, i) => h.setUint8(p + i, c.charCodeAt(0)));
    w(0, 'RIFF'); h.setUint32(4, 36 + out.byteLength, true); w(8, 'WAVE'); w(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
    h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, out.byteLength, true);
    const toSrc = t => { let m = map[0]; for (const x of map) { if (x.out <= t) m = x; else break; } return m.src + Math.max(0, t - m.out); };
    return { wav: new Blob([h.buffer, out.buffer], { type: 'audio/wav' }), toSrc };
  }
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  const names = () => (TT.notes?.campaignNotes?.() || []).filter(n => /NPCs|Locations|Factions/.test(n.cat)).map(n => n.title).slice(0, 120);
  let txBusy = false;
  // Transcribe one 5-minute piece of one speaker. Your own lines come from voice listening when it heard all of it.
  async function transcribeOne(s, c, quiet) {
    if (c.dm && TT.voice?.linesBetween) {
      const vl = TT.voice.linesBetween(s.started + c.t0, s.started + c.t0 + (c.dur || 0));
      if (vl) { c.lines = vl.map(l => ({ t: Math.max(c.t0, l.t - s.started), text: l.text })); c.fromVoice = true; await saveSession(s); return true; }
    }
    const speakers = [...new Set(s.tracks.filter(t => VOICE(t.kind)).map(t => t.name))];
    const blob = (await DB.chunks('tx-' + c.id))[0]?.blob;
    const w = blob && await toWav16k(blob);
    if (!w) { c.lines = []; await saveSession(s); return true; }
    const prompt = `This is one person, "${c.speaker}", speaking at a tabletop role-playing game session (Dungeons & Dragons). Other voices may be faintly audible: ignore them. Transcribe only ${c.speaker}'s speech, word for word, in the language spoken.
Return a JSON array of utterances: [{"t": seconds from the start of this clip, "text": "..."}]. Keep each utterance to a sentence or two. If nothing is said, return [].
Names that may come up: ${[...speakers, ...names()].join(', ') || 'none'}.`;
    let text = null;
    for (let attempt = 0; attempt < 4 && text == null; attempt++) {
      try {
        text = await TT.ai.generate({ contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: await b64(w.wav) } }, { text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } });
      } catch (e) {
        if ((e.status === 429 || e.status >= 500) && attempt < 3) { if (!quiet) { s._txStatus = 'Gemini is busy, waiting a moment…'; renderList(); } await sleep(20000 * (attempt + 1)); }
        else throw e;
      }
    }
    let arr = []; try { arr = JSON.parse(text || '[]'); } catch { arr = []; }
    c.lines = (Array.isArray(arr) ? arr : []).filter(u => u && typeof u.text === 'string' && u.text.trim()).map(u => ({ t: Math.round(c.t0 + w.toSrc(Number(u.t) || 0) * 1000), text: u.text.trim().slice(0, 2000) }));
    await saveSession(s);
    return true;
  }
  function mergeLines(s) {
    const lines = [];
    for (const c of s.tx.chunks) for (const l of c.lines || []) lines.push({ t: l.t, speaker: c.speaker, text: l.text });
    lines.sort((a, b) => a.t - b.t);
    s.tx.lines = lines;
    return lines;
  }
  async function transcribe(s) {
    if (txBusy) { toast('Already working on a transcript.'); return; }
    if (!TT.ai?.hasKey()) { toast('Add a Gemini API key first (Notes & AI → ⚙).'); return; }
    txBusy = true; s._txStatus = 'Starting…'; renderList();
    const todo = (s.tx?.chunks || []).filter(c => !c.lines).sort((a, b) => a.t0 - b.t0);
    let done = (s.tx?.chunks || []).length - todo.length, failed = 0;
    for (const c of todo) {
      s._txStatus = `Transcribing ${done + 1} of ${s.tx.chunks.length}…`; renderList();
      try { await transcribeOne(s, c); done++; if (!c.fromVoice) await sleep(1500); }   // stay well under the free tier's rate limit
      catch (e) { failed++; s._txStatus = 'Problem: ' + e.message; renderList(); await sleep(3000); }
    }
    const lines = mergeLines(s);
    s._txStatus = failed ? `${failed} piece${failed === 1 ? '' : 's'} couldn’t be transcribed. Click again to retry them.` : '';
    await saveSession(s);
    try { await writeExtras(s); } catch {}
    txBusy = false; renderList();
    toast(lines.length ? `Transcript ready: ${lines.length} lines` : 'No speech found to transcribe.');
  }
  // While recording: transcribe each piece in the background as soon as it's saved. Voice commands go first.
  const autoQ = []; let autoBusy = false;
  function autoTx(s, c) { if (!$('#recAutoTx').checked || !TT.ai?.hasKey()) return; autoQ.push({ s, c }); runAuto(); }
  async function runAuto() {
    if (autoBusy) return;
    autoBusy = true;
    while (autoQ.length) {
      while (TT.voice?.busy?.()) await sleep(1500);
      if (txBusy) { await sleep(5000); continue; }
      const { s, c } = autoQ.shift();
      if (c.lines) continue;
      try { await transcribeOne(s, c, true); mergeLines(s); await saveSession(s); if (s.ended) { try { await writeExtras(s); } catch {} } }
      catch (e) { if (e.status === 429) { autoQ.unshift({ s, c }); await sleep(60000); } }
      renderListSoon();
      if (!c.fromVoice) await sleep(4000);
    }
    autoBusy = false;
  }
  async function showNotes(s) {
    if (!s.tx?.lines?.length) { toast('Make the transcript first.'); return; }
    if (!TT.ai?.hasKey()) { toast('Add a Gemini API key first (Notes & AI → ⚙).'); return; }
    s._nStatus = 'Writing show notes…'; renderList();
    const cutR = cuts(s);
    const inCut = t => cutR.some(r => t >= r.s && t <= r.e);
    const tr = s.tx.lines.filter(l => !inCut(l.t)).map(l => `[${hhmmss(l.t)}] ${l.speaker}: ${l.text}`).join('\n').slice(0, 900000);
    const marks = s.markers.filter(m => m.type !== 'cut').map(m => `${hhmmss(m.t)} ${m.type}: ${m.label}`).join('\n');
    const prev = (TT.notes?.campaignNotes?.() || []).filter(n => n.cat === 'Sessions').slice(-1)[0];
    const prompt = `You are helping a Dungeon Master turn a recorded D&D session into a podcast episode.
Campaign: ${TT.campaigns.current().name}. Session: ${s.name}. Speakers (the DM is "You (DM)"): ${[...new Set(s.tracks.filter(t => VOICE(t.kind)).map(t => t.name))].join(', ')}.
Names in the DM's notes (use these spellings): ${names().join(', ') || 'none'}.
${prev ? 'Notes from the previous session, for continuity:\n' + prev.body.slice(0, 6000) + '\n' : ''}
DM's markers:
${marks || '(none)'}

Transcript (out-of-character table talk is included; focus on the story):
${tr}

Return JSON with these fields:
"titles": 3 short episode title ideas,
"summary": a 2–3 paragraph summary of what happened in the story,
"recap": a "Previously on…" script of about 120–160 words the DM can read aloud at the start of the next session, in a dramatic narrator voice,
"chapters": [{"t": "hh:mm:ss", "title": "..."}] 5–12 chapters following the story (use the DM's chapter markers where they fit),
"quotes": [{"t": "hh:mm:ss", "speaker": "...", "text": "..."}] up to 8 funny or memorable lines, exactly as said,
"clips": [{"start": "hh:mm:ss", "end": "hh:mm:ss", "why": "..."}] up to 5 moments of 30–90 seconds that would make good short clips (prefer the DM's highlight markers),
"threads": up to 8 unresolved hooks, promises or questions left open,
"show_notes": short podcast show notes in Markdown (one paragraph, then the cast, then the chapters).`;
    try {
      const text = await TT.ai.generate({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.5, responseMimeType: 'application/json' } });
      const j = JSON.parse(text);
      const L = a => Array.isArray(a) ? a : [];
      const md = `# ${s.name}\n\n*Recorded ${new Date(s.started).toLocaleDateString()}*\n\n## Title ideas\n${L(j.titles).map(x => '- ' + x).join('\n')}\n\n## Summary\n${j.summary || ''}\n\n## Previously on… (read aloud next session)\n${j.recap || ''}\n\n## Chapters\n${L(j.chapters).map(c => `- ${c.t} ${c.title}`).join('\n')}\n\n## Memorable quotes\n${L(j.quotes).map(q => `- ${q.t} **${q.speaker}:** “${q.text}”`).join('\n')}\n\n## Clip ideas\n${L(j.clips).map(c => `- ${c.start}–${c.end}: ${c.why}`).join('\n')}\n\n## Loose threads\n${L(j.threads).map(x => '- ' + x).join('\n')}\n\n## Show notes\n${j.show_notes || ''}\n`;
      s.notes = { md, at: Date.now() };
      const note = await TT.notes.create({ title: 'Session: ' + s.name, cat: 'Sessions', body: md, tags: ['session', 'recap'] });
      s.notes.noteId = note.id;
      s._nStatus = '';
      await saveSession(s);
      try { await writeExtras(s); } catch {}
      toast('Show notes and recap saved to Notes → Sessions');
    } catch (e) { s._nStatus = 'Problem: ' + e.message; }
    renderList();
  }

  // ---------- rendering ----------
  function renderSources() {
    $('#recMicAdd').hidden = !!dmMic; $('#recMicDrop').hidden = !dmMic;
    $('#recTable').checked = chans.has('sfx');
  }
  function renderFolder() {
    $('#recFolderRow').hidden = !canFolder; $('#recNoFolder').hidden = canFolder;
    $('#recFolderName').textContent = folder.root ? folder.root.name : 'not set';
    $('#recFolderBtn').textContent = folder.root ? 'Change folder…' : 'Choose folder…';
    $('#recKeepRow').hidden = !folder.root;
  }
  const ORDER = { dm: 0, player: 1, sfx: 2, amb: 3, music: 4, live: 5 };
  function renderMixer() {
    const list = [...chans.values()].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.name.localeCompare(b.name));
    $('#mixer').innerHTML = list.map(ch => {
      const c = ch.check;
      const badge = ch.silentWarned ? '<span class="warn small">silent 10+ min</span>' : c ? (c.ok ? '<span class="good small" title="Mic check passed">✓ mic check passed</span>' : `<span class="warn small" title="${esc(c.verdicts.map(v => v.msg).join(' '))}">⚠ ${esc(c.summary)}</span>`) : '';
      return `<div class="strip" data-ch="${esc(ch.key)}">
      <div class="strip-top"><b>${esc(ch.name)}</b><span class="small muted">${KIND[ch.kind]}</span><span class="rec-dot" title="Recording">●</span></div>
      ${badge ? `<div>${badge}</div>` : ''}
      <div class="meter"><i></i></div>
      <div class="hstack"><button class="small" data-chmute aria-pressed="${ch.set.mute}">Mute</button><button class="small" data-chlisten aria-pressed="${ch.set.listen}" title="Hear this source on your speakers (use headphones to avoid echo)">Listen</button></div>
      <label class="row small muted">Volume <input type="range" min="0" max="2" step="0.01" value="${ch.set.vol}" data-chvol aria-label="${esc(ch.name)} volume"></label>
      <select class="small" data-chfx aria-label="${esc(ch.name)} filter" title="${esc(FX_HELP)}">${Object.entries(FX).filter(([k]) => k !== 'gate' || gateOk).map(([k, v]) => `<option value="${k}"${k === ch.set.fx ? ' selected' : ''}>${v}</option>`).join('')}</select>
    </div>`;
    }).join('') || '<div class="empty">No sources yet. Add your mic, turn on the table’s sound, or tick “Ask players to share their mics”.</div>';
    renderRec();
  }
  function renderRec() {
    const on = !!rec;
    $('#recBtn').textContent = on ? '■ Stop recording' : '● Start recording';
    $('#recBtn').classList.toggle('danger', on); $('#recBtn').classList.toggle('primary', !on);
    document.querySelectorAll('[data-mark]').forEach(b => { b.disabled = !on; });
    const openCut = on && rec.markers.some(m => m.type === 'cut' && m.end == null);
    $('#markCut').textContent = openCut ? '✂ End cut (X)' : '✂ Cut (X)';
    $('#markCut').classList.toggle('danger', openCut);
    $('#recName').disabled = on;
    $('#recBadge').hidden = !on;
    for (const id of ['#recOff', '#offTop']) {
      const b = $(id); b.hidden = !on; b.setAttribute('aria-pressed', String(off));
      b.textContent = off ? '● Back on the record' : (id === '#offTop' ? 'Off the record' : '⏸ Off the record (O)');
      b.classList.toggle('danger', off);
    }
    $('#offBanner').hidden = !off;
    document.querySelectorAll('.strip').forEach(el => el.classList.toggle('recording', on && !off && !!chans.get(el.dataset.ch)?.mr));
    $('#recInfo').textContent = on ? `${rec.tracks.length} tracks · ${rec.markers.length} marker${rec.markers.length === 1 ? '' : 's'}${rec.dir ? ' · saving to your folder' : ''}` : '';
    const recent = on ? [...rec.markers.map(m => ({ t: m.t, txt: `${TYPES[m.type].split(' ')[0]} ${m.label}${m.type === 'cut' ? (m.end == null ? ' (open)' : ' → ' + hms(m.end)) : ''}` })), ...rec.log.filter(l => l.kind === 'music').map(l => ({ t: l.t, txt: '♪ ' + l.text }))].sort((a, b) => b.t - a.t).slice(0, 6) : [];
    $('#recMarks').innerHTML = recent.map(r => `<li><span class="muted">${hms(r.t)}</span> ${esc(r.txt)}</li>`).join('');
    $('#recUndo').hidden = !on || !rec.markers.some(m => !m.auto);
    tickTime();
  }
  function tickTime() { $('#recTime').textContent = rec ? hms(Date.now() - rec.started) : '0:00'; }
  setInterval(tickTime, 500);
  let listT = null; const renderListSoon = () => { clearTimeout(listT); listT = setTimeout(renderList, 400); };
  function renderList() {
    const cid = TT.campaigns.current().id;
    const mine = sessions.filter(s => s.campaign === cid).sort((a, b) => b.started - a.started);
    const other = sessions.length - mine.length;
    const key = !!TT.ai?.hasKey();
    $('#recList').innerHTML = mine.map(s => {
      const dur = (s.ended || Date.now()) - s.started;
      const size = s.tracks.reduce((a, t) => a + t.bytes, 0);
      const txN = s.tx?.chunks?.length || 0, txDone = (s.tx?.chunks || []).filter(c => c.lines).length;
      const hasTx = !!s.tx?.lines?.length, txComplete = txN > 0 && txDone === txN && s.tx?.lines != null;
      const log = [...s.markers.map(m => ({ t: m.t, x: `${TYPES[m.type].split(' ')[0]} ${esc(m.label)}${m.type === 'cut' && m.end != null ? ' → ' + hms(m.end) : ''}` })), ...(s.offs || []).map(o => ({ t: o.s, x: '⏸ Off the record' + (o.e != null ? ' → ' + hms(o.e) : '') })), ...(s.log || []).map(l => ({ t: l.t, x: (l.kind === 'music' ? '♪ ' : 'ⓘ ') + esc(l.text) }))].sort((a, b) => a.t - b.t);
      return `<div class="rec-sess" data-sess="${esc(s.id)}">
        <div class="hstack" style="justify-content:space-between"><b>${esc(s.name)}</b><span class="small muted">${new Date(s.started).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · ${hms(dur)} · ${mb(size)}${s.ended ? '' : ' · <span class="ember">recording</span>'}${s.interrupted ? ' · interrupted' : ''}</span></div>
        ${s.dir ? `<div class="small muted">📁 ${esc((folder.root?.name || 'folder') + '/' + s.dir)}</div>` : ''}
        <ul>${s.tracks.map(t => `<li><span>${esc(t.name)}${t.offset > 1500 ? ` <span class="muted small">starts at ${hms(t.offset)}</span>` : ''}${t.kind === 'studio' && !t.done ? ` <span class="muted small">receiving ${t.total ? Math.min(99, Math.round(t.bytes / t.total * 100)) + '%' : '…'}</span>` : ''}</span><span class="muted small">${mb(t.bytes)}</span>${t.browser === false ? '<span class="muted small">in folder</span>' : `<button class="small" data-dl="${esc(t.id)}" ${!s.ended || (t.kind === 'studio' && !t.done) ? 'disabled' : ''}>Download</button>`}</li>`).join('')}</ul>
        ${log.length ? `<details class="small"><summary>${s.markers.length} marker${s.markers.length === 1 ? '' : 's'}${s.log?.some(l => l.kind === 'music') ? ` · ${s.log.filter(l => l.kind === 'music').length} music changes` : ''}</summary><p>${log.map(r => `${hms(r.t)} ${r.x}`).join('<br>')}</p></details>` : ''}
        ${s.ended ? `<div class="hstack">
          ${s.tracks.some(t => t.browser !== false) ? '<button class="small primary" data-zip>Download all (.zip)</button>' : ''}
          ${canFolder ? `<button class="small" data-tofolder>${s.dir ? 'Save to folder again' : 'Save to folder'}</button>` : ''}
          <button class="small" data-tx ${!key || (!txN && !hasTx) ? 'disabled' : ''} title="${!key ? 'Needs a Gemini API key (Notes & AI → ⚙)' : !txN ? 'No speech was recorded for a transcript' : 'Sends the speech to Google Gemini to transcribe'}">${txComplete ? 'Download transcript' : txDone ? `Finish transcript (${txDone}/${txN})` : 'Make transcript'}</button>
          <button class="small" data-notes ${!key || !hasTx ? 'disabled' : ''}>${s.notes?.noteId ? 'Open recap note' : 'Show notes & recap'}</button>
          <button class="small ghost danger" data-sdel>Delete</button></div>` : ''}
        ${s._txStatus || s._nStatus ? `<div class="small muted">${esc(s._txStatus || s._nStatus)}</div>` : ''}
      </div>`;
    }).join('') || '<div class="empty">No recordings for this campaign yet.</div>';
    $('#recOther').textContent = other ? `${other} recording${other === 1 ? '' : 's'} in other campaigns.` : '';
    storageInfo();
  }
  async function storageInfo() {
    try { const e = await navigator.storage.estimate(); $('#recStore').textContent = `Browser storage: ${mb(e.usage || 0)} used of about ${mb(e.quota || 0)} available.`; } catch {}
  }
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
  document.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', () => markFromUi(b.dataset.mark)));
  $('#recMarkLbl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); markFromUi('note'); } });
  $('#recUndo').addEventListener('click', () => {
    if (!rec) return;
    for (let i = rec.markers.length - 1; i >= 0; i--) if (!rec.markers[i].auto) { const m = rec.markers.splice(i, 1)[0]; toast('Removed ' + m.label); break; }
    saveSession(rec); renderRec();
  });
  for (const id of ['#recOff', '#offTop']) $(id).addEventListener('click', () => setOff(!off));
  document.addEventListener('keydown', e => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey || document.body.classList.contains('dlg-open')) return;
    if (document.body.dataset.tab !== 'rec' || !rec || (TT.mode?.rec?.() ?? 'podcast') !== 'podcast') return;
    const k = e.key.toLowerCase();
    const type = { m: 'note', h: 'highlight', c: 'chapter', x: 'cut' }[k];
    if (type) { e.preventDefault(); markFromUi(type); }
    else if (k === 'o') { e.preventDefault(); setOff(!off); }
  });
  $('#recMicAdd').addEventListener('click', addDmMic);
  $('#recMicDrop').addEventListener('click', removeDmMic);
  $('#recMicDev').addEventListener('focus', listMics, { once: true });
  $('#recMicDev').addEventListener('change', () => { if (dmMic) addDmMic(); });
  $('#recNs').checked = store.get('tt.rec.ns', true);
  $('#recNs').addEventListener('change', e => { store.set('tt.rec.ns', e.target.checked); if (dmMic) addDmMic(); });
  $('#recTable').addEventListener('change', e => setTable(e.target.checked));
  $('#recAsk').addEventListener('change', e => TT.dm.setRec({ ask: e.target.checked }));
  $('#recCheck').addEventListener('click', runCheck);
  $('#recFolderBtn').addEventListener('click', chooseFolder);
  $('#recKeep').checked = store.get('tt.rec.keep', true);
  $('#recAutoTx').checked = store.get('tt.rec.autotx', true);
  $('#recAutoTx').addEventListener('change', e => store.set('tt.rec.autotx', e.target.checked));
  $('#recKeep').addEventListener('change', e => store.set('tt.rec.keep', e.target.checked));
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
    else if (b.hasAttribute('data-tofolder')) saveAllToFolder(s, b);
    else if (b.hasAttribute('data-tx')) {
      const complete = s.tx?.lines != null && (s.tx.chunks || []).every(c => c.lines);
      if (complete && s.tx.lines.length) save(new Blob([transcriptText(s)], { type: 'text/plain' }), safe(s.name) + ' transcript.txt');
      else transcribe(s);
    }
    else if (b.hasAttribute('data-notes')) { if (s.notes?.noteId) TT.notes.open(s.notes.noteId); else showNotes(s); }
    else if (b.hasAttribute('data-sdel')) delSession(s);
  });
  window.addEventListener('campaignchange', renderList);
  window.addEventListener('tabchange', e => { if (e.detail === 'rec') { renderList(); if ((TT.mode?.rec?.() ?? 'podcast') === 'podcast' && store.get('tt.rec.table', true) && !chans.has('sfx') && TT.dm.engine.ctx) setTable(true); } });
  // Recap only / in person: no table tracks, and players aren't asked for their mics
  window.addEventListener('modechange', e => {
    const { rec: lvl, play } = e.detail;
    if ((lvl !== 'podcast' || play === 'inperson') && $('#recAsk').checked) { $('#recAsk').checked = false; TT.dm.setRec({ ask: false }); }
    if (lvl !== 'podcast' && chans.has('sfx') && !rec) setTable(false);
  });

  (async () => {
    $('#recAsk').checked = false;
    try {
      await DB.open();
      sessions = await DB.sessions();
      for (const s of sessions) if (!s.ended) { s.ended = s.lastAt || s.started; s.interrupted = true; saveSession(s); }
      if (canFolder) folder.root = await DB.kvGet('folder').catch(() => null) || null;
    } catch { $('#recErr').textContent = 'This browser can’t store recordings (private browsing?).'; }
    renderSources(); renderFolder(); renderMixer(); renderList();
  })();
}
