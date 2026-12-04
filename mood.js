// Soundboard tab: weather and screen effects on players' screens, plus each campaign's look (theme).
{
  const { esc, $, store } = TT;
  const { WEATHER, TINTS, MOMENTS, THEMES, FX, applyTheme } = TT.fx;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const cur = () => ({ w: 'none', i: 0.6, dark: 0, tint: 'none', flicker: false, ...(TT.dm.state().fx || {}) });

  // ---------- preview on the DM screen ----------
  const prev = new FX($('#fxPrev'), { fixed: false, scale: 0.35 });

  // ---------- controls ----------
  $('#fxWeather').innerHTML = Object.entries(WEATHER).map(([k, v]) => `<button type="button" data-w="${k}" aria-pressed="false">${esc(v)}</button>`).join('');
  $('#fxMoments').innerHTML = Object.entries(MOMENTS).map(([k, v]) => `<button type="button" data-m="${k}">${esc(v)}</button>`).join('');
  $('#fxTint').innerHTML = Object.entries(TINTS).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('');
  $('#themeSel').innerHTML = Object.entries(THEMES).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('');

  function render() {
    const f = cur();
    document.querySelectorAll('#fxWeather [data-w]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.w === f.w)));
    $('#fxInt').value = f.i; $('#fxDark').value = f.dark; $('#fxTint').value = f.tint; $('#fxFlicker').checked = !!f.flicker;
    $('#fxPrevLbl').textContent = [WEATHER[f.w], f.dark ? 'dark' : '', f.tint !== 'none' ? TINTS[f.tint].name.toLowerCase() : ''].filter(Boolean).join(' · ');
    $('#fxStorm').hidden = f.w !== 'storm';
    prev.set(f);
  }
  TT.dm.on('state', render);
  TT.dm.on('moment', k => prev.moment(k, $('#fxPrev')));

  $('#fxWeather').addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (b) TT.dm.setFx({ w: b.dataset.w }); });
  $('#fxMoments').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) moment(b.dataset.m); });
  let it = null;
  const later = patch => { clearTimeout(it); it = setTimeout(() => TT.dm.setFx(patch), 120); };
  $('#fxInt').addEventListener('input', e => { prev.set({ i: Number(e.target.value) }); later({ i: Number(e.target.value) }); });
  $('#fxDark').addEventListener('input', e => { prev.set({ dark: Number(e.target.value) }); later({ dark: Number(e.target.value) }); });
  $('#fxTint').addEventListener('change', e => TT.dm.setFx({ tint: e.target.value }));
  $('#fxFlicker').addEventListener('change', e => TT.dm.setFx({ flicker: e.target.checked }));
  $('#fxClear').addEventListener('click', () => TT.dm.setFx({ w: 'none', dark: 0, tint: 'none', flicker: false }));

  // Lightning moments, optionally followed by a thunder sound a moment later (light travels faster).
  function moment(kind) {
    TT.dm.moment(kind);
    if (kind === 'lightning' && $('#fxThunder').value) setTimeout(() => TT.dm.playSfx($('#fxThunder').value, rnd(0.6, 1)), rnd(500, 2200));
  }

  // During a thunderstorm, lightning strikes now and then for everyone at once.
  let stormT = null;
  function storm() {
    clearTimeout(stormT);
    const f = cur();
    if (f.w !== 'storm' || !$('#fxAuto').checked) return;
    stormT = setTimeout(() => { if (cur().w === 'storm' && $('#fxAuto').checked) moment('lightning'); storm(); }, rnd(12, 45) * 1000 / (0.5 + f.i));
  }
  TT.dm.on('state', () => { if (cur().w === 'storm') { if (!stormT) storm(); } else { clearTimeout(stormT); stormT = null; } });
  $('#fxAuto').checked = store.get('tt.fxAuto', true);
  $('#fxAuto').addEventListener('change', e => { store.set('tt.fxAuto', e.target.checked); storm(); });

  function fillThunder() {
    const list = TT.dm.sfxList();
    const saved = store.get('tt.fxThunder', null);
    const guess = list.find(x => /thunder/i.test(x.name))?.id || '';
    $('#fxThunder').innerHTML = '<option value="">No sound</option>' + list.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    $('#fxThunder').value = saved != null && (saved === '' || list.some(x => x.id === saved)) ? saved : guess;
  }
  $('#fxThunder').addEventListener('focus', fillThunder);
  $('#fxThunder').addEventListener('change', e => store.set('tt.fxThunder', e.target.value));
  setTimeout(fillThunder, 1500);

  // ---------- the campaign's look ----------
  const themeKey = () => 'tt.theme.' + TT.campaigns.current().id;
  function loadTheme() {
    const t = store.get(themeKey(), { id: 'tavern', accent: null });
    $('#themeSel').value = THEMES[t.id] ? t.id : 'tavern';
    $('#themeAccent').value = t.accent || getComputedStyle(document.documentElement).getPropertyValue('--gold').trim().slice(0, 7) || '#d6a24a';
    $('#themeAccentReset').hidden = !t.accent;
    applyTheme(t);
    TT.dm.setTheme(t);
    if (!t.accent) requestAnimationFrame(() => { $('#themeAccent').value = toHex(getComputedStyle(document.documentElement).getPropertyValue('--gold')); });
  }
  const toHex = c => { c = c.trim(); if (/^#[0-9a-f]{6}$/i.test(c)) return c; const m = c.match(/\d+/g); return m ? '#' + m.slice(0, 3).map(x => Number(x).toString(16).padStart(2, '0')).join('') : '#d6a24a'; };
  function saveTheme(patch) {
    const t = { ...store.get(themeKey(), { id: 'tavern', accent: null }), ...patch };
    store.set(themeKey(), t);
    loadTheme();
  }
  $('#themeSel').addEventListener('change', e => saveTheme({ id: e.target.value, accent: null }));
  $('#themeAccent').addEventListener('input', e => applyTheme({ id: $('#themeSel').value, accent: e.target.value }));   // preview while dragging
  $('#themeAccent').addEventListener('change', e => saveTheme({ accent: e.target.value }));
  $('#themeAccentReset').addEventListener('click', () => saveTheme({ accent: null }));
  window.addEventListener('campaignchange', loadTheme);

  loadTheme();
  render();
}
