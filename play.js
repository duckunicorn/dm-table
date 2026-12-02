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
  let dismissedBanner = store.get('tt.banner.' + code, null);
  const pending = new Map();

  $('#codeLbl').textContent = code;
  $('#gateCode').textContent = code;
  $('#gateName').value = name;
  const savedVol = store.get('tt.vol', 1);
  $('#vol').value = savedVol;
  engine.setUserVol(savedVol);

  const toast = (msg, ms = 2500) => {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.h); if (ms) toast.h = setTimeout(() => t.classList.remove('show'), ms);
  };
  const setConn = (ok, txt) => { $('#conn').className = 'dot' + (ok ? ' on' : ''); $('#connTxt').textContent = txt; };
  const send = m => { if (conn && conn.open) conn.send(m); };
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
      const c = peer.connect(PREFIX + code, { reliable: true, metadata: { name } });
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
    } else if (d.t === 'file' && isLocal(d.id) && d.data) {
      if (!files.has(d.id)) files.set(d.id, URL.createObjectURL(new Blob([d.data], { type: d.mime || 'audio/mpeg' })));
      if (d.cat === 'sfx') engine.preload([d.id]);
      else if (state) engine.apply(state, 1);
    }
  }

  // ---------- join ----------
  $('#gateForm').addEventListener('submit', async e => {
    e.preventDefault();
    name = $('#gateName').value.trim() || 'Adventurer';
    store.set('tt.name', name);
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

  function onState(s, fade = 2) {
    state = s;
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
    box.hidden = !ok;
    if (ok && box.dataset.src !== src) {
      box.dataset.src = src;
      box.innerHTML = `<iframe title="Spotify" src="${src}" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe><p>The DM picked this on Spotify. Press play to hear it on your own account (log in to Spotify in this browser for full tracks). Lower the volume here if it clashes.</p>`;
    } else if (!ok) { box.dataset.src = ''; box.innerHTML = ''; }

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
}
