{
  const { PREFIX, esc, $, fmt, store, isLocal, Engine } = TT;
  const session = store.get('tt.dm', null);
  if (!session?.code) { location.replace('./'); throw new Error('no table'); }
  const code = session.code;
  const peerOpts = (window.TT_CONFIG && window.TT_CONFIG.peer) || {};
  const CATS = ['music', 'ambience', 'sfx'];
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const clamp = (v, d = 1) => { v = Number(v); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d; };
  const pretty = f => f.replace(/\.[a-z0-9]+$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();

  // ---------- sounds added on this device (kept in IndexedDB) ----------
  const DB = {
    db: null,
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('dm-table', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('sounds', { keyPath: 'id' });
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => rej(r.error);
      });
    },
    req(mode, fn) {
      return new Promise((res, rej) => { const q = fn(this.db.transaction('sounds', mode).objectStore('sounds')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    },
    all() { return this.req('readonly', s => s.getAll()); },
    put(v) { return this.req('readwrite', s => s.put(v)); },
    del(id) { return this.req('readwrite', s => s.delete(id)); },
  };
  const localBlobs = new Map(); // id -> Blob
  const localUrls = new Map();  // id -> object URL

  let repoLib = { music: [], ambience: [], sfx: [] }, localLib = [];
  let lib = { music: [], ambience: [], sfx: [] };
  const INDEX = new Map();
  function rebuild() {
    lib = { music: [], ambience: [], sfx: [] };
    INDEX.clear();
    for (const c of CATS) for (const it of repoLib[c] || []) { const x = { ...it, cat: c }; lib[c].push(x); INDEX.set(x.id, x); }
    for (const it of localLib) {
      const x = { id: it.id, url: it.id, cat: it.cat, name: it.name, group: 'Added on this device', local: true, size: it.size };
      lib[it.cat].push(x); INDEX.set(x.id, x);
    }
  }

  // ---------- table state (kept on this device) ----------
  const freshState = () => ({ music: null, ambience: {}, master: 1, showNames: true, banner: null });
  let state = store.get('tt.state.' + code, null) || freshState();
  if (state.live) state.live.on = false; // a live share never survives a reload
  state.rec = { ask: !!state.rec?.ask, on: false };  // neither does a recording
  // Scenes belong to a campaign. Move any older, shared scene list into the first campaign.
  const scenesKey = () => 'tt.scenes.' + TT.campaigns.current().id;
  { const legacy = store.get('tt.scenes', null); if (legacy) { const k = 'tt.scenes.' + TT.campaigns.list()[0].id; if (!store.get(k, null)) store.set(k, legacy); store.del('tt.scenes'); } }
  let scenes = store.get(scenesKey(), []);
  window.addEventListener('campaignchange', () => { scenes = store.get(scenesKey(), []); renderScenes(); cuesOff(); cues = store.get(cuesKey(), []); renderCues(); });
  let fade = store.get('tt.fade', 2), sfxVol = store.get('tt.sfxVol', 1), q = '', sq = '';
  const durations = new Map();

  const engine = new Engine(url => isLocal(url) ? (localUrls.get(url) || null) : url);
  TT.engine = engine; // handy for debugging in the console

  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2400); };
  const throttle = (fn, ms = 120) => { let last = 0, t; return (...a) => { const n = Date.now(); clearTimeout(t); if (n - last >= ms) { last = n; fn(...a); } else t = setTimeout(() => { last = Date.now(); fn(...a); }, ms); }; };

  $('#code').textContent = code;
  $('#fade').value = fade; $('#fadeLbl').textContent = fade + 's';
  $('#sfxVol').value = sfxVol;
  $('#hear').checked = store.get('tt.hear', true);
  // While recording, the table's sound keeps playing (so it's captured) even if you don't want to hear it.
  const applyHear = () => { const h = $('#hear').checked; engine.setEnabled(h || !!TT.rec?.active?.()); engine.setSpeakers(h); };
  applyHear();

  // Browsers need one click before audio can start on this page.
  const unlockOnce = () => { if (($('#hear').checked || TT.rec?.active?.()) && !engine.ready) engine.unlock(); };
  document.addEventListener('pointerdown', unlockOnce);
  document.addEventListener('keydown', unlockOnce);

  // ---------- players' connections ----------
  const conns = new Map(); // peer id -> { c, name, ready, sent:Set }
  let peer = null, hostTries = 0;

  function setStatus() {
    const online = peer && peer.open;
    $('#conn').className = 'dot' + (online ? ' on' : '');
    const all = [...conns.values()], n = all.filter(p => !p.table).length, tbl = all.some(p => p.table);
    $('#pcount').textContent = !online ? (peer && !peer.destroyed ? 'Connecting…' : 'Offline, retrying…') : n + (n === 1 ? ' player' : ' players') + (tbl ? ' · 📺 table' : '');
  }

  function startHost() {
    $('#lost').classList.add('hidden');
    const p = peer = new Peer(PREFIX + code, peerOpts);
    setStatus();
    p.on('open', () => { hostTries = 0; setStatus(); });
    p.on('connection', onConn);
    // Players' microphones (for recording) arrive as calls.
    p.on('call', call => {
      const pl = conns.get(call.peer);
      if (!pl || !call.metadata?.mic) { call.close(); return; }
      try { pl.mic?.close(); } catch {}
      pl.mic = call;
      call.answer();
      call.on('stream', st => { pl.micStream = st; renderPlayers(); hooks.emit('mic', pl, st); });
      call.on('close', () => { if (pl.mic === call) { pl.mic = null; pl.micStream = null; renderPlayers(); hooks.emit('mic', pl, null); } });
      call.on('error', () => {});
    });
    p.on('disconnected', () => { setStatus(); setTimeout(() => { if (!p.destroyed && p.disconnected) p.reconnect(); }, 1500); });
    p.on('close', setStatus);
    p.on('error', e => {
      if (e.type === 'unavailable-id') {
        // Usually a tab that just closed; the service frees the code after a few seconds.
        p.destroy();
        if (++hostTries <= 4) setTimeout(startHost, 3000);
        else $('#lost').classList.remove('hidden');
      } else if (!p.open && ['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
        p.destroy(); setStatus(); setTimeout(startHost, 4000);
      }
    });
  }

  function onConn(c) {
    c.on('open', () => {
      const pl = { c, name: String(c.metadata?.name || '').trim().slice(0, 24) || 'Adventurer', ready: false, sent: new Set(), table: !!c.metadata?.table };
      if (pl.table) pl.name = 'Table screen';
      conns.set(c.peer, pl);
      c.send({ t: 'state', state: playerView(state), fade: 1.5 });
      renderPlayers();
      hooks.emit('join', pl);
      pushLocal(pl, lib.sfx.filter(x => x.local).map(x => x.id));
      if (liveStream) callPlayer(pl);
    });
    c.on('data', d => onData(c, d));
    c.on('close', () => {
      const pl = conns.get(c.peer); if (!pl) return;
      try { pl.call?.close(); } catch {} try { pl.mic?.close(); } catch {}
      conns.delete(c.peer); renderPlayers();
      if (pl.micStream) { pl.micStream = null; hooks.emit('mic', pl, null); }
      hooks.emit('leave', pl);
    });
    c.on('error', () => {});
  }

  function onData(c, d) {
    if (!d || typeof d !== 'object') return;
    const pl = conns.get(c.peer);
    if (d.t === 'ping') c.send({ t: 'pong', t0: d.t0, s: Date.now() });
    else if (d.t === 'ready' && pl) { pl.ready = !!d.v; renderPlayers(); }
    else if (d.t === 'need' && pl) pushLocal(pl, [d.id]);
    else if (pl) hooks.emit('data:' + d.t, pl, d);
  }

  // ---------- what the other DM modules (handouts, recording) use ----------
  const hooks = {
    m: new Map(),
    on(ev, fn) { if (!this.m.has(ev)) this.m.set(ev, []); this.m.get(ev).push(fn); },
    emit(ev, ...a) { for (const fn of this.m.get(ev) || []) { try { fn(...a); } catch (e) { console.error(e); } } },
  };
  TT.dm = {
    on: (ev, fn) => hooks.on(ev, fn),
    players: () => [...conns.values()].filter(p => !p.table),
    // the shared screen in the middle of the table (in person); it gets everything sent to everyone
    table: () => [...conns.values()].find(p => p.table) || null,
    everyone: () => [...conns.values()],
    send: (pl, m) => { if (pl?.c?.open) pl.c.send(m); },
    broadcast: m => broadcast(m),
    engine,
    liveStream: () => liveStream,
    setRec: rec => { state.rec = { ...state.rec, ...rec }; emitState(0.3); applyHear(); },
    // how the table plays (modes.js): players' phones stay quiet in person unless they're the table screen
    setPlay: p => { const n = { ...(state.play || {}), ...p }; if (JSON.stringify(n) === JSON.stringify(state.play)) return; state.play = n; emitState(0.5); },
    refreshPlayers: () => renderPlayers(),
    nowPlaying: () => { const m = state.music; return m && !m.pausedAt ? (INDEX.get(m.id)?.name || '') : ''; },
    // screen effects, themes and scenes (weather panel, run sheet)
    state: () => state,
    setFx: patch => { state.fx = { ...(state.fx || {}), ...patch }; emitState(0.3); },
    setTheme: t => { state.theme = t; emitState(0.3); },
    moment: kind => { broadcast({ t: 'fx', kind, at: TT.now() }); hooks.emit('moment', kind); },
    scenes: () => scenes,
    applyScene: (name, opts = {}) => cmd({ type: 'scene.apply', name, quiet: !!opts.quiet }),
    sfxList: () => lib.sfx.map(x => ({ id: x.id, name: x.name })),
    musicList: () => lib.music.map(x => ({ id: x.id, name: x.name })),
    ambList: () => lib.ambience.map(x => ({ id: x.id, name: x.name })),
    playMusic: id => cmd({ type: 'music.play', id }),
    stopMusic: () => { cmd({ type: 'music.stop' }); TT.spotify?.stop(fade); },
    ambOn: id => { if (!state.ambience[id]) cmd({ type: 'amb.toggle', id }); },
    playSfx: (id, vol) => cmd({ type: 'sfx', id, vol }),
    banner: text => cmd({ type: 'banner', text }),
  };

  // Stream device-only sounds to a player, one file at a time.
  async function pushLocal(pl, ids) {
    for (const id of ids) {
      const it = INDEX.get(id), blob = localBlobs.get(id);
      if (!it || !blob || pl.sent.has(id) || !pl.c.open) continue;
      pl.sent.add(id);
      try { pl.c.send({ t: 'file', id, cat: it.cat, mime: blob.type, data: await blob.arrayBuffer() }); }
      catch { pl.sent.delete(id); }
    }
  }
  const pushToAll = id => { if (isLocal(id)) for (const pl of conns.values()) pushLocal(pl, [id]); };
  const broadcast = m => { for (const pl of conns.values()) if (pl.c.open) pl.c.send(m); };

  function playerView(s) {
    if (s.showNames) return s;
    const v = JSON.parse(JSON.stringify(s));
    if (v.music) v.music.name = null;
    for (const a of Object.values(v.ambience)) a.name = null;
    return v;
  }

  function emitState(f) {
    engine.apply(state, f);
    broadcast({ t: 'state', state: playerView(state), fade: f });
    store.set('tt.state.' + code, state);
    renderNow(); renderLists(); renderToggles();
    hooks.emit('state', state);
  }

  // ---------- commands ----------
  const musicFrom = (it, prev, c) => ({
    playId: uid(), id: it.id, name: it.name, url: it.url, startedAt: Date.now(), pausedAt: null,
    loop: typeof c.loop === 'boolean' ? c.loop : prev?.loop ?? true,
    vol: clamp(c.vol, prev?.vol ?? 0.8),
  });

  // What's playing, for the recording's music log.
  const musicSig = m => m ? (m.pausedAt ? '' : m.id) : '';
  function logMusic(before) {
    const after = musicSig(state.music);
    if (before === after || !TT.rec?.active?.()) return;
    const it = after && INDEX.get(after);
    TT.rec.log('music', it ? `Soundboard music: ${it.name}` : 'Soundboard music stopped');
  }
  function cmd(c) {
    const before = musicSig(state.music);
    const r = cmd0(c);
    logMusic(before);
    if (c.type === 'scene.apply' && !c.quiet && TT.rec?.active?.()) TT.rec.mark('chapter', 'Scene: ' + c.name, { auto: true });
    return r;
  }
  function cmd0(c) {
    const s = state, now = Date.now();
    let f = Number.isFinite(c.fade) ? c.fade : fade;
    switch (c.type) {
      case 'music.play': {
        const it = INDEX.get(c.id); if (!it || it.cat === 'sfx') return;
        pushToAll(it.id);
        s.music = musicFrom(it, s.music, c); break;
      }
      case 'music.pause': if (s.music && !s.music.pausedAt) s.music.pausedAt = now; break;
      case 'music.resume': if (s.music && s.music.pausedAt) { s.music.startedAt += now - s.music.pausedAt; s.music.pausedAt = null; } break;
      case 'music.restart': if (s.music) { s.music.startedAt = now; if (s.music.pausedAt) s.music.pausedAt = now; } break;
      case 'music.stop': s.music = null; break;
      case 'music.vol': if (s.music) s.music.vol = clamp(c.vol); f = 0.3; break;
      case 'music.loop': if (s.music) s.music.loop = !!c.loop; break;
      case 'amb.toggle': {
        if (s.ambience[c.id]) delete s.ambience[c.id];
        else {
          const it = INDEX.get(c.id); if (!it || it.cat === 'sfx') return;
          pushToAll(it.id);
          s.ambience[it.id] = { id: it.id, name: it.name, url: it.url, vol: clamp(c.vol, 0.6) };
        }
        break;
      }
      case 'amb.vol': if (s.ambience[c.id]) s.ambience[c.id].vol = clamp(c.vol); f = 0.3; break;
      case 'amb.stopAll': s.ambience = {}; cuesOff(); break;
      case 'all.stop': s.music = null; s.ambience = {}; cuesOff(); TT.spotify?.stop(f); break;
      case 'sfx': {
        const it = INDEX.get(c.id); if (!it) return;
        const msg = { t: 'sfx', url: it.url, name: s.showNames ? it.name : null, vol: clamp(c.vol, 1), at: now };
        engine.sfx(it.url, msg.vol);
        broadcast(msg);
        return;
      }
      case 'master': s.master = clamp(c.vol); f = 0.2; break;
      case 'live.vol': s.live = { ...(s.live || { on: false }), vol: clamp(c.vol, 0.9) }; f = 0.2; break;
      case 'spotify': s.spotify = c.spotify || null; break;
      case 'showNames': s.showNames = !!c.on; break;
      case 'banner': {
        const t = String(c.text || '').trim().slice(0, 600);
        s.banner = t ? { text: t, at: now, id: uid() } : null; break;
      }
      case 'scene.save': {
        const name = String(c.name || '').trim().slice(0, 40); if (!name) return;
        const sc = { name, music: s.music ? { id: s.music.id, vol: s.music.vol, loop: s.music.loop } : null, ambience: Object.values(s.ambience).map(a => ({ id: a.id, vol: a.vol })), cues: cues.filter(x => x.on).map(x => x.id), spotify: TT.spotify?.sceneInfo() || null, fx: s.fx && (s.fx.w !== 'none' || s.fx.dark || s.fx.tint !== 'none') ? { ...s.fx } : null };
        const i = scenes.findIndex(x => x.name === name);
        if (i >= 0) scenes[i] = sc; else scenes.push(sc);
        store.set(scenesKey(), scenes); renderScenes(); return;
      }
      case 'scene.delete': scenes = scenes.filter(x => x.name !== c.name); store.set(scenesKey(), scenes); renderScenes(); return;
      case 'scene.apply': {
        const sc = scenes.find(x => x.name === c.name); if (!sc) return;
        const it = sc.music && INDEX.get(sc.music.id);
        if (it) {
          pushToAll(it.id);
          if (s.music && s.music.id === it.id && !s.music.pausedAt) s.music.vol = clamp(sc.music.vol, s.music.vol);
          else s.music = musicFrom(it, null, { vol: sc.music.vol, loop: sc.music.loop });
        } else s.music = null;
        const amb = {};
        for (const a of sc.ambience) {
          const ai = INDEX.get(a.id); if (!ai) continue;
          pushToAll(ai.id);
          amb[ai.id] = s.ambience[ai.id] ? { ...s.ambience[ai.id], vol: clamp(a.vol) } : { id: ai.id, name: ai.name, url: ai.url, vol: clamp(a.vol, 0.6) };
        }
        s.ambience = amb;
        cues.forEach(x => { x.on = (sc.cues || []).includes(x.id); }); saveCues(); scheduleCues(); renderCues();
        if (sc.spotify) TT.spotify?.play(sc.spotify.uri, sc.spotify.ctx);
        s.fx = sc.fx ? { ...sc.fx } : { w: 'none', i: s.fx?.i ?? 0.6, dark: 0, tint: 'none', flicker: false };   // weather is part of the scene
        break;
      }
      default: return;
    }
    emitState(f);
  }

  // ---------- rendering ----------
  function renderToggles() {
    $('#showNames').checked = state.showNames;
    if (document.activeElement !== $('#master')) $('#master').value = state.master;
  }

  function renderNow() {
    const m = state.music;
    $('#nowTitle').textContent = m ? m.name : 'Nothing playing';
    $('#nowLbl').textContent = m ? (m.pausedAt ? 'Music · paused' : 'Music · playing') : 'Music';
    $('#pp').textContent = m && m.pausedAt ? '▶' : '❚❚';
    $('#pp').disabled = $('#restart').disabled = $('#stopMusic').disabled = $('#loop').disabled = !m;
    $('#loop').setAttribute('aria-pressed', String(!!(m ? m.loop : true)));
    if (m && document.activeElement !== $('#mvol')) $('#mvol').value = m.vol;
    const src = m && engine.resolve(m.url);
    if (src && !durations.has(m.url)) {
      durations.set(m.url, NaN);
      const a = new Audio(); a.preload = 'metadata'; a.src = src;
      a.onloadedmetadata = () => { durations.set(m.url, a.duration); a.removeAttribute('src'); };
    }
    tick();
  }

  function tick() {
    const m = state.music;
    if (!m) { $('#nowBar').style.width = '0%'; $('#nowTime').innerHTML = '&nbsp;'; return; }
    const d = engine.music?.playId === m.playId && isFinite(engine.music.el.duration) ? engine.music.el.duration : durations.get(m.url);
    const p = engine.pos(m, d);
    $('#nowBar').style.width = isFinite(d) && d > 0 ? (p / d * 100).toFixed(2) + '%' : '0%';
    $('#nowTime').textContent = fmt(p) + ' / ' + fmt(d) + (m.loop ? ' · looping' : '');
  }
  setInterval(tick, 500);

  const groupBy = items => { const g = new Map(); for (const it of items) { if (!g.has(it.group)) g.set(it.group, []); g.get(it.group).push(it); } return g; };
  const match = (it, term) => !term || (it.name + ' ' + it.group).toLowerCase().includes(term.toLowerCase());

  function renderLists() {
    const cur = state.music?.id;
    let h = '';
    for (const [g, items] of groupBy(lib.music.filter(it => match(it, q)))) {
      if (g) h += `<div class="group">${esc(g)}</div>`;
      h += items.map(it => `<button class="item${it.id === cur ? ' active' : ''}" data-music="${esc(it.id)}"><span class="nm">${esc(it.name)}</span>${it.id === cur ? '<span class="dot live"></span>' : ''}</button>`).join('');
    }
    $('#musicList').innerHTML = h || `<div class="empty">${lib.music.length ? 'No matches.' : 'No music yet. Add some below.'}</div>`;

    const on = state.ambience;
    h = '';
    for (const [g, items] of groupBy(lib.ambience)) {
      if (g) h += `<div class="group">${esc(g)}</div>`;
      h += items.map(it => {
        const a = on[it.id];
        return `<div class="amb${a ? ' on' : ''}"><button class="item" data-amb="${esc(it.id)}"><span class="dot${a ? ' live' : ''}"></span><span class="nm">${esc(it.name)}</span></button>${a ? `<input type="range" min="0" max="1" step="0.01" value="${a.vol}" data-ambvol="${esc(it.id)}" aria-label="${esc(it.name)} volume">` : ''}</div>`;
      }).join('');
    }
    if (document.activeElement?.dataset?.ambvol == null) $('#ambList').innerHTML = h || '<div class="empty">No ambience yet. Add loops (rain, wind, crowd…) below.</div>';

    const keys = '1234567890';
    const sItems = lib.sfx.filter(it => match(it, sq));
    $('#sfxGrid').innerHTML = sItems.map((it, i) => `<button class="sfx" data-sfx="${esc(it.id)}">${i < 10 ? `<kbd>${keys[i]}</kbd>` : ''}${esc(it.name)}</button>`).join('')
      || `<div class="empty">${lib.sfx.length ? 'No matches.' : 'No effects yet. Add short clips below.'}</div>`;

    $('#localList').innerHTML = localLib.length
      ? localLib.map(it => `<div class="scene"><span class="nm small" style="flex:1;align-self:center">${esc(it.name)} <span class="muted">· ${esc(it.cat)} · ${(it.size / 1048576).toFixed(1)} MB</span></span><button class="icon ghost" data-localdel="${esc(it.id)}" aria-label="Remove ${esc(it.name)}" title="Remove from this device">✕</button></div>`).join('')
      : '';
  }

  function renderScenes() {
    $('#scenes').innerHTML = scenes.map(s => {
      const bits = [s.music ? 'music' : null, s.ambience.length ? s.ambience.length + ' ambience' : null, s.cues?.length ? s.cues.length + ' random' : null, s.spotify ? 'Spotify' : null, s.fx && s.fx.w !== 'none' ? (TT.fx?.WEATHER[s.fx.w] || '').toLowerCase() : null, s.fx?.dark ? 'dark' : null].filter(Boolean).join(' + ') || 'silence';
      return `<div class="scene"><button data-scene="${esc(s.name)}"><b>${esc(s.name)}</b> <span class="muted small">· ${esc(bits)}</span></button><button class="icon ghost" data-scenedel="${esc(s.name)}" title="Delete scene" aria-label="Delete ${esc(s.name)}">✕</button></div>`;
    }).join('') || '<div class="empty">No scenes saved yet.</div>';
  }

  function renderPlayers() {
    setStatus();
    const ps = [...conns.values()].filter(p => !p.table), tbl = [...conns.values()].find(p => p.table);
    $('#tableScreen').innerHTML = tbl ? `<span class="dot on"></span> Table screen connected${tbl.ready ? '' : ' <span class="muted small">· tap it to turn on sound</span>'}` : '<span class="dot"></span> No table screen. On the tablet: open this site, enter the table code, and tick “This is the table screen”.';
    $('#players').innerHTML = ps.map(p => `<li><span class="dot${p.ready ? ' on' : ''}"></span>${esc(p.name)}${p.micStream ? ' <span class="muted small" title="Sharing their microphone for the recording">· 🎙 mic</span>' : ''}${p.ready ? '' : ' <span class="muted small">· sound not on yet</span>'}</li>`).join('')
      || '<li class="empty">No one has joined. Share the code or the link.</li>';
  }

  // ---------- controls ----------
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.music) cmd({ type: 'music.play', id: d.music });
    else if (d.amb) cmd({ type: 'amb.toggle', id: d.amb });
    else if (d.sfx) fireSfx(d.sfx, b);
    else if (d.scene) cmd({ type: 'scene.apply', name: d.scene });
    else if (d.scenedel) cmd({ type: 'scene.delete', name: d.scenedel });
    else if (d.localdel) removeLocal(d.localdel);
  });
  const ambVol = throttle((id, vol) => cmd({ type: 'amb.vol', id, vol }));
  document.addEventListener('input', e => { if (e.target.dataset.ambvol) ambVol(e.target.dataset.ambvol, Number(e.target.value)); });
  document.addEventListener('change', e => { if (e.target.dataset.ambvol) setTimeout(renderLists, 150); });

  function fireSfx(id, btn) {
    cmd({ type: 'sfx', id, vol: sfxVol });
    if (btn) { btn.classList.add('flash'); setTimeout(() => btn.classList.remove('flash'), 250); }
  }
  const togglePause = () => { const m = state.music; if (m) cmd({ type: m.pausedAt ? 'music.resume' : 'music.pause' }); };
  $('#pp').addEventListener('click', togglePause);
  $('#restart').addEventListener('click', () => cmd({ type: 'music.restart' }));
  $('#stopMusic').addEventListener('click', () => cmd({ type: 'music.stop' }));
  $('#loop').addEventListener('click', () => cmd({ type: 'music.loop', loop: !state.music?.loop }));
  $('#mvol').addEventListener('input', throttle(e => cmd({ type: 'music.vol', vol: Number(e.target.value) })));
  $('#master').addEventListener('input', throttle(e => cmd({ type: 'master', vol: Number(e.target.value) })));
  $('#fade').addEventListener('input', e => { fade = Number(e.target.value); $('#fadeLbl').textContent = fade + 's'; store.set('tt.fade', fade); });
  $('#sfxVol').addEventListener('input', e => { sfxVol = Number(e.target.value); store.set('tt.sfxVol', sfxVol); });
  $('#stopAll').addEventListener('click', () => cmd({ type: 'all.stop' }));
  $('#ambStop').addEventListener('click', () => cmd({ type: 'amb.stopAll' }));
  $('#showNames').addEventListener('change', e => cmd({ type: 'showNames', on: e.target.checked }));
  $('#hear').addEventListener('change', async e => {
    store.set('tt.hear', e.target.checked);
    if (e.target.checked) await engine.unlock();
    applyHear();
  });
  $('#refresh').addEventListener('click', async () => { await loadRepoLib(); toast('Library reloaded'); });
  // Music panel: switch between the sound library and Spotify in the same spot
  function musicSource(src) {
    const sp = src === 'spotify';
    $('#mbLocal').hidden = sp; $('#spPanel').hidden = !sp;
    $('#srcLocal').setAttribute('aria-pressed', String(!sp)); $('#srcSpotify').setAttribute('aria-pressed', String(sp));
    $('#refresh').hidden = sp; $('#spGear').hidden = !sp;
    store.set('tt.musicSrc', src);
  }
  $('#srcLocal').addEventListener('click', () => musicSource('local'));
  $('#srcSpotify').addEventListener('click', () => musicSource('spotify'));
  musicSource(store.get('tt.musicSrc', 'local'));
  // a dot on the Spotify switch while Spotify is playing, so you can tell from the Music side
  setInterval(() => { $('#srcSpLive').hidden = $('#spPP').getAttribute('aria-label') !== 'Pause'; }, 1500);
  $('#q').addEventListener('input', e => { q = e.target.value; renderLists(); });
  $('#sq').addEventListener('input', e => { sq = e.target.value; renderLists(); });

  $('#sceneForm').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#sceneName').value.trim(); if (!name) return;
    cmd({ type: 'scene.save', name });
    $('#sceneName').value = '';
    toast('Saved scene “' + name + '”');
  });
  $('#bannerForm').addEventListener('submit', e => { e.preventDefault(); cmd({ type: 'banner', text: $('#bannerText').value }); toast('Shown to players'); });
  $('#bannerClear').addEventListener('click', () => { cmd({ type: 'banner', text: '' }); $('#bannerText').value = ''; });

  const joinLink = () => new URL('./?code=' + code, location.href).href;
  $('#copyLink').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(joinLink()); toast('Copied: ' + joinLink()); }
    catch { window.prompt('Join link', joinLink()); }
  });

  $('#retryHost').addEventListener('click', () => { hostTries = 0; peer?.destroy(); startHost(); });
  $('#newTable').addEventListener('click', () => {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const r = crypto.getRandomValues(new Uint32Array(4));
    store.set('tt.dm', { code: [...r].map(x => A[x % A.length]).join('') });
    location.reload();
  });


  // ---------- live audio (Pocket Bard, another tab, or an audio input) ----------
  let liveStream = null, meterCtx = null, meterRaf = 0;
  function callPlayer(pl) {
    if (!liveStream || !peer || !peer.open) return;
    try { pl.call?.close(); } catch {}
    pl.call = peer.call(pl.c.peer, liveStream, { sdpTransform: TT.hifi, metadata: { live: true } });
  }
  async function startLive(kind) {
    $('#liveErr').textContent = '';
    if (!navigator.mediaDevices) { $('#liveErr').textContent = 'This browser can’t share audio. Use Chrome or Edge on a computer.'; return; }
    const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    let stream, label;
    try {
      if (kind === 'display') {
        if (!navigator.mediaDevices.getDisplayMedia) throw new Error('This browser can’t share a tab’s audio. Use Chrome or Edge on a computer.');
        const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { ...raw, suppressLocalAudioPlayback: false }, systemAudio: 'include', selfBrowserSurface: 'exclude', surfaceSwitching: 'include' });
        const a = s.getAudioTracks();
        s.getVideoTracks().forEach(t => t.stop());
        if (!a.length) throw new Error('No sound was shared. Try again and switch on “Share tab audio” (or “Share system audio”) in the picker.');
        stream = new MediaStream(a);
        label = 'Sharing: ' + (a[0].label && !/^(System Audio|Tab audio)$/i.test(a[0].label) ? a[0].label : 'tab or screen audio');
      } else {
        const id = $('#liveDev').value;
        stream = await navigator.mediaDevices.getUserMedia({ audio: { ...raw, channelCount: 2, ...(id ? { deviceId: { exact: id } } : {}) } });
        label = 'Sharing: ' + (stream.getAudioTracks()[0].label || 'audio input');
        listInputs();
      }
    } catch (e) {
      if (e.name === 'NotAllowedError') $('#liveErr').textContent = 'Sharing was cancelled or blocked.';
      else $('#liveErr').textContent = e.message || String(e);
      return;
    }
    if (liveStream) liveStream.getTracks().forEach(t => t.stop());
    liveStream = stream;
    stream.getAudioTracks().forEach(t => t.addEventListener('ended', stopLive));
    for (const pl of conns.values()) callPlayer(pl);
    state.live = { on: true, label, vol: state.live?.vol ?? 0.9 };
    emitState(0.3);
    if (TT.rec?.active?.()) TT.rec.log('music', 'Live share started (' + label.replace(/^Sharing: /, '') + ')');
    renderLive(); startMeter();
  }
  function stopLive() {
    if (liveStream) liveStream.getTracks().forEach(t => t.stop());
    if (liveStream && TT.rec?.active?.()) TT.rec.log('music', 'Live share stopped');
    liveStream = null;
    for (const pl of conns.values()) { try { pl.call?.close(); } catch {} pl.call = null; }
    if (state.live?.on) { state.live = { ...state.live, on: false }; emitState(0.3); }
    cancelAnimationFrame(meterRaf);
    renderLive();
  }
  function startMeter() {
    try {
      meterCtx = meterCtx || new (window.AudioContext || window.webkitAudioContext)();
      meterCtx.resume();
      const an = meterCtx.createAnalyser(); an.fftSize = 512;
      meterCtx.createMediaStreamSource(liveStream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const draw = () => {
        if (!liveStream) return;
        an.getFloatTimeDomainData(buf);
        let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v));
        $('#liveMeter').style.width = Math.min(100, peak * 140).toFixed(0) + '%';
        meterRaf = requestAnimationFrame(draw);
      };
      draw();
    } catch {}
  }
  function renderLive() {
    const on = !!liveStream;
    $('#liveIdle').hidden = on; $('#liveOn').hidden = !on; $('#liveBadge').hidden = !on;
    $('#liveLabel').textContent = state.live?.label || '';
    if (document.activeElement !== $('#liveVol')) $('#liveVol').value = state.live?.vol ?? 0.9;
  }
  async function listInputs() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default');
      const keep = $('#liveDev').value;
      $('#liveDev').innerHTML = '<option value="">Default audio input</option>' + devs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Input ' + (i + 1))}</option>`).join('');
      $('#liveDev').value = keep;
    } catch {}
  }
  $('#liveTab').addEventListener('click', () => startLive('display'));
  $('#liveMic').addEventListener('click', () => startLive('input'));
  $('#liveStop').addEventListener('click', stopLive);
  $('#liveDev').addEventListener('focus', listInputs, { once: true });
  $('#liveVol').addEventListener('input', throttle(e => cmd({ type: 'live.vol', vol: Number(e.target.value) })));
  renderLive();

  // ---------- Spotify for players (each plays it on their own account) ----------
  function parseSpotify(u) {
    u = String(u || '').trim();
    let m = u.match(/^spotify:(playlist|album|track|episode|show|artist):([A-Za-z0-9]+)$/);
    if (!m) m = u.match(/^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?(playlist|album|track|episode|show|artist)\/([A-Za-z0-9]+)/);
    return m ? { type: m[1], id: m[2], url: `https://open.spotify.com/${m[1]}/${m[2]}` } : null;
  }
  function renderSpot() {
    const sp = state.spotify;
    $('#spotNow').hidden = !sp;
    $('#spotLabel').textContent = sp ? `Spotify ${sp.type}` : '';
    if (sp && document.activeElement !== $('#spotUrl')) $('#spotUrl').value = sp.url;
  }
  $('#spotForm').addEventListener('submit', e => {
    e.preventDefault();
    const sp = parseSpotify($('#spotUrl').value);
    if (!sp) { toast('That doesn’t look like a Spotify link. In Spotify use Share → Copy link.'); return; }
    cmd({ type: 'spotify', spotify: sp }); renderSpot(); toast('Sent to players');
  });
  $('#spotClear').addEventListener('click', () => { cmd({ type: 'spotify', spotify: null }); $('#spotUrl').value = ''; renderSpot(); });
  renderSpot();

  // keyboard: 1-0 fire effects, space pauses, Esc stops everything
  document.addEventListener('keydown', e => {
    const tag = e.target.tagName;
    if ((tag === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((document.body.dataset.tab || 'sound') !== 'sound' || document.body.classList.contains('dlg-open')) return; // shortcuts only on the soundboard tab
    const i = '1234567890'.indexOf(e.key);
    if (i >= 0) {
      const btn = $('#sfxGrid').querySelectorAll('[data-sfx]')[i];
      if (btn) { e.preventDefault(); fireSfx(btn.dataset.sfx, btn); }
    } else if (e.key === ' ' && tag !== 'BUTTON') { e.preventDefault(); togglePause(); }
    else if (e.key === 'Escape') cmd({ type: 'all.stop' });
  });

  // ---------- random sounds: effects that play now and then (thunder, howls, creaks) ----------
  const cuesKey = () => 'tt.cues.' + TT.campaigns.current().id;
  let cues = store.get(cuesKey(), []);   // { id, sfx, min, max, vol, on }
  const cueTimers = new Map();
  const saveCues = () => store.set(cuesKey(), cues);
  function scheduleCues() {
    for (const [id, t] of cueTimers) if (!cues.some(x => x.id === id && x.on)) { clearTimeout(t); cueTimers.delete(id); }
    for (const x of cues) if (x.on && !cueTimers.has(x.id)) planCue(x, true);
  }
  function planCue(x, first) {
    const min = Math.max(3, Number(x.min) || 20), max = Math.max(min, Number(x.max) || 90);
    let wait = min + Math.random() * (max - min);
    if (first) wait *= 0.5;   // the first one comes a bit sooner
    cueTimers.set(x.id, setTimeout(() => {
      cueTimers.delete(x.id);
      const live = cues.find(y => y.id === x.id);
      if (!live?.on) return;
      // a little variation so repeats don't sound canned
      if (INDEX.get(live.sfx)) cmd({ type: 'sfx', id: live.sfx, vol: clamp((live.vol ?? 0.8) * (0.75 + Math.random() * 0.35)) });
      planCue(live, false);
      renderCues();
    }, wait * 1000));
  }
  function cuesOff() { cues.forEach(x => { x.on = false; }); saveCues(); scheduleCues(); renderCues(); }
  function renderCues() {
    const box = $('#cueList'); if (!box) return;
    const opts = sel => lib.sfx.map(it => `<option value="${esc(it.id)}"${it.id === sel ? ' selected' : ''}>${esc(it.name)}</option>`).join('');
    box.innerHTML = cues.map(x => {
      const it = INDEX.get(x.sfx);
      return `<div class="cue${x.on ? ' on' : ''}">
        <button class="item" data-cue="${esc(x.id)}" title="${x.on ? 'Stop' : 'Start'}"><span class="dot${x.on ? ' live' : ''}"></span><span class="nm">${esc(it ? it.name : 'Missing sound')}</span></button>
        <span class="cue-set small muted">Every <input type="number" min="3" max="3600" value="${x.min}" data-cuemin="${esc(x.id)}" aria-label="Shortest wait in seconds">–<input type="number" min="3" max="3600" value="${x.max}" data-cuemax="${esc(x.id)}" aria-label="Longest wait in seconds">s
        <input type="range" min="0" max="1" step="0.01" value="${x.vol ?? 0.8}" data-cuevol="${esc(x.id)}" aria-label="Volume"></span>
        <button class="icon ghost" data-cuedel="${esc(x.id)}" aria-label="Remove">✕</button></div>`;
    }).join('');
    $('#cueAddSel').innerHTML = lib.sfx.length ? opts() : '<option value="">Add sound effects first</option>';
  }
  $('#cueAdd').addEventListener('submit', e => {
    e.preventDefault();
    const sfx = $('#cueAddSel').value; if (!sfx) return;
    const x = { id: uid(), sfx, min: 20, max: 90, vol: 0.8, on: true };
    cues.push(x); saveCues(); scheduleCues(); renderCues();
  });
  $('#cueList').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.cue) { const x = cues.find(y => y.id === b.dataset.cue); if (x) { x.on = !x.on; saveCues(); scheduleCues(); renderCues(); } }
    else if (b.dataset.cuedel) { cues = cues.filter(y => y.id !== b.dataset.cuedel); saveCues(); scheduleCues(); renderCues(); }
  });
  $('#cueList').addEventListener('change', e => {
    const d = e.target.dataset, id = d.cuemin || d.cuemax || d.cuevol; if (!id) return;
    const x = cues.find(y => y.id === id); if (!x) return;
    if (d.cuemin) x.min = Math.max(3, Number(e.target.value) || 20);
    if (d.cuemax) x.max = Math.max(3, Number(e.target.value) || 90);
    if (d.cuevol) x.vol = clamp(e.target.value, 0.8);
    const swap = x.max < x.min;
    if (swap) [x.min, x.max] = [x.max, x.min];
    saveCues();
    if (swap) setTimeout(renderCues);   // not while the field is still being edited
  });

  // ---------- adding sounds from this device ----------
  const AUDIO_EXT = /\.(mp3|ogg|oga|opus|wav|m4a|aac|flac|webm)$/i;
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));
  $('#file').addEventListener('change', e => { addFiles(e.target.files); e.target.value = ''; });

  async function addFiles(fileList) {
    const cat = $('#upCat').value;
    const files = [...(fileList || [])].filter(f => AUDIO_EXT.test(f.name) || (f.type || '').startsWith('audio/'));
    if (!files.length) { $('#upMsg').textContent = 'Those don’t look like audio files.'; return; }
    if (!DB.db) { $('#upMsg').textContent = 'This browser can’t store files (private browsing?).'; return; }
    let added = 0, big = 0;
    for (const f of files) {
      if (f.size > 60 * 1048576) { big++; continue; }
      const id = 'local:' + uid();
      const blob = new Blob([await f.arrayBuffer()], { type: f.type || 'audio/mpeg' });
      const rec = { id, cat, name: pretty(f.name), size: f.size, blob, added: Date.now() };
      try { await DB.put(rec); } catch { $('#upMsg').textContent = 'Storage is full on this device.'; break; }
      localBlobs.set(id, blob); localUrls.set(id, URL.createObjectURL(blob));
      localLib.push({ id, cat, name: rec.name, size: f.size });
      added++;
    }
    rebuild(); renderLists(); renderCues();
    $('#upMsg').textContent = `Added ${added} sound${added === 1 ? '' : 's'} on this device.` + (big ? ` Skipped ${big} over 60 MB.` : '');
    for (const pl of conns.values()) pushLocal(pl, lib.sfx.filter(x => x.local).map(x => x.id));
  }

  async function removeLocal(id) {
    try { await DB.del(id); } catch {}
    localLib = localLib.filter(x => x.id !== id);
    localBlobs.delete(id);
    rebuild(); renderLists();
  }

  // "Add to the website" link when hosted on GitHub Pages
  function repoUploadLink() {
    const h = location.hostname;
    if (!h.endsWith('.github.io')) return null;
    const user = h.split('.')[0];
    const first = location.pathname.split('/')[1];
    const repo = first && !first.includes('.') ? first : h;
    return `https://github.com/${user}/${repo}/upload/main/sounds/${$('#upCat').value}`;
  }
  const updateRepoLink = () => { const l = repoUploadLink(); $('#repoLink').classList.toggle('hidden', !l); if (l) $('#repoLink').href = l; };
  $('#upCat').addEventListener('change', updateRepoLink);
  updateRepoLink();

  // ---------- start ----------
  async function loadRepoLib() {
    try { repoLib = await (await fetch('sounds/library.json', { cache: 'no-cache' })).json(); } catch { repoLib = { music: [], ambience: [], sfx: [] }; }
    rebuild(); renderLists(); renderNow(); renderCues();
  }

  (async () => {
    try {
      await DB.open();
      for (const r of await DB.all()) {
        localBlobs.set(r.id, r.blob); localUrls.set(r.id, URL.createObjectURL(r.blob));
        localLib.push({ id: r.id, cat: r.cat, name: r.name, size: r.size });
      }
    } catch {}
    await loadRepoLib();
    renderScenes(); renderPlayers(); renderToggles(); renderCues(); scheduleCues();
    engine.apply(state, 1);
    startHost();
  })();
}
