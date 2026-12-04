// Screen effects and themes, shared by the DM screen (preview) and the player page.
// Weather is drawn on a canvas over the page; darkness and tint are plain overlays; "moments" are one-off flashes.
{
  // ---------- themes ----------
  // Each theme sets a few base colours; the rest of the palette is mixed from them in style.css.
  const THEMES = {
    tavern: { name: 'Tavern (warm candlelight)' },
    dungeon: { name: 'Dungeon (cold stone)' },
    forest: { name: 'Forest (moss and pine)' },
    arcane: { name: 'Arcane (violet)' },
    infernal: { name: 'Infernal (ember red)' },
    frost: { name: 'Frost (ice blue)' },
    parchment: { name: 'Parchment (light)' },
  };
  const okColor = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
  function applyTheme(t) {
    const id = THEMES[t?.id] ? t.id : 'tavern';
    const root = document.documentElement;
    if (id === 'tavern') delete root.dataset.theme; else root.dataset.theme = id;
    if (okColor(t?.accent)) { root.style.setProperty('--gold', t.accent); root.style.setProperty('--gold2', `color-mix(in srgb, ${t.accent} 70%, white)`); }
    else { root.style.removeProperty('--gold'); root.style.removeProperty('--gold2'); }
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = id === 'parchment' ? 'light' : 'dark';
  }

  // ---------- weather ----------
  const WEATHER = {
    none: 'Clear', rain: 'Rain', storm: 'Thunderstorm', snow: 'Snow', fog: 'Fog',
    embers: 'Embers', ash: 'Falling ash', leaves: 'Falling leaves', magic: 'Magic sparkles',
  };
  const TINTS = {
    none: { name: 'None' }, blood: { name: 'Blood red', c: '#8a0f0f' }, sickly: { name: 'Sickly green', c: '#3f7a1c' },
    ice: { name: 'Icy blue', c: '#2a6a9a' }, gold: { name: 'Golden', c: '#b07a10' }, violet: { name: 'Violet', c: '#5a2a90' }, night: { name: 'Moonlit night', c: '#122050' },
  };
  const MOMENTS = { lightning: '⚡ Lightning', shake: '💥 Shake', hit: '🩸 Hit', magic: '✨ Magic' };
  const rnd = (a, b) => a + Math.random() * (b - a);

  class FX {
    // host: element the effect layers cover (document.body on the player page, a small box for the DM preview)
    constructor(host, { fixed = true, scale = 1 } = {}) {
      this.host = host; this.scale = scale;
      this.enabled = true;
      this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
      const pos = fixed ? 'fixed' : 'absolute';
      const layer = cls => { const d = document.createElement('div'); d.className = 'fx-layer ' + cls; d.style.position = pos; host.appendChild(d); return d; };
      this.tintEl = layer('fx-tint');
      this.darkEl = layer('fx-dark');
      this.canvas = document.createElement('canvas'); this.canvas.className = 'fx-layer fx-canvas'; this.canvas.style.position = pos; host.appendChild(this.canvas);
      this.flashEl = layer('fx-flash');
      this.ctx = this.canvas.getContext('2d');
      this.state = { w: 'none', i: 0.6, dark: 0, tint: 'none', flicker: false };
      this.parts = [];
      this.fog = null;
      this.raf = 0; this.last = 0;
      this.resize = this.resize.bind(this); this.tick = this.tick.bind(this);
      new ResizeObserver(this.resize).observe(fixed ? document.documentElement : host);
      this.resize();
    }
    resize() {
      const r = this.host === document.body ? { width: innerWidth, height: innerHeight } : this.host.getBoundingClientRect();
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
      this.canvas.width = Math.round(this.w * dpr); this.canvas.height = Math.round(this.h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.seed();
    }
    set(s) {
      const n = { ...this.state, ...(s || {}) };
      if (!WEATHER[n.w]) n.w = 'none';
      n.i = Math.max(0.1, Math.min(1, Number(n.i) || 0.6));
      n.dark = Math.max(0, Math.min(1, Number(n.dark) || 0));
      if (!TINTS[n.tint]) n.tint = 'none';
      const changed = n.w !== this.state.w || Math.abs(n.i - this.state.i) > 0.01;
      this.state = n;
      if (changed) this.seed();
      this.paintOverlays();
      this.run();
    }
    setEnabled(on) { this.enabled = !!on; this.seed(); this.paintOverlays(); this.run(); }
    paintOverlays() {
      const s = this.state, on = this.enabled;
      const t = TINTS[s.tint];
      this.tintEl.style.background = on && t.c ? t.c : 'transparent';
      this.tintEl.style.opacity = on && t.c ? '0.22' : '0';
      const d = on ? s.dark : 0;
      this.darkEl.style.background = d ? `radial-gradient(ellipse at 50% 45%, rgba(0,0,0,${(d * 0.45).toFixed(2)}) 25%, rgba(0,0,0,${Math.min(0.97, d * 0.98).toFixed(2)}) 100%)` : 'transparent';
      this.darkEl.classList.toggle('flicker', !!(on && d && s.flicker && !this.reduced));
    }
    count() {
      const s = this.state, area = this.w * this.h / (1280 * 800);
      const base = { rain: 260, storm: 420, snow: 160, embers: 70, ash: 110, leaves: 40, magic: 60, fog: 0, none: 0 }[s.w];
      return Math.round(base * s.i * Math.max(0.25, Math.min(2, area)) * (this.reduced ? 0.35 : 1) * this.scale);
    }
    seed() {
      this.parts = [];
      if (!this.enabled || this.state.w === 'none') return;
      const n = this.count();
      for (let k = 0; k < n; k++) this.parts.push(this.spawn(true));
      if (this.state.w === 'fog') this.makeFog();
    }
    spawn(anywhere) {
      const w = this.w, h = this.h, s = this.state.w;
      const y0 = anywhere ? rnd(0, h) : null;
      switch (s) {
        case 'rain': case 'storm': { const st = s === 'storm'; return { x: rnd(-w * 0.2, w * 1.1), y: y0 ?? rnd(-h * 0.3, -10), vx: st ? rnd(-260, -180) : rnd(-60, -30), vy: rnd(900, 1300) * (st ? 1.2 : 1), len: rnd(10, 22), a: rnd(0.2, 0.45) }; }
        case 'snow': return { x: rnd(0, w), y: y0 ?? rnd(-40, -5), vy: rnd(25, 70), r: rnd(1, 3.2), ph: rnd(0, 6.3), sw: rnd(10, 35), a: rnd(0.5, 0.9) };
        case 'ash': return { x: rnd(0, w), y: y0 ?? rnd(-40, -5), vy: rnd(15, 45), r: rnd(1, 2.6), ph: rnd(0, 6.3), sw: rnd(15, 45), a: rnd(0.25, 0.6) };
        case 'embers': return { x: rnd(0, w), y: y0 ?? h + rnd(5, 40), vy: -rnd(30, 90), r: rnd(0.8, 2.4), ph: rnd(0, 6.3), sw: rnd(10, 40), life: rnd(0.4, 1), a: 1 };
        case 'leaves': return { x: rnd(0, w), y: y0 ?? rnd(-60, -10), vy: rnd(35, 80), r: rnd(4, 8), ph: rnd(0, 6.3), sw: rnd(30, 80), rot: rnd(0, 6.3), vr: rnd(-2, 2), hue: [95, 70, 40, 25][Math.floor(rnd(0, 4))] };
        case 'magic': return { x: rnd(0, w), y: rnd(0, h), t: anywhere ? rnd(0, 3) : 0, life: rnd(1.5, 3.5), r: rnd(1, 2.6), hue: Math.random() < 0.5 ? 45 : 275 };
      }
      return {};
    }
    makeFog() {
      // a few big soft blobs, pre-drawn once
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d'), grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      grd.addColorStop(0, 'rgba(210,215,225,0.55)'); grd.addColorStop(1, 'rgba(210,215,225,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
      this.fog = { img: c, blobs: Array.from({ length: Math.round(7 + 9 * this.state.i) }, () => ({ x: rnd(-0.2, 1.1), y: rnd(0.1, 1), s: rnd(0.5, 1.2), v: rnd(0.004, 0.015) * (Math.random() < 0.5 ? -1 : 1), a: rnd(0.25, 0.6) })) };
    }
    run() { if (!this.raf && this.enabled && this.state.w !== 'none') { this.last = performance.now(); this.raf = requestAnimationFrame(this.tick); } else if (this.state.w === 'none' || !this.enabled) this.ctx.clearRect(0, 0, this.w, this.h); }
    tick(now) {
      this.raf = 0;
      if (!this.enabled || this.state.w === 'none') { this.ctx.clearRect(0, 0, this.w, this.h); return; }
      if (document.hidden) { this.raf = requestAnimationFrame(this.tick); this.last = now; return; }
      const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
      const g = this.ctx, w = this.w, h = this.h, s = this.state.w, t = now / 1000;
      g.clearRect(0, 0, w, h);
      if (s === 'rain' || s === 'storm') {
        g.lineCap = 'round'; g.lineWidth = s === 'storm' ? 1.4 : 1.1;
        for (const p of this.parts) {
          p.x += p.vx * dt; p.y += p.vy * dt;
          const k = p.len / p.vy;
          g.strokeStyle = `rgba(185,205,235,${p.a})`;
          g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * k, p.y - p.len); g.stroke();
          if (p.y > h + 20 || p.x < -40) Object.assign(p, this.spawn(false));
        }
      } else if (s === 'snow' || s === 'ash') {
        const col = s === 'snow' ? '240,244,250' : '150,145,140';
        for (const p of this.parts) {
          p.y += p.vy * dt; p.ph += dt * 0.8;
          const x = p.x + Math.sin(p.ph) * p.sw * 0.3;
          g.fillStyle = `rgba(${col},${p.a})`;
          g.beginPath(); g.arc(x, p.y, p.r, 0, 6.283); g.fill();
          if (p.y > h + 10) Object.assign(p, this.spawn(false));
        }
      } else if (s === 'embers') {
        g.globalCompositeOperation = 'lighter';
        for (const p of this.parts) {
          p.y += p.vy * dt; p.ph += dt * 2; p.life -= dt * 0.12;
          const x = p.x + Math.sin(p.ph) * p.sw * 0.25, fl = 0.6 + 0.4 * Math.sin(t * 9 + p.ph * 3);
          const a = Math.max(0, Math.min(1, p.life)) * fl;
          g.fillStyle = `rgba(255,${Math.round(120 + 80 * fl)},40,${a})`;
          g.beginPath(); g.arc(x, p.y, p.r, 0, 6.283); g.fill();
          g.fillStyle = `rgba(255,120,30,${a * 0.18})`;
          g.beginPath(); g.arc(x, p.y, p.r * 4, 0, 6.283); g.fill();
          if (p.y < -20 || p.life <= 0) Object.assign(p, this.spawn(false));
        }
        g.globalCompositeOperation = 'source-over';
      } else if (s === 'leaves') {
        for (const p of this.parts) {
          p.y += p.vy * dt; p.ph += dt * 1.2; p.rot += p.vr * dt;
          const x = p.x + Math.sin(p.ph) * p.sw;
          g.save(); g.translate(x, p.y); g.rotate(p.rot); g.scale(1, 0.45 + 0.35 * Math.abs(Math.sin(p.ph * 1.7)));
          g.fillStyle = `hsla(${p.hue},55%,38%,0.85)`;
          g.beginPath(); g.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, 6.283); g.fill();
          g.restore();
          if (p.y > h + 20) Object.assign(p, this.spawn(false));
        }
      } else if (s === 'magic') {
        g.globalCompositeOperation = 'lighter';
        for (const p of this.parts) {
          p.t += dt;
          const k = p.t / p.life, a = Math.sin(Math.PI * Math.min(1, k));
          const r = p.r * (1 + a);
          g.fillStyle = `hsla(${p.hue},90%,70%,${a * 0.9})`;
          g.beginPath(); g.arc(p.x, p.y - k * 20, r, 0, 6.283); g.fill();
          g.strokeStyle = `hsla(${p.hue},90%,80%,${a * 0.5})`; g.lineWidth = 1;
          g.beginPath(); g.moveTo(p.x - r * 3, p.y - k * 20); g.lineTo(p.x + r * 3, p.y - k * 20); g.moveTo(p.x, p.y - k * 20 - r * 3); g.lineTo(p.x, p.y - k * 20 + r * 3); g.stroke();
          if (p.t > p.life) Object.assign(p, this.spawn(false));
        }
        g.globalCompositeOperation = 'source-over';
      } else if (s === 'fog' && this.fog) {
        const i = this.state.i;
        for (const b of this.fog.blobs) {
          b.x += b.v * dt; if (b.x > 1.3) b.x = -0.3; if (b.x < -0.3) b.x = 1.3;
          const size = Math.max(w, h) * 0.6 * b.s;
          g.globalAlpha = b.a * (0.5 + 0.5 * i) * (0.85 + 0.15 * Math.sin(t * 0.3 + b.s * 5));
          g.drawImage(this.fog.img, b.x * w - size / 2, b.y * h - size / 2, size, size * 0.6);
        }
        g.globalAlpha = 1;
      }
      this.raf = requestAnimationFrame(this.tick);
    }
    // one-off moments, synchronised by the DM
    moment(kind, shakeEl) {
      if (!this.enabled) return;
      const f = this.flashEl;
      const play = (cls, ms) => { f.className = 'fx-layer fx-flash'; void f.offsetWidth; f.classList.add(cls); clearTimeout(this.mt); this.mt = setTimeout(() => f.classList.remove(cls), ms); };
      if (kind === 'lightning') play(this.reduced ? 'm-lightning-soft' : 'm-lightning', 900);
      else if (kind === 'hit') play('m-hit', 900);
      else if (kind === 'magic') {
        play('m-magic', 1400);
        if (!this.reduced) { const keep = this.state.w; if (keep !== 'magic') this.burst(); }
      } else if (kind === 'shake' && shakeEl && !this.reduced) {
        shakeEl.classList.remove('fx-shake'); void shakeEl.offsetWidth; shakeEl.classList.add('fx-shake');
        setTimeout(() => shakeEl.classList.remove('fx-shake'), 700);
      }
    }
    burst() {
      // a short shower of sparkles on top of whatever weather is running
      const c = this.canvas, g = this.ctx, w = this.w, h = this.h;
      const ps = Array.from({ length: 60 }, () => ({ x: w / 2 + rnd(-w * 0.3, w * 0.3), y: h / 2 + rnd(-h * 0.25, h * 0.25), t: 0, life: rnd(0.6, 1.4), r: rnd(1, 3), hue: Math.random() < 0.5 ? 45 : 275 }));
      const t0 = performance.now();
      const step = now => {
        const dt = (now - t0) / 1000, alone = !this.raf;   // no weather running: clear our own frames
        if (alone) g.clearRect(0, 0, w, h);
        if (dt > 1.5 || !c.isConnected) return;
        g.globalCompositeOperation = 'lighter';
        for (const p of ps) { const k = dt / p.life; if (k > 1) continue; const a = Math.sin(Math.PI * k); g.fillStyle = `hsla(${p.hue},90%,70%,${a})`; g.beginPath(); g.arc(p.x, p.y - k * 30, p.r, 0, 6.283); g.fill(); }
        g.globalCompositeOperation = 'source-over';
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }

  TT.fx = { THEMES, WEATHER, TINTS, MOMENTS, FX, applyTheme };
}
