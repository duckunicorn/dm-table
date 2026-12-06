// Player page: mini player. A small always-on-top window (Document Picture-in-Picture, like Spotify's miniplayer)
// that mirrors what matters while the player is on their character sheet or Discord: their HP and conditions,
// what's playing, messages and reminders from the DM, writing, handouts and puzzles, and volume.
// Sound keeps playing from the main tab. Chrome, Edge and Opera on computers; the button hides elsewhere.
{
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const btn = $('#pipOpen');
  const supported = 'documentPictureInPicture' in window && !matchMedia('(pointer: coarse)').matches;
  btn.hidden = !supported;
  let win = null, obs = null, raf = 0, lastKey = '', flashT = 0;

  const shown = el => !!el && !el.hidden && !el.classList.contains('hidden');
  const txt = sel => ($(sel)?.textContent || '').trim();

  const CSS = `
    html, body { margin: 0; height: 100%; }
    body { background: var(--bg, #15110e); color: var(--ink, #eee); font-family: 'Alegreya Sans', system-ui, sans-serif; font-size: 15px; display: flex; flex-direction: column; gap: 8px; padding: 10px; box-sizing: border-box; overflow: hidden; border: 2px solid transparent; transition: border-color .3s; }
    body.flash { border-color: var(--gold, #d6a24a); }
    .p-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .p-top .me-bar { padding: 2px 10px; font-size: 14px; }
    .p-rec { font-size: 12px; color: var(--ember, #e0603a); }
    .p-now { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .p-now .t { font-family: Cinzel, serif; color: var(--gold2, #f0c674); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .p-now .s { font-size: 13px; color: var(--mute, #aaa); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .p-now > div { min-width: 0; flex: 1; }
    .p-cards { display: grid; gap: 8px; align-content: start; flex: 1; min-height: 0; overflow: auto; }
    .p-card { border: 1px solid var(--acc-line, #6b5a3a); background: var(--sunk, #1d1814); border-radius: 10px; padding: 8px 10px; display: grid; gap: 6px; }
    .p-card .from { font-size: 12px; color: var(--gold, #d6a24a); text-transform: uppercase; letter-spacing: .06em; }
    .p-card .body { white-space: pre-wrap; line-height: 1.4; }
    .p-card .letter { font-family: Georgia, serif; background: #efe2c4; color: #2a1d10; border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; max-height: 40vh; overflow: auto; }
    .p-card img { max-width: 100%; max-height: 30vh; border-radius: 6px; justify-self: center; }
    .p-card.whisper { border-color: var(--gold, #d6a24a); }
    .p-vol { display: flex; align-items: center; gap: 8px; flex: none; }
    .p-vol input { flex: 1; }
    .p-toast { font-size: 13px; color: var(--mute, #aaa); min-height: 1em; }
    button { font: inherit; }
  `;

  function card(kind, from, bodyHtml, actions = '') {
    return `<div class="p-card ${kind}"><div class="from">${esc(from)}</div>${bodyHtml}${actions ? `<div class="hstack">${actions}</div>` : ''}</div>`;
  }
  function cards() {
    const out = [];
    if (shown($('#remind'))) out.push(card('', 'Check your hit points', `<div class="body">${esc(txt('#remindText'))}</div>`, '<button class="small primary" data-click="#remindOk">Done</button>'));
    if (shown($('#msg'))) out.push(card($('#msgCard')?.classList.contains('whisper') ? 'whisper' : '', txt('#msgFrom') || 'Message from the DM', `<div class="body">${esc(txt('#msgBody'))}</div>`, '<button class="small primary" data-click="#msgOk">Got it</button>'));
    if (shown($('#banner'))) out.push(card('', txt('#banner .from') || 'From the DM', `<div class="body">${esc(txt('#bannerText'))}</div>`, '<button class="small" data-click="#bannerClose">Close</button>'));
    if (shown($('#letter'))) out.push(card('', [txt('#letterLang'), txt('#letterTitle')].filter(Boolean).join(' · ') || 'Writing', `<div class="letter">${esc(txt('#letterText'))}</div>`, '<button class="small" data-click="#letterClose">Close</button>'));
    if (shown($('#ho'))) {
      const img = $('#hoImg')?.getAttribute('src');
      out.push(card('', 'Handout from the DM', `${img ? `<img src="${esc(img)}" alt="">` : ''}${txt('#hoCap') ? `<div class="body">${esc(txt('#hoCap'))}</div>` : ''}${shown($('#hoText')) ? `<div class="body">${esc(txt('#hoText'))}</div>` : ''}`, '<span class="small muted">Go back to the tab to zoom in.</span><button class="small" data-click="#hoClose">Close</button>'));
    }
    if (shown($('#pzBox'))) out.push(card('', 'A puzzle from the DM', `<div class="body">${esc(txt('#pzView .pz-title') || 'Puzzle')}${$('#pzView .pz-done') ? ' ✓ solved' : ''}</div>`, '<span class="small muted">Go back to the tab to work on it with the party.</span>'));
    return out;
  }

  function render() {
    raf = 0;
    if (!win) return;
    const d = win.document;
    // theme: copy the main page's colours and classes
    d.documentElement.className = document.documentElement.className;
    d.documentElement.setAttribute('style', document.documentElement.getAttribute('style') || '');
    d.body.className = (document.body.className || '') + (d.body.classList.contains('flash') ? ' flash' : '');
    const me = $('#meBar');
    d.getElementById('pMe').innerHTML = shown(me) ? `<div class="me-bar">${me.innerHTML}</div>` : `<span class="small muted">${esc(txt('#connTxt'))}</span>`;
    d.getElementById('pRec').textContent = shown($('#recNote')) ? '● ' + txt('#recNoteTxt') : '';
    d.getElementById('pTitle').textContent = txt('#nowTitle');
    d.getElementById('pSub').textContent = txt('#nowSub');
    const cs = cards(), key = cs.join('');
    if (key !== lastKey) {
      // something new arrived: flash the border so it catches the eye
      if (cs.length && key.length > lastKey.length) { d.body.classList.add('flash'); clearTimeout(flashT); flashT = setTimeout(() => win?.document.body.classList.remove('flash'), 1600); }
      d.getElementById('pCards').innerHTML = key; lastKey = key;
    }
    const v = d.getElementById('pVol'); if (d.activeElement !== v) v.value = $('#vol').value;
    d.getElementById('pToast').textContent = $('#toast')?.classList.contains('show') ? txt('#toast') : '';
  }
  // a timer, not requestAnimationFrame: the main tab is usually in the background while the mini player is in use
  const soon = () => { if (!raf) raf = setTimeout(render, 60); };

  async function open() {
    if (win) { win.focus?.(); return; }
    try {
      const size = TT.store.get('tt.pip', { width: 340, height: 240 });
      win = await documentPictureInPicture.requestWindow({ width: size.width, height: size.height });
    } catch (e) { TT.play?.toast?.('Couldn’t open the mini player: ' + e.message); return; }
    const d = win.document;
    d.title = 'At the Table';
    for (const l of document.querySelectorAll('link[rel=stylesheet]')) { const n = d.createElement('link'); n.rel = 'stylesheet'; n.href = l.href; d.head.appendChild(n); }
    const st = d.createElement('style'); st.textContent = CSS; d.head.appendChild(st);
    d.body.innerHTML = `
      <div class="p-top"><div id="pMe" style="flex:1;min-width:0"></div><span class="p-rec" id="pRec"></span></div>
      <div class="p-now"><span aria-hidden="true">♪</span><div><div class="t" id="pTitle"></div><div class="s" id="pSub"></div></div></div>
      <div class="p-cards" id="pCards" aria-live="polite"></div>
      <div class="p-toast" id="pToast"></div>
      <div class="p-vol"><span class="small muted">Volume</span><input type="range" id="pVol" min="0" max="1" step="0.01" aria-label="Volume"></div>`;
    lastKey = '';
    d.getElementById('pVol').addEventListener('input', e => { const v = $('#vol'); v.value = e.target.value; v.dispatchEvent(new Event('input', { bubbles: true })); });
    d.getElementById('pCards').addEventListener('click', e => { const b = e.target.closest('[data-click]'); if (b) { $(b.dataset.click)?.click(); soon(); } });
    win.addEventListener('resize', () => { clearTimeout(open.t); open.t = setTimeout(() => win && TT.store.set('tt.pip', { width: win.innerWidth, height: win.innerHeight }), 400); });
    win.addEventListener('pagehide', () => { obs?.disconnect(); obs = null; win = null; btn.textContent = '⧉ Mini player'; });
    obs = new MutationObserver(soon);
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'src', 'style'] });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    btn.textContent = '⧉ Mini player (open)';
    render();
  }
  btn.addEventListener('click', open);
}
