{
  const { PREFIX, setOffset, esc, $, store, isLocal, Engine } = TT;
  const code = (new URLSearchParams(location.search).get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!code) location.replace('./');
  const peerOpts = (window.TT_CONFIG && window.TT_CONFIG.peer) || {};

  // Files the DM added from their own device arrive over the connection.
  const files = new Map();
  const asked = new Set();
  const engine = new Engine(url => {
    if (!isLocal(url)) return url;
    if (files.has(url)) return files.get(url);
    need(url);
    return null;
  });
  TT.engine = engine; // handy for debugging in the console

  let peer = null, peerReady = null, conn = null, attempt = null, retryT = null;
  let joined = false, state = null, wakeLock = null, liveCall = null;
  let name = store.get('tt.name', '');
  // the table screen: a tablet in the middle of an in-person table, showing what everyone should see
  let asTable = new URLSearchParams(location.search).get('as') === 'table' || store.get('tt.asTable.' + code, false);
  let dismissedBanner = store.get('tt.banner.' + code, null);
  const pending = new Map();

  $('#codeLbl').textContent = code;
  $('#gateCode').textContent = code;
  $('#gateName').value = name;
  $('#gateTable').checked = asTable;
  const gateLook = () => { $('#gateName').hidden = $('#gateTable').checked; };
  $('#gateTable').addEventListener('change', gateLook); gateLook();
  const savedVol = store.get('tt.vol', 1);
  $('#vol').value = savedVol;
  engine.setUserVol(savedVol);

  const toast = (msg, ms = 2500) => {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.h); if (ms) toast.h = setTimeout(() => t.classList.remove('show'), ms);
  };
  const setConn = (ok, txt) => { $('#conn').className = 'dot' + (ok ? ' on' : ''); $('#connTxt').textContent = txt; };
  const send = m => { if (conn && conn.open) conn.send(m); };
  // other parts of the player page (playx.js) listen for their own messages
  const handlers = {};
  TT.play = { send, toast, on: (t, fn) => { (handlers[t] ||= []).push(fn); }, name: () => name, isTable: () => asTable };
  function need(id) { if (asked.has(id) || !conn?.open) return; asked.add(id); send({ t: 'need', id }); }

  // ---------- connection to the DM's screen ----------
  function ensurePeer() {
    if (peer && !peer.destroyed) return peerReady;
    const p = peer = new Peer(peerOpts);
    peerReady = new Promise((res, rej) => {
      p.once('open', res);
      p.once('error', e => { if (!p.open) { p.destroy(); if (peer === p) peer = null; rej(e); } });
    });
    p.on('error', e => {
      if (attempt) { attempt.reject(e); attempt = null; }
      else if (joined) scheduleRetry();
    });
    p.on('disconnected', () => { setTimeout(() => { if (!p.destroyed && p.disconnected) p.reconnect(); }, 1500); });
    // Live audio from the DM (Pocket Bard, another tab, an audio input) arrives as a call.
    p.on('call', call => {
      if (call.peer !== PREFIX + code) { call.close(); return; }
      try { liveCall?.close(); } catch {}
      liveCall = call;
      call.answer(undefined, { sdpTransform: TT.hifi });
      call.on('stream', st => { engine.setLive(st, state?.live?.vol ?? 0.9); render(); });
      call.on('close', () => { if (liveCall === call) { liveCall = null; engine.clearLive(); render(); } });
      call.on('error', () => {});
    });
    return peerReady;
  }

  function connect() {
    return new Promise((resolve, reject) => {
      const c = peer.connect(PREFIX + code, { reliable: true, metadata: { name, table: asTable } });
      const timer = setTimeout(() => { if (attempt) { attempt = null; try { c.close(); } catch {} reject(new Error('timeout')); } }, 15000);
      attempt = { reject: e => { clearTimeout(timer); reject(e); } };
      c.on('open', () => { clearTimeout(timer); attempt = null; attach(c); resolve(c); });
    });
  }

  function attach(c) {
    conn = c;
    asked.clear();
    c.on('data', onData);
    c.on('close', () => {
      if (conn !== c) return;
      conn = null;
      setConn(false, "Lost the DM's screen, reconnecting…");
      scheduleRetry();
    });
    c.on('error', () => {});
    setConn(true, 'Connected');
    syncClock();
    send({ t: 'ready', v: engine.ready });
    if (micStream) callMic();   // re-share the mic after a reconnect
  }

  function scheduleRetry() {
    if (retryT || !joined) return;
    retryT = setTimeout(async () => {
      retryT = null;
      if (conn?.open) return;
      try { await ensurePeer(); await connect(); toast('Back at the table'); }
      catch { setConn(false, "Waiting for the DM's screen…"); scheduleRetry(); }
    }, 3000);
  }

  async function syncClock() {
    let best = null;
    for (let i = 0; i < 5 && conn?.open; i++) {
      const t0 = Date.now() + i / 1000;
      const s = await new Promise(res => {
        pending.set(t0, res);
        send({ t: 'ping', t0 });
        setTimeout(() => { if (pending.delete(t0)) res(null); }, 2500);
      });
      const t1 = Date.now();
      if (s == null) continue;
      if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, off: s - (t0 + t1) / 2 };
    }
    if (best) { setOffset(best.off); if (state) engine.apply(state, 0.5); }
  }
  setInterval(() => { if (conn?.open) syncClock(); }, 60000);

  function onData(d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'pong') { const r = pending.get(d.t0); if (r) { pending.delete(d.t0); r(d.s); } }
    else if (d.t === 'state') onState(d.state, d.fade);
    else if (d.t === 'sfx') {
      if (TT.now() - d.at > 4000) return;
      engine.sfx(d.url, d.vol);
      const o = $('#orb'); o.classList.remove('hit'); void o.offsetWidth; o.classList.add('hit');
    } else if (d.t === 'ho.img' && typeof d.id === 'string' && d.data) {
      if (!hoImgs.has(d.id)) hoImgs.set(d.id, URL.createObjectURL(new Blob([d.data], { type: /^image\/[\w.+-]+$/.test(d.mime) ? d.mime : 'image/jpeg' })));
    } else if (d.t === 'ho.show') showHandout(d);
    else if (d.t === 'ho.hide') hideHandout();
    else if (d.t === 'msg') showMsg(d);
    else if (d.t === 'up.ok') upDone(d.tid);
    else if (d.t === 'check' && typeof d.id === 'string') micCheckReply(d.id);
    else if (d.t === 'fx' && TT.now() - (d.at || 0) < 4000) fx.moment(String(d.kind), document.querySelector('.player'));
    else if (handlers[d.t]) handlers[d.t].forEach(fn => { try { fn(d); } catch (e) { console.warn(e); } });
    else if (d.t === 'file' && isLocal(d.id) && d.data) {
      if (!files.has(d.id)) files.set(d.id, URL.createObjectURL(new Blob([d.data], { type: d.mime || 'audio/mpeg' })));
      if (d.cat === 'sfx') engine.preload([d.id]);
      else if (state) engine.apply(state, 1);
    }
  }

  // ---------- join ----------
  $('#gateForm').addEventListener('submit', async e => {
    e.preventDefault();
    asTable = $('#gateTable').checked;
    store.set('tt.asTable.' + code, asTable);
    document.body.classList.toggle('table-screen', asTable);
    if (asTable) name = 'Table screen';
    else { name = $('#gateName').value.trim() || 'Adventurer'; store.set('tt.name', name); }
    $('#gateErr').textContent = '';
    $('#gateBtn').disabled = true; $('#gateBtn').textContent = 'Finding your table…';
    const unlocking = engine.unlock(); // start inside the tap
    try {
      await ensurePeer();
      await connect();
      await unlocking;
      joined = true;
      $('#gate').classList.add('hidden');
      send({ t: 'ready', v: engine.ready });
      preloadSfx();
      keepAwake();
    } catch (err) {
      const t = err?.type || err?.message;
      $('#gateErr').textContent = t === 'peer-unavailable' || t === 'timeout'
        ? `No table ${code} is open right now. Check the code, and make sure your DM's screen is open.`
        : "Couldn't reach the connection service. Check your internet and try again.";
    } finally {
      $('#gateBtn').disabled = false; $('#gateBtn').textContent = 'Turn on sound and join';
    }
  });

  // Weather and other screen effects from the DM, and the campaign's look.
  const fx = new TT.fx.FX(document.body);
  fx.setEnabled(store.get('tt.fxOn', true));
  $('#fxOn').checked = fx.enabled;
  $('#fxOn').addEventListener('change', e => { store.set('tt.fxOn', e.target.checked); fx.setEnabled(e.target.checked); });

  // In person the music plays from the DM's speaker (or the table screen), so phones stay quiet unless the player wants it.
  const inPerson = () => state?.play?.mode === 'inperson';
  const soundHere = () => !inPerson() || (TT.play.isTable?.() ? state.play.sound === 'table' : $('#phoneSound').checked);
  $('#phoneSound').checked = store.get('tt.phoneSound', false);
  $('#phoneSound').addEventListener('change', async e => { store.set('tt.phoneSound', e.target.checked); if (e.target.checked) await engine.unlock(); engine.setEnabled(soundHere()); });
  function onState(s, fade = 2) {
    state = s;
    document.body.classList.toggle('mode-inperson', inPerson());
    if (engine.enabled !== soundHere()) engine.setEnabled(soundHere());
    TT.fx.applyTheme(s.theme);
    fx.set(s.fx || { w: 'none', dark: 0, tint: 'none', flicker: false });
    engine.apply(s, fade);
    if (s.live?.on) engine.setLiveVol(s.live.vol ?? 0.9); else engine.clearLive();
    render();
  }

  function render() {
    const s = state;
    if (!s) return;
    const m = s.music;
    const amb = Object.values(s.ambience || {});
    const live = !!(s.live?.on && engine.live);
    $('#orb').classList.toggle('playing', !!((m && !m.pausedAt) || amb.length || live));
    if (!m && live) {
      $('#nowTitle').textContent = 'Live from the DM';
      $('#nowSub').textContent = 'The DM is streaming sound to the table';
    } else if (m) {
      $('#nowTitle').textContent = m.name || 'Music is playing';
      $('#nowSub').textContent = m.pausedAt ? 'Paused by the DM' : (m.name ? 'Now playing' : 'The DM is keeping the track a secret');
    } else if (amb.length) {
      $('#nowTitle').textContent = 'Listen closely…';
      $('#nowSub').textContent = 'Ambience only';
    } else {
      $('#nowTitle').textContent = 'Silence, for now';
      $('#nowSub').textContent = "The DM hasn't started any music.";
    }
    $('#chips').innerHTML = (live && m ? '<span class="chip">Live audio from the DM</span>' : '') + amb.filter(a => a.name).map(a => `<span class="chip">${esc(a.name)}</span>`).join('');

    // Spotify: each player listens on their own account.
    const sp = s.spotify;
    const ok = sp && /^(playlist|album|track|episode|show|artist)$/.test(sp.type) && /^[A-Za-z0-9]+$/.test(sp.id);
    const src = ok ? `https://open.spotify.com/embed/${sp.type}/${sp.id}?theme=0` : '';
    const box = $('#spot');
    box.hidden = !ok || inPerson();
    if (ok && box.dataset.src !== src) {
      box.dataset.src = src;
      box.innerHTML = `<iframe title="Spotify" src="${src}" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe><p>The DM picked this on Spotify. Press play to hear it on your own account (log in to Spotify in this browser for full tracks). Lower the volume here if it clashes.</p>`;
    } else if (!ok) { box.dataset.src = ''; box.innerHTML = ''; }

    renderRec();
    const b = s.banner;
    if (b && b.id !== dismissedBanner) { $('#bannerText').textContent = b.text; $('#banner').classList.remove('hidden'); }
    else $('#banner').classList.add('hidden');
  }

  $('#bannerClose').addEventListener('click', () => {
    dismissedBanner = state?.banner?.id || null;
    store.set('tt.banner.' + code, dismissedBanner);
    $('#banner').classList.add('hidden');
  });

  $('#vol').addEventListener('input', e => { const v = Number(e.target.value); engine.setUserVol(v); store.set('tt.vol', v); });

  async function preloadSfx() {
    try {
      const lib = await (await fetch('sounds/library.json', { cache: 'no-cache' })).json();
      engine.preload((lib.sfx || []).slice(0, 60).map(x => x.url));
    } catch {}
  }

  async function keepAwake() {
    if (!$('#wake').checked || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try { wakeLock = await navigator.wakeLock.request('screen'); } catch {}
  }
  $('#wake').addEventListener('change', e => { if (e.target.checked) keepAwake(); else { wakeLock?.release().catch(() => {}); wakeLock = null; } });

  // Phones suspend audio in the background; any tap brings it back.
  const resume = async () => {
    if (!joined || !engine.ctx || engine.ready) return;
    await engine.unlock();
    send({ t: 'ready', v: engine.ready });
    if (engine.ready) toast('Sound is back on');
  };
  document.addEventListener('pointerdown', resume);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); resume(); } });
  setInterval(() => {
    if (joined && engine.ctx && !engine.ready) { toast('Tap anywhere to turn sound back on', 0); send({ t: 'ready', v: false }); }
  }, 3000);

  // ---------- handouts the DM shows ----------
  const hoImgs = new Map();   // id -> object URL
  const seen = [];            // handouts shown this session: { id, name, desc }
  let hoCur = null;
  function showHandout(d) {
    const src = hoImgs.get(d.id); if (!src) return;
    const h = { id: d.id, name: String(d.name || ''), desc: String(d.desc || '') };
    const i = seen.findIndex(x => x.id === h.id); if (i >= 0) seen.splice(i, 1);
    seen.unshift(h);
    openHandout(h);
    navigator.vibrate?.(60);
  }
  function openHandout(h) {
    hoCur = h;
    $('#hoImg').src = hoImgs.get(h.id); $('#hoImg').alt = h.name || 'Handout';
    $('#hoImgWrap').classList.remove('zoom');
    $('#hoCap').textContent = h.name; $('#hoCap').hidden = !h.name;
    $('#hoText').textContent = h.desc; $('#hoText').hidden = !h.desc;
    $('#ho').classList.remove('hidden');
    renderTray();
  }
  function hideHandout() {
    if (hoCur) { const i = seen.findIndex(x => x.id === hoCur.id); if (i >= 0) seen.splice(i, 1); }
    hoCur = null; $('#ho').classList.add('hidden'); renderTray();
  }
  function renderTray() {
    const open = !$('#ho').classList.contains('hidden');
    $('#hoTray').hidden = !seen.length;
    $('#hoTray').innerHTML = seen.length ? '<span class="muted small">Handouts</span>' + seen.map(h => `<button class="ho-thumb${open && hoCur?.id === h.id ? ' active' : ''}" data-hoopen="${esc(h.id)}" title="${esc(h.name || 'Handout')}"><img src="${esc(hoImgs.get(h.id))}" alt="${esc(h.name || 'Handout')}"></button>`).join('') : '';
  }
  $('#hoClose').addEventListener('click', () => { $('#ho').classList.add('hidden'); renderTray(); });
  $('#hoImgWrap').addEventListener('click', () => $('#hoImgWrap').classList.toggle('zoom'));
  $('#hoTray').addEventListener('click', e => { const b = e.target.closest('[data-hoopen]'); const h = b && seen.find(x => x.id === b.dataset.hoopen); if (h) openHandout(h); });

  // ---------- messages and whispers ----------
  function showMsg(d) {
    $('#msgFrom').textContent = d.whisper ? 'The DM whispers to you' : 'Message from the DM';
    $('#msgBody').textContent = String(d.text || '').slice(0, 1000);
    $('#msgCard').classList.toggle('whisper', !!d.whisper);
    $('#msg').classList.remove('hidden');
    navigator.vibrate?.(d.whisper ? [40, 60, 40] : 60);
  }
  $('#msgOk').addEventListener('click', () => $('#msg').classList.add('hidden'));

  // ---------- recording: notice, sharing your mic, and a studio-quality copy ----------
  let micStream = null, micCall = null, micMeter = 0;
  let studio = null;          // { mr, chunks, sid, tid, startedAt, mime }
  const pendingUploads = new Map();   // tid -> { blob, name }
  function renderRec() {
    const r = state?.rec || {};
    $('#recNote').hidden = !r.on;
    $('#recNote').classList.toggle('off', !!(r.on && r.off));
    $('#recNoteTxt').textContent = r.on && r.off ? 'Off the record' : 'Recording';
    $('#recNote').title = r.on && r.off ? 'The DM paused the recording. Nothing is being recorded right now.' : 'The DM is recording this session';
    if (studio) studio.g.gain.setTargetAtTime(r.off ? 0 : 1, studio.ac.currentTime, 0.02);
    const app = appRec();
    const showCard = !!(r.ask || r.on || micStream || app);
    $('#micCard').hidden = !showCard;
    $('#micAsk').hidden = !!micStream || !!app; $('#micOn').hidden = !micStream;
    renderAppRec();
    $('#micIntro').textContent = r.on ? 'The DM is recording this session (for example, for a podcast). Share your microphone so your voice is recorded clearly, or leave it off.' : 'The DM would like to record this session (for example, for a podcast). Share your microphone so your voice is recorded clearly, or leave it off.';
    $('#micState').textContent = !micStream ? '' : r.on && r.off ? '⏸ Off the record' : r.on ? '● Recording your mic' : 'Mic shared. Not recording right now.';
    $('#micState').classList.toggle('ember', !!(micStream && r.on && !r.off));
    // start or stop the local studio copy
    if (micStream && r.on && r.sid && studio?.sid !== r.sid) startStudio(r.sid);
    else if (studio && (!r.on || r.sid !== studio.sid || !micStream)) stopStudio();
  }
  async function shareMic() {
    $('#micErr').textContent = '';
    try {
      const phones = $('#micPhones').checked;
      store.set('tt.phones', phones);
      // With headphones, ask for the plain mic: on Android any voice processing switches the device into
      // "phone call" audio, which makes the music and effects sound flat and quiet.
      const audio = phones ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
                           : { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
      micStream = await navigator.mediaDevices.getUserMedia({ audio });
      micStream.getAudioTracks()[0].addEventListener('ended', unshareMic);
      callMic(); startMicMeter();
    } catch (e) { $('#micErr').textContent = e.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in your browser’s address bar and try again.' : 'Couldn’t open your microphone: ' + (e.message || e.name); micStream = null; }
    renderRec();
  }
  function callMic() {
    if (!micStream || !peer || peer.destroyed) return;
    try { micCall?.close(); } catch {}
    micCall = peer.call(PREFIX + code, micStream, { metadata: { mic: true } });
    micCall.on('error', () => {});
  }
  function unshareMic() {
    if (studio) stopStudio();
    try { micCall?.close(); } catch {}
    micCall = null;
    micStream?.getTracks().forEach(t => t.stop()); micStream = null;
    cancelAnimationFrame(micMeter);
    renderRec();
  }
  function setMute(m) {
    micStream?.getAudioTracks().forEach(t => { t.enabled = !m; });
    $('#micMute').setAttribute('aria-pressed', String(m)); $('#micMute').textContent = m ? 'Unmute' : 'Mute';
  }
  function startMicMeter() {
    try {
      const c = new (window.AudioContext || window.webkitAudioContext)();
      const an = c.createAnalyser(); an.fftSize = 512;
      c.createMediaStreamSource(micStream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const draw = () => {
        if (!micStream) { c.close(); return; }
        an.getFloatTimeDomainData(buf); let pk = 0; for (const v of buf) pk = Math.max(pk, Math.abs(v));
        $('#micLvl').style.width = Math.min(100, pk * 140).toFixed(0) + '%';
        micMeter = requestAnimationFrame(draw);
      };
      draw();
    } catch {}
  }
  function startStudio(sid) {
    if (studio) stopStudio();
    const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
    // record through a gain node so "off the record" silences this copy too
    let mr, ac, g;
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
      g = ac.createGain(); g.gain.value = state?.rec?.off ? 0 : 1;
      const dest = ac.createMediaStreamDestination(); dest.channelCount = 1;
      ac.createMediaStreamSource(micStream).connect(g); g.connect(dest);
      ac.resume().catch(() => {});
      mr = new MediaRecorder(dest.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 128000 });
    } catch { try { ac?.close(); } catch {} return; }
    const tid = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^\w-]/g, '');
    studio = { mr, ac, g, chunks: [], sid, tid, startedAt: TT.now(), mime: mr.mimeType || mime || 'audio/webm' };
    const me = studio;
    mr.ondataavailable = e => { if (e.data?.size) me.chunks.push(e.data); };
    mr.onstop = () => { try { me.ac.close(); } catch {} upload(me); };
    mr.start(5000);
  }
  // The DM's mic check: say a sentence, stay quiet, then a short tone checks whether speakers leak into the mic.
  let checkingMic = false;
  async function micCheckReply(id) {
    if (!micStream) { send({ t: 'check.res', id, noMic: true }); toast('The DM ran a mic check. Share your mic to take part.'); return; }
    if (checkingMic) return;
    checkingMic = true;
    $('#micCard').hidden = false;
    const box = $('#micCheckMsg'); box.hidden = false;
    const say = { speak: 'Mic check: say a sentence now, like “Testing, one two three”…', quiet: 'Mic check: now stay quiet for a moment…', tone: 'Mic check: playing a short test tone…' };
    try {
      const r = await TT.micCheck(micStream, { onPhase: ph => { box.textContent = say[ph] || ''; } });
      send({ t: 'check.res', id, r: { ok: r.ok, verdicts: r.verdicts, summary: r.summary, speechDb: r.speechDb, noiseDb: r.noiseDb } });
      box.innerHTML = r.ok ? '<span class="good">✓ Your mic sounds good.</span>' : r.verdicts.map(v => `<span class="warn">${esc(v.msg)}</span>`).join('<br>');
    } catch (e) { send({ t: 'check.res', id, r: { ok: false, verdicts: [{ k: 'err', msg: 'The check didn’t work: ' + e.message }], summary: 'check failed' } }); box.textContent = ''; box.hidden = true; }
    checkingMic = false;
  }
  function stopStudio() { const s = studio; studio = null; if (s && s.mr.state !== 'inactive') s.mr.stop(); }
  async function upload(s) {
    const blob = new Blob(s.chunks, { type: s.mime.split(';')[0] });
    if (!blob.size) return;
    const fname = `${name || 'me'} - table recording.${/ogg/.test(s.mime) ? 'ogg' : /mp4/.test(s.mime) ? 'm4a' : 'webm'}`;
    await sendUp(blob, fname, { sid: s.sid, tid: s.tid, mime: s.mime, startedAt: s.startedAt, length: TT.now() - s.startedAt });
  }
  async function sendUp(blob, fname, meta) {
    pendingUploads.set(meta.tid, { blob, name: fname });
    renderUploads();
    const CH = 256 * 1024, total = blob.size;
    try {
      for (let off = 0, seq = 0; off < total; off += CH, seq++) {
        if (!conn?.open) throw new Error('offline');
        const dc = conn.dataChannel;
        while (dc && dc.bufferedAmount > 4 * 1048576) await new Promise(r => setTimeout(r, 100));
        const data = await blob.slice(off, off + CH).arrayBuffer();
        send({ t: 'up', ...meta, seq, total, data, done: off + CH >= total });
        $('#upProg').textContent = `Sending your recording to the DM… ${Math.round(Math.min(1, (off + CH) / total) * 100)}%`;
      }
      return true;
    } catch { $('#upProg').textContent = 'Couldn’t send your recording to the DM. Save it below and send it another way, or try again when you’re connected.'; return false; }
  }
  function upDone(tid) {
    pendingUploads.delete(tid); $('#upProg').textContent = 'Your recording reached the DM ✓'; renderUploads();
    const a = appRec(); if (a && a.tid === tid) { store.set(APPKEY, null); renderRec(); }
  }

  // ---------- recording with the device's own recorder app ----------
  // On phones and tablets, a web page using the mic puts the whole device into call audio. A recorder app doesn't,
  // so the player records there and sends the file afterwards. A beep when they tap "I started recording" lines it up.
  const APPKEY = 'tt.apprec';
  const appRec = () => { const a = store.get(APPKEY, null); return a && a.code === code ? a : null; };
  const setApp = a => { store.set(APPKEY, a ? { ...a, code } : null); renderRec(); };
  function beep() {
    try {
      const c = new (window.AudioContext || window.webkitAudioContext)();
      const t0 = c.currentTime + 0.05;
      [880, 1320, 1760].forEach((f, i) => {
        const o = c.createOscillator(), g = c.createGain();
        o.frequency.value = f; g.gain.setValueAtTime(0, t0 + i * 0.16); g.gain.linearRampToValueAtTime(0.6, t0 + i * 0.16 + 0.01); g.gain.setValueAtTime(0.6, t0 + i * 0.16 + 0.11); g.gain.linearRampToValueAtTime(0, t0 + i * 0.16 + 0.13);
        o.connect(g); g.connect(c.destination); o.start(t0 + i * 0.16); o.stop(t0 + i * 0.16 + 0.15);
      });
      setTimeout(() => c.close(), 1200);
      return 50;
    } catch { return 0; }
  }
  function renderAppRec() {
    const a = appRec(), r = state?.rec || {};
    $('#appRec').hidden = !a;
    if (!a) return;
    const live = r.on && (!a.sid || r.sid === a.sid);
    if (a.stage === 'running' && !(r.on && r.sid === a.sid)) { a.stage = 'upload'; store.set(APPKEY, a); }
    $('#appRecGo').hidden = a.stage !== 'setup';
    $('#appRecGo').disabled = !live;
    $('#appRecPick').hidden = a.stage !== 'upload';
    $('#appRecCancel').hidden = a.stage === 'upload' && pendingUploads.has(a.tid);
    $('#appRecMsg').innerHTML = a.stage === 'setup'
      ? (live ? '1. Open your recorder app (like Samsung Voice Recorder or Voice Memos) and start recording.<br>2. Come back here and tap <b>I started recording</b>. You’ll hear a short beep: let your recorder hear it, it lines your file up with the DM’s.'
              : 'Waiting for the DM to start recording. When they do, start your recorder app and tap <b>I started recording</b>.')
      : a.stage === 'running'
      ? '<span class="ember">●</span> Your recorder app is recording. Keep it running until the DM stops, even when off the record, and don’t pause it (that would throw the timing off).'
      : 'The DM stopped recording. Stop your recorder app, then send the file to the DM.';
  }
  $('#appRecBtn').addEventListener('click', () => setApp({ stage: 'setup', tid: (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^\w-]/g, '') }));
  $('#appRecCancel').addEventListener('click', () => { if (appRec()?.stage === 'running' && !confirm('Stop using your recorder app for this recording?')) return; setApp(null); });
  $('#appRecGo').addEventListener('click', () => {
    const r = state?.rec || {}; if (!r.on) return;
    const at = TT.now() + beep();
    setApp({ ...appRec(), stage: 'running', sid: r.sid, beepAt: at });
    send({ t: 'apprec', sid: r.sid, beepAt: at });
  });
  $('#appRecPick').addEventListener('click', () => $('#appRecFile').click());
  const EXT_MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm', '3gp': 'audio/3gpp', amr: 'audio/amr', flac: 'audio/flac' };
  $('#appRecFile').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; const a = appRec(); if (!f || !a) return;
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    const mime = f.type || EXT_MIME[ext] || 'audio/mp4';
    $('#appRecPick').hidden = true;
    const ok = await sendUp(f, f.name, { sid: a.sid, tid: a.tid, mime, ext, src: 'app', beepAt: a.beepAt, startedAt: a.beepAt, length: 0 });
    if (!ok) renderAppRec();
  });
  function renderUploads() {
    $('#upBox').hidden = !pendingUploads.size && !$('#upProg').textContent;
    $('#upList').innerHTML = [...pendingUploads].map(([tid, u]) => `<button class="small" data-save="${esc(tid)}">Save a copy (${(u.blob.size / 1048576).toFixed(1)} MB)</button>`).join('');
  }
  $('#upList').addEventListener('click', e => {
    const b = e.target.closest('[data-save]'); const u = b && pendingUploads.get(b.dataset.save); if (!u) return;
    const a = document.createElement('a'); a.href = URL.createObjectURL(u.blob); a.download = u.name; document.body.appendChild(a); a.click(); a.remove();
  });
  $('#micShare').addEventListener('click', shareMic);
  $('#micStop').addEventListener('click', unshareMic);
  $('#micMute').addEventListener('click', () => setMute($('#micMute').getAttribute('aria-pressed') !== 'true'));
  $('#micPhones').checked = store.get('tt.phones', false);
  $('#micTouchNote').hidden = !matchMedia('(pointer: coarse)').matches;
  window.addEventListener('beforeunload', e => { if (studio || pendingUploads.size) { e.preventDefault(); e.returnValue = ''; } });
}
