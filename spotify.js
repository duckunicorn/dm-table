// Spotify remote: control the DM's own Spotify (on their computer, phone or speaker) from the DM screen.
// Uses Spotify's Web API with PKCE sign-in, so no server or secret is needed. Requires Spotify Premium.
// Players don't receive this audio through DM Table: Spotify's terms don't allow rebroadcasting.
{
  const { esc, $, store } = TT;
  const SCOPES = 'user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private playlist-read-collaborative';
  const API = 'https://api.spotify.com/v1';
  const redirectUri = () => new URL('spotify-callback.html', location.href).href;
  const clientId = () => store.get('tt.sp.client', '');
  let tok = store.get('tt.sp.token', null);    // { access, refresh, expires }
  const names = store.get('tt.sp.names', {});
  let player = null, devices = [], view = store.get('tt.sp.view', 'playlists'), pollT = null, busy = false, lastPlaylists = null;

  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const err = msg => { $('#spErr').textContent = msg || ''; };
  const rand = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join(''); };
  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  // ---------- sign-in (PKCE in a popup, so the DM screen keeps hosting the table) ----------
  async function connect() {
    err('');
    if (!clientId()) { showSetup(true); return; }
    // Open the window straight away, while the click still counts, so pop-up blockers allow it.
    const w = window.open('about:blank', 'tt-spotify', 'width=480,height=760');
    const verifier = rand(64);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const state = rand(16);
    store.set('tt.sp.pkce', { verifier, state });
    const url = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
      client_id: clientId(), response_type: 'code', redirect_uri: redirectUri(),
      code_challenge_method: 'S256', code_challenge: challenge, state, scope: SCOPES,
    });
    if (w) w.location.href = url;
    else location.href = url;   // pop-up blocked: sign in in this tab, the callback page brings you back here
  }
  async function finish(res) {
    const pk = store.get('tt.sp.pkce', null);
    store.del('tt.sp.callback');
    if (!res || !pk || res.state !== pk.state) return;
    store.del('tt.sp.pkce');
    if (res.error || !res.code) { err(res.error === 'access_denied' ? 'Spotify sign-in was cancelled.' : 'Spotify sign-in failed: ' + (res.error || 'no code')); return; }
    try {
      const j = await tokenCall({ grant_type: 'authorization_code', code: res.code, redirect_uri: redirectUri(), client_id: clientId(), code_verifier: pk.verifier });
      saveTok(j);
      toast('Spotify connected');
      render(); refresh(); loadList();
    } catch (e) { err('Couldn’t finish signing in: ' + e.message + '. Check that the Redirect URI in your Spotify app matches exactly.'); }
  }
  window.addEventListener('message', e => { if (e.origin === location.origin && e.data?.type === 'tt-spotify') finish(e.data); });
  window.addEventListener('storage', e => { if (e.key === 'tt.sp.callback' && e.newValue) finish(JSON.parse(e.newValue)); });

  async function tokenCall(params) {
    const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.error || 'HTTP ' + r.status);
    return j;
  }
  function saveTok(j) {
    tok = { access: j.access_token, refresh: j.refresh_token || tok?.refresh, expires: Date.now() + (j.expires_in - 60) * 1000 };
    store.set('tt.sp.token', tok);
  }
  async function ensureTok() {
    if (!tok) throw Object.assign(new Error('Not connected'), { status: 401 });
    if (Date.now() < tok.expires) return;
    try { saveTok(await tokenCall({ grant_type: 'refresh_token', refresh_token: tok.refresh, client_id: clientId() })); }
    catch { disconnect(true); throw Object.assign(new Error('Spotify sign-in expired. Connect again.'), { status: 401 }); }
  }
  function disconnect(quiet) {
    tok = null; player = null; store.del('tt.sp.token');
    clearInterval(pollT); pollT = null;
    render();
    if (!quiet) toast('Spotify disconnected');
  }

  async function api(path, { method = 'GET', body } = {}, retry = true) {
    await ensureTok();
    const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + tok.access, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && retry) { tok.expires = 0; return api(path, { method, body }, false); }
    if (r.status === 429 && retry) { const s = Math.min(10, +(r.headers.get('Retry-After') || 2)); await new Promise(res => setTimeout(res, s * 1000)); return api(path, { method, body }, false); }
    if (r.status === 204 || r.status === 202) return null;
    const t = await r.text();
    let j = null; try { j = t ? JSON.parse(t) : null; } catch {}
    if (!r.ok) throw Object.assign(new Error(j?.error?.message || 'Spotify error ' + r.status), { status: r.status, reason: j?.error?.reason });
    return j;
  }
  function explain(e) {
    if (e.reason === 'PREMIUM_REQUIRED' || /premium/i.test(e.message)) return 'Spotify only allows remote control with a Premium account.';
    if (e.reason === 'NO_ACTIVE_DEVICE' || e.status === 404) return 'No active Spotify device. Open Spotify on your computer or phone, play anything for a second, then pick it under Device.';
    if (e.status === 403) return 'Spotify refused that. If you just made your app, add your Spotify account under “User Management” in the developer dashboard.';
    return e.message;
  }
  async function act(fn, after = 350) {
    if (busy) return; busy = true; err('');
    try { await fn(); setTimeout(refresh, after); }
    catch (e) { err(explain(e)); }
    finally { busy = false; }
  }
  const devQ = () => { const d = $('#spDev').value; return d ? '?device_id=' + encodeURIComponent(d) : ''; };

  // ---------- playback ----------
  async function refresh() {
    if (!tok) return;
    try {
      player = await api('/me/player?additional_types=episode');
      const d = await api('/me/player/devices');
      devices = d?.devices || [];
      renderNow();
    } catch (e) { if (e.status === 401) render(); else err(explain(e)); }
  }
  const OK = /^spotify:(track|episode|playlist|album|artist|show):[A-Za-z0-9]+$/;
  const playUri = (uri, ctx) => act(() => api('/me/player/play' + devQ(), { method: 'PUT',
    body: ctx && OK.test(ctx) ? { context_uri: ctx, offset: { uri } } : /^spotify:(track|episode):/.test(uri) ? { uris: [uri] } : { context_uri: uri } }), 600);
  async function pause() { if (player?.is_playing) await api('/me/player/pause' + devQ(), { method: 'PUT' }); }

  // Spotify has no fade, so step the volume down before pausing.
  async function fadeOut(sec = 2) {
    const v0 = player?.device?.volume_percent;
    if (!player?.is_playing || v0 == null || !player.device.supports_volume) return pause();
    const steps = 4;
    for (let i = steps - 1; i >= 0; i--) { await api(`/me/player/volume?volume_percent=${Math.round(v0 * i / steps)}`, { method: 'PUT' }).catch(() => {}); await new Promise(r => setTimeout(r, sec * 1000 / steps)); }
    await pause().catch(() => {});
    await api(`/me/player/volume?volume_percent=${v0}`, { method: 'PUT' }).catch(() => {});
  }

  // ---------- lists ----------
  // Rows: playlists and albums can be opened to pick one song; anything can be pinned for this campaign.
  const pinKey = () => 'tt.sp.pins.' + TT.campaigns.current().id;
  let pins = store.get(pinKey(), []);
  let opened = null;   // { uri, name } of the playlist or album whose songs are showing
  const isPinned = uri => pins.some(p => p.uri === uri);
  const artistsOf = t => (t?.artists || []).map(x => x.name).join(', ');
  const enc = o => esc(JSON.stringify(o));
  // play: { uri } or { uri, ctx } (a song inside a playlist or album, so the rest of it carries on afterwards)
  function row(it) {
    names[it.uri] = it.name;
    const openable = /^spotify:(playlist|album):/.test(it.uri);
    const img = httpsImg(it.img);
    return `<div class="sp-row"><button class="item sp-item" data-spplay="${esc(it.uri)}" data-spctx="${esc(it.ctx || '')}">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="sp-ph">${it.num ? esc(String(it.num)) : ''}</span>`}<span class="nm"><b>${esc(it.name)}</b><span class="muted small">${esc(it.sub || '')}</span></span></button>`
      + (openable ? `<button class="icon ghost" data-spopen="${esc(it.uri)}" data-spname="${esc(it.name)}" title="Show songs" aria-label="Show songs in ${esc(it.name)}">☰</button>` : '')
      + `<button class="icon ghost sp-pin${isPinned(it.uri) ? ' on' : ''}" data-sppin="${enc(it)}" title="${isPinned(it.uri) ? 'Unpin' : 'Pin for this campaign'}" aria-label="${isPinned(it.uri) ? 'Unpin' : 'Pin'} ${esc(it.name)}">${isPinned(it.uri) ? '★' : '☆'}</button></div>`;
  }
  const pl2it = p => ({ uri: p.uri, name: p.name, sub: 'Playlist · ' + (p.owner?.display_name || '') + ((p.items?.total ?? p.tracks?.total) ? ' · ' + (p.items?.total ?? p.tracks?.total) + ' songs' : ''), img: p.images?.[0]?.url });
  const al2it = a => ({ uri: a.uri, name: a.name, sub: 'Album · ' + artistsOf(a), img: a.images?.[0]?.url });
  const tr2it = (t, ctx, num) => ({ uri: t.uri, name: t.name, sub: (t.type === 'episode' ? 'Episode · ' + (t.show?.name || '') : 'Song · ' + artistsOf(t)), img: ctx ? '' : (t.album?.images?.[0]?.url || t.images?.[0]?.url), ctx, num });
  const empty = msg => `<div class="empty">${msg}</div>`;

  async function songsOf(uri) {
    const [, kind, id] = uri.split(':');
    if (kind === 'album') {
      const j = await api(`/albums/${id}/tracks?limit=50`);
      return (j?.items || []).filter(Boolean).map((t, i) => tr2it(t, uri, i + 1));
    }
    const out = [];
    let next = `/playlists/${id}/items?limit=50&additional_types=track,episode`;
    for (let page = 0; next && page < 4; page++) {   // up to 200 songs
      const j = await api(next);
      (j?.items || []).forEach(x => { const t = x?.item || x?.track; if (t?.uri && !t.is_local) out.push(tr2it(t, uri, out.length + 1)); });
      next = j?.next ? j.next.replace(API, '') : null;
    }
    return out;
  }

  async function loadList() {
    if (!tok) return;
    const box = $('#spList');
    $('#spBack').hidden = !opened;
    $('#spOpenName').textContent = opened ? opened.name : '';
    try {
      if (opened) {
        box.innerHTML = empty('Loading songs…');
        const songs = await songsOf(opened.uri);
        box.innerHTML = songs.map(row).join('') || empty('No songs in this one.');
      } else if (view === 'pinned') {
        box.innerHTML = pins.map(row).join('') || empty('Nothing pinned for this campaign yet. Tap ☆ next to any song, playlist or album to keep it here, like a boss theme or the tavern playlist.');
      } else if (view === 'playlists') {
        if (!lastPlaylists) { box.innerHTML = empty('Loading your playlists…'); lastPlaylists = (await api('/me/playlists?limit=50'))?.items || []; }
        box.innerHTML = lastPlaylists.filter(Boolean).map(p => row(pl2it(p))).join('') || empty('No playlists yet. Make some in Spotify.');
      } else {
        const q = $('#spQ').value.trim();
        if (!q) { box.innerHTML = empty('Search for a song, playlist or album. Try “tavern music” or “dungeon ambience”.'); return; }
        box.innerHTML = empty('Searching…');
        const j = await api('/search?' + new URLSearchParams({ q, type: 'track,playlist,album', limit: '10' }));
        const tr = (j?.tracks?.items || []).filter(Boolean).map(t => row(tr2it(t)));
        const pl = (j?.playlists?.items || []).filter(Boolean).slice(0, 5).map(p => row(pl2it(p)));
        const al = (j?.albums?.items || []).filter(Boolean).slice(0, 5).map(a => row(al2it(a)));
        box.innerHTML = (tr.length ? '<div class="sp-head">Songs</div>' + tr.join('') : '') + (pl.length ? '<div class="sp-head">Playlists</div>' + pl.join('') : '') + (al.length ? '<div class="sp-head">Albums</div>' + al.join('') : '') || empty('Nothing found.');
      }
      renderNow();
    } catch (e) {
      if (opened && e.status === 403) box.innerHTML = empty('Spotify only shows the songs of playlists you made or collaborate on. You can still play it whole, or search for the song you want.');
      else { box.innerHTML = ''; err(explain(e)); }
    }
  }
  function togglePin(it) {
    pins = isPinned(it.uri) ? pins.filter(p => p.uri !== it.uri) : [...pins, { uri: it.uri, name: it.name, sub: it.sub, img: it.img, ctx: it.ctx || undefined }];
    store.set(pinKey(), pins);
    toast(isPinned(it.uri) ? 'Pinned to ' + TT.campaigns.current().name : 'Unpinned');
    loadList();
  }
  window.addEventListener('campaignchange', () => { pins = store.get(pinKey(), []); if (view === 'pinned' && !opened) loadList(); });
  const httpsImg = u => /^https:\/\/[^"'<>\s]+$/.test(u || '') ? u : '';

  // ---------- rendering ----------
  function showSetup(open) {
    $('#spSetup').hidden = !open;
    $('#spGear').setAttribute('aria-expanded', String(open));
    $('#spRedirect').textContent = redirectUri();
    $('#spClient').value = clientId();
  }
  function render() {
    const has = !!clientId(), on = !!tok;
    $('#spConnect').hidden = on;
    $('#spMain').hidden = !on;
    $('#spLogin').textContent = has ? 'Connect Spotify' : 'Set up Spotify control';
    if (!has && !$('#spSetup').hidden) showSetup(true);
    if (on && !pollT) pollT = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 5000);
    $('#spTabPin').setAttribute('aria-pressed', String(view === 'pinned'));
    $('#spTabPl').setAttribute('aria-pressed', String(view === 'playlists'));
    $('#spTabSearch').setAttribute('aria-pressed', String(view === 'search'));
    $('#spQ').hidden = view !== 'search' || !!opened;
  }
  let lastLogged = null;
  function renderNow() {
    const it = player?.item;
    // music log for recordings: what Spotify was playing, and when
    const sig = player?.is_playing && it ? it.uri : '';
    if (sig !== lastLogged) {
      if (lastLogged !== null && TT.rec?.active?.()) TT.rec.log('music', sig ? `Spotify: ${it.name}${(it.artists || []).length ? ' – ' + it.artists.map(a => a.name).join(', ') : ''}` : 'Spotify paused');
      lastLogged = sig;
    }
    $('#spTitle').textContent = it ? it.name : 'Nothing playing';
    $('#spSub').textContent = it ? ((it.artists || []).map(a => a.name).join(', ') || it.show?.name || '') + (player?.device ? ' · on ' + player.device.name : '') : (devices.length ? 'Pick something below' : 'Open Spotify on a device to start');
    const art = httpsImg(it?.album?.images?.[0]?.url || it?.images?.[0]?.url);
    $('#spArt').hidden = !art; if (art && $('#spArt').src !== art) $('#spArt').src = art;
    $('#spPP').textContent = player?.is_playing ? '❚❚' : '▶';
    $('#spPP').setAttribute('aria-label', player?.is_playing ? 'Pause' : 'Play');
    const cur = player?.device?.id || '';
    $('#spDev').innerHTML = (devices.length ? '' : '<option value="">No devices found</option>') + devices.map(d => `<option value="${esc(d.id)}">${esc(d.name)} (${esc(String(d.type || '').toLowerCase())})</option>`).join('');
    if (cur) $('#spDev').value = cur;
    if (document.activeElement !== $('#spVol') && player?.device?.volume_percent != null) $('#spVol').value = player.device.volume_percent;
    $('#spVol').disabled = !player?.device?.supports_volume;
    $('#spShuf').setAttribute('aria-pressed', String(!!player?.shuffle_state));
    const ctx = player?.context?.uri;
    document.querySelectorAll('#spList [data-spplay]').forEach(b => b.classList.toggle('active', b.dataset.spplay === it?.uri || (b.dataset.spplay === ctx && !b.dataset.spctx)));
  }

  // ---------- controls ----------
  $('#spGear').addEventListener('click', () => showSetup($('#spSetup').hidden));
  $('#spLogin').addEventListener('click', () => clientId() ? connect() : showSetup(true));
  $('#spSave').addEventListener('click', () => {
    const v = $('#spClient').value.trim();
    if (!/^[0-9a-f]{32}$/i.test(v)) { err('That doesn’t look like a Client ID. It’s 32 letters and numbers, shown on your app’s page in the Spotify dashboard.'); return; }
    if (v !== clientId()) { store.set('tt.sp.client', v); disconnect(true); }
    err(''); showSetup(false); render(); connect();
  });
  $('#spCopyUri').addEventListener('click', async () => { try { await navigator.clipboard.writeText(redirectUri()); toast('Copied'); } catch { window.prompt('Redirect URI', redirectUri()); } });
  $('#spLogout').addEventListener('click', () => disconnect());
  $('#spPP').addEventListener('click', () => act(() => player?.is_playing ? api('/me/player/pause' + devQ(), { method: 'PUT' }) : api('/me/player/play' + devQ(), { method: 'PUT' })));
  $('#spPrev').addEventListener('click', () => act(() => api('/me/player/previous' + devQ(), { method: 'POST' }), 600));
  $('#spNext').addEventListener('click', () => act(() => api('/me/player/next' + devQ(), { method: 'POST' }), 600));
  $('#spFade').addEventListener('click', () => act(() => fadeOut(store.get('tt.fade', 2) || 2), 200));
  $('#spShuf').addEventListener('click', () => act(() => api('/me/player/shuffle?state=' + !player?.shuffle_state + devQ().replace('?', '&'), { method: 'PUT' })));
  let volT = null;
  $('#spVol').addEventListener('input', e => { clearTimeout(volT); volT = setTimeout(() => act(() => api(`/me/player/volume?volume_percent=${Math.round(e.target.value)}` + devQ().replace('?', '&'), { method: 'PUT' }), 800), 250); });
  $('#spDev').addEventListener('change', e => { if (e.target.value) act(() => api('/me/player', { method: 'PUT', body: { device_ids: [e.target.value], play: !!player?.is_playing } }), 900); });
  const setView = v => { view = v; opened = null; store.set('tt.sp.view', view); render(); loadList(); };
  $('#spTabPin').addEventListener('click', () => setView('pinned'));
  $('#spTabPl').addEventListener('click', () => setView('playlists'));
  $('#spTabSearch').addEventListener('click', () => { setView('search'); $('#spQ').focus(); });
  $('#spBackBtn').addEventListener('click', () => { opened = null; render(); loadList(); });
  let qT = null;
  $('#spQ').addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(loadList, 450); });
  $('#spList').addEventListener('click', e => {
    const o = e.target.closest('[data-spopen]');
    if (o) { opened = { uri: o.dataset.spopen, name: o.dataset.spname }; render(); loadList(); $('#spList').scrollTop = 0; return; }
    const p = e.target.closest('[data-sppin]');
    if (p) { try { togglePin(JSON.parse(p.dataset.sppin)); } catch {} return; }
    const b = e.target.closest('[data-spplay]');
    if (b) playUri(b.dataset.spplay, b.dataset.spctx);
  });
  $('#spToPlayers').addEventListener('click', () => {
    const uri = player?.context?.uri || player?.item?.uri;
    const m = uri && uri.match(/^spotify:(playlist|album|track|episode|show|artist):([A-Za-z0-9]+)$/);
    if (!m) { toast('Play a playlist, album or song first'); return; }
    $('#spotUrl').value = `https://open.spotify.com/${m[1]}/${m[2]}`;
    $('#spotForm').requestSubmit();
  });

  // Hooks the soundboard uses: scenes remember a Spotify playlist, Stop all pauses Spotify.
  TT.spotify = {
    connected: () => !!tok,
    nowPlaying: () => player?.is_playing && player.item ? `${player.item.name}${(player.item.artists || []).length ? ' – ' + player.item.artists.map(a => a.name).join(', ') : ''}` : '',
    sceneInfo: () => {
      if (!player?.is_playing) return null;
      const uri = player.context?.uri || player.item?.uri;
      if (!uri) return null;
      const name = names[uri] || (player.context?.uri ? 'Spotify playlist' : player.item?.name) || 'Spotify';
      store.set('tt.sp.names', Object.fromEntries(Object.entries({ ...names, [uri]: name }).slice(-200)));
      // Pinned songs pick a specific song: remember it so the scene starts on that song.
      const song = player.item?.uri && pins.some(p => p.uri === player.item.uri) ? player.item.uri : null;
      return song ? { uri: song, ctx: player.context?.uri || undefined, name: player.item.name } : { uri, name };
    },
    play: (uri, ctx) => { if (tok && OK.test(uri)) playUri(uri, ctx); },
    stop: fade => { if (tok && player?.is_playing) act(() => fadeOut(fade), 200); },
  };

  // ---------- start ----------
  render();
  const pending = store.get('tt.sp.callback', null);
  if (pending && Date.now() - (pending.at || 0) < 10 * 60 * 1000) finish(pending);
  if (tok) { refresh(); loadList(); }
}
