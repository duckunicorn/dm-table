// Shared by the DM screen and the player page: helpers + the audio engine.
window.TT = (() => {
  const PREFIX = 'dmtable-v1-'; // peer id = PREFIX + table code
  let offset = 0;
  const now = () => Date.now() + offset;
  const setOffset = o => { offset = o; };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = s => document.querySelector(s);
  const fmt = sec => {
    if (!isFinite(sec) || sec < 0) return '–:––';
    sec = Math.floor(sec);
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  const isLocal = url => typeof url === 'string' && url.startsWith('local:');

  // Campaigns and one-shots: notes, scenes and chat are kept per campaign.
  const campaigns = {
    list() {
      let l = store.get('tt.campaigns', null);
      if (!Array.isArray(l) || !l.length) { l = [{ id: 'default', name: 'My campaign', kind: 'campaign', created: Date.now() }]; store.set('tt.campaigns', l); }
      return l;
    },
    current() {
      const l = this.list(), id = store.get('tt.campaign', null);
      return l.find(c => c.id === id) || l[0];
    },
    set(id) {
      if (!this.list().some(c => c.id === id)) return;
      store.set('tt.campaign', id);
      window.dispatchEvent(new CustomEvent('campaignchange', { detail: this.current() }));
    },
    add(name, kind) {
      const c = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: String(name || '').trim().slice(0, 60) || 'Untitled', kind: kind === 'oneshot' ? 'oneshot' : 'campaign', created: Date.now(), mode: 'online', rec: 'off' };
      store.set('tt.campaigns', [...this.list(), c]);
      return c;
    },
    update(id, patch) { store.set('tt.campaigns', this.list().map(c => c.id === id ? { ...c, ...patch } : c)); window.dispatchEvent(new CustomEvent('campaignchange', { detail: this.current() })); },
    remove(id) {
      const l = this.list().filter(c => c.id !== id);
      store.set('tt.campaigns', l.length ? l : null);
      store.del('tt.scenes.' + id);
      if (store.get('tt.campaign', null) === id || !l.length) this.set(this.list()[0].id);
    },
  };

  class Engine {
    // resolve(url) returns a playable URL, or null if the file isn't here yet.
    constructor(resolve = u => u) {
      this.resolve = resolve;
      this.ctx = null; this.out = null;
      this.music = null; this.amb = new Map(); this.buf = new Map();
      this.state = null; this.userVol = 1; this.enabled = true;
      setInterval(() => this.drift(), 4000);
    }
    get ready() { return !!this.ctx && this.ctx.state === 'running'; }

    // Must be called from a click/tap (browser autoplay rules).
    async unlock() {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
      if (!this.ctx) {
        const C = window.AudioContext || window.webkitAudioContext;
        this.ctx = new C();
        this.out = this.ctx.createGain();
        this.out.gain.value = 0;
        this.spk = this.ctx.createGain();   // speakers; the recorder taps `out` before this
        this.spk.gain.value = this.speakers === false ? 0 : 1;
        this.out.connect(this.spk);
        this.spk.connect(this.ctx.destination);
        // one bus per kind of sound, so a recording can keep them on separate tracks
        this.bus = {};
        for (const k of ['music', 'amb', 'sfx', 'live']) { this.bus[k] = this.ctx.createGain(); this.bus[k].connect(this.out); }
      }
      try { await this.ctx.resume(); } catch {}
      if (this.state) this.apply(this.state, 1.5);
      return this.ready;
    }
    setUserVol(v) { this.userVol = v; if (this.state) this.ramp(this.out, (this.state.master ?? 1) * v, 0.15); }
    setEnabled(on) { this.enabled = on; if (this.state) this.apply(this.state, 0.8); }
    // Play through the speakers or not, while still playing (so a recording can capture it).
    setSpeakers(on) { this.speakers = on; if (this.spk) this.ramp(this.spk, on ? 1 : 0, 0.3); }
    // A live copy of everything this engine plays, for recording.
    // tap() is everything; tap('music' | 'amb' | 'sfx' | 'live') is one kind of sound, before the master volume.
    tap(kind) {
      if (!this.ctx) return null;
      this.taps = this.taps || {};
      const k = kind || 'all';
      if (!this.taps[k]) { this.taps[k] = this.ctx.createMediaStreamDestination(); (kind ? this.bus[kind] : this.out).connect(this.taps[k]); }
      return this.taps[k].stream;
    }

    ramp(g, v, sec) {
      if (!this.ctx || !g) return;
      const p = g.gain, t = this.ctx.currentTime;
      p.cancelScheduledValues(t);
      p.setValueAtTime(p.value, t);
      p.linearRampToValueAtTime(Math.max(0, v), t + Math.max(0.03, sec));
    }
    node(url, loop, kind) {
      const src = this.resolve(url);
      if (!src) return null;
      const el = new Audio();
      el.preload = 'auto'; el.loop = loop; el.src = src;
      const g = this.ctx.createGain();
      g.gain.value = 0;
      this.ctx.createMediaElementSource(el).connect(g);
      g.connect(this.bus[kind] || this.out);
      return { el, g, url };
    }
    drop(n, sec) {
      if (!n) return;
      n.dead = true;
      this.ramp(n.g, 0, sec);
      setTimeout(() => {
        n.el.pause(); n.el.removeAttribute('src'); n.el.load();
        try { n.g.disconnect(); } catch {}
      }, sec * 1000 + 150);
    }
    pos(m, dur) {
      let p = ((m.pausedAt || now()) - m.startedAt) / 1000;
      if (dur && isFinite(dur) && dur > 0) p = m.loop ? p % dur : Math.min(p, dur);
      return Math.max(0, p);
    }

    apply(s, fade = 2) {
      this.state = s;
      if (!this.ctx) return;
      const on = this.enabled;
      this.ramp(this.out, (s.master ?? 1) * this.userVol, 0.2);

      const m = on ? s.music : null;
      if (!m) { if (this.music) { this.drop(this.music, fade); this.music = null; } }
      else if (!this.music || this.music.playId !== m.playId) {
        const n = this.node(m.url, m.loop, 'music');
        this.drop(this.music, fade);
        this.music = null;
        if (n) { n.playId = m.playId; this.music = n; this.sync(n, m, fade); }
      } else {
        this.music.el.loop = m.loop;
        this.sync(this.music, m, 0.4);
      }

      const want = on ? s.ambience : {};
      for (const [id, n] of this.amb) if (!want[id]) { this.drop(n, fade); this.amb.delete(id); }
      for (const a of Object.values(want)) {
        let n = this.amb.get(a.id);
        const fresh = !n;
        if (fresh) {
          n = this.node(a.url, true, 'amb');
          if (!n) continue;
          this.amb.set(a.id, n);
          // start long loops at a random spot so they don't sound canned
          n.el.addEventListener('loadedmetadata', () => {
            const d = n.el.duration;
            if (isFinite(d) && d > 8) n.el.currentTime = Math.random() * d * 0.7;
          }, { once: true });
          n.el.play().catch(() => {});
        }
        this.ramp(n.g, a.vol, fresh ? fade : 0.3);
      }
      if (this.live) this.ramp(this.live.g, on ? (this.liveVol ?? 1) : 0, 0.3);
    }
    sync(n, m, fade) {
      const go = () => {
        if (n.dead) return;
        if (m.pausedAt) {
          this.ramp(n.g, 0, 0.25);
          setTimeout(() => {
            if (this.music !== n || !this.state?.music?.pausedAt) return;
            n.el.pause();
            n.el.currentTime = this.pos(this.state.music, n.el.duration);
          }, 280);
        } else {
          const want = this.pos(m, n.el.duration);
          if (Math.abs(n.el.currentTime - want) > 1) n.el.currentTime = want;
          if (n.el.paused) n.el.play().catch(() => {});
          this.ramp(n.g, m.vol, fade);
        }
      };
      if (n.el.readyState >= 1) go(); else n.el.addEventListener('loadedmetadata', go, { once: true });
    }
    // Keep music within ~1s of the DM's timeline.
    drift() {
      const n = this.music, m = this.state?.music;
      if (!n || !m || m.pausedAt || n.dead || n.el.readyState < 2 || n.el.seeking || n.el.ended) return;
      const d = n.el.duration, want = this.pos(m, d);
      let diff = Math.abs(n.el.currentTime - want);
      if (m.loop && isFinite(d)) diff = Math.min(diff, d - diff);
      if (diff > 1.2) n.el.currentTime = want;
      if (n.el.paused) n.el.play().catch(() => {});
    }

    // Live audio the DM is sharing (a tab, the whole computer, or an audio input).
    setLive(stream, vol = 1) {
      this.clearLive();
      if (!this.ctx || !stream) return;
      const el = new Audio();
      el.muted = true; el.srcObject = stream; el.play().catch(() => {}); // Chrome needs this for remote WebRTC audio to flow into Web Audio
      const src = this.ctx.createMediaStreamSource(stream);
      const g = this.ctx.createGain();
      g.gain.value = 0;
      src.connect(g); g.connect(this.bus.live);
      this.live = { stream, el, src, g };
      this.liveVol = vol;
      this.ramp(g, this.enabled ? vol : 0, 0.5);
    }
    setLiveVol(vol) { this.liveVol = vol; if (this.live) this.ramp(this.live.g, this.enabled ? vol : 0, 0.2); }
    clearLive() {
      const l = this.live; if (!l) return;
      this.live = null;
      this.ramp(l.g, 0, 0.3);
      setTimeout(() => { try { l.src.disconnect(); l.g.disconnect(); } catch {} l.el.srcObject = null; }, 400);
    }

    load(url) {
      if (!this.buf.has(url)) {
        const src = this.resolve(url);
        if (!src) return Promise.reject(new Error('not here yet'));
        this.buf.set(url, fetch(src).then(r => r.arrayBuffer())
          .then(a => new Promise((res, rej) => this.ctx.decodeAudioData(a, res, rej))));
      }
      return this.buf.get(url);
    }
    preload(urls) { if (this.ctx) for (const u of urls) this.load(u).catch(() => this.buf.delete(u)); }
    async sfx(url, vol = 1) {
      if (!this.ready || !this.enabled) return;
      try {
        const b = await this.load(url);
        const src = this.ctx.createBufferSource();
        const g = this.ctx.createGain();
        src.buffer = b; g.gain.value = vol;
        src.connect(g); g.connect(this.bus.sfx);
        src.start();
      } catch (e) { this.buf.delete(url); }
    }
  }

  // Ask Opus for stereo, music-quality audio on live shares (WebRTC defaults to voice settings).
  const hifi = sdp => sdp.replace(/a=fmtp:(\d+) ([^\r\n]*useinbandfec=1[^\r\n]*)/g, (m, pt, p) => `a=fmtp:${pt} ${p.replace(/;?(stereo|sprop-stereo|maxaveragebitrate)=[^;]*/g, '')};stereo=1;sprop-stereo=1;maxaveragebitrate=160000`);

  // ---------- mic check: how a microphone sounds, measured on the device it's plugged into ----------
  // Phases: 'speak' (6 s of talking), 'quiet', 'tone' (a short test sweep through the speakers).
  async function micCheck(stream, { onPhase, tone = true } = {}) {
    const C = window.AudioContext || window.webkitAudioContext;
    const ctx = new C();
    try { await ctx.resume(); } catch {}
    const an = ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize), sleep = ms => new Promise(r => setTimeout(r, ms));
    const wins = []; let peak = 0, clip = 0, n = 0;
    onPhase?.('speak');
    for (const end = performance.now() + 6000; performance.now() < end; await sleep(40)) {
      an.getFloatTimeDomainData(buf);
      let sq = 0;
      for (const v of buf) { const a = Math.abs(v); if (a > peak) peak = a; if (a > 0.985) clip++; sq += v * v; }
      n += buf.length; wins.push(Math.sqrt(sq / buf.length));
    }
    const db = x => x > 0 ? 20 * Math.log10(x) : -120;
    wins.sort((a, b) => a - b);
    const pct = p => wins[Math.min(wins.length - 1, Math.floor(wins.length * p))] || 0;
    const r = { speechDb: Math.round(db(pct(0.85))), noiseDb: Math.round(db(pct(0.15))), peakDb: Math.round(db(peak)), clipping: clip / Math.max(1, n) > 0.0005, bleedDb: null };
    if (tone) {
      onPhase?.('quiet');
      await sleep(700);
      const f = new Float32Array(an.frequencyBinCount), hz = ctx.sampleRate / an.fftSize;
      const band = () => { an.getFloatFrequencyData(f); let m = -200; for (let i = Math.floor(600 / hz); i < Math.ceil(3200 / hz); i++) m = Math.max(m, f[i]); return m; };
      const med = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
      const base = []; for (let i = 0; i < 12; i++) { base.push(band()); await sleep(40); }
      onPhase?.('tone');
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 0.05); g.gain.setValueAtTime(0.18, t + 1.2); g.gain.linearRampToValueAtTime(0, t + 1.3);
      o.frequency.setValueAtTime(700, t); o.frequency.exponentialRampToValueAtTime(3000, t + 1.3);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 1.35);
      await sleep(200);
      const dur = []; for (let i = 0; i < 22; i++) { dur.push(band()); await sleep(40); }
      r.bleedDb = Math.round(med(dur) - med(base));
    }
    try { await ctx.close(); } catch {}
    const v = [];
    if (r.speechDb < -40) v.push({ k: 'quiet', msg: 'Too quiet: move closer to the mic or turn its volume up.' });
    if (r.clipping) v.push({ k: 'clip', msg: 'Distorting: turn the mic volume down a bit.' });
    if (r.noiseDb > -48) v.push({ k: 'noise', msg: 'Noisy background: a fan, room noise or hum is coming through. The gate filter can help.' });
    if (r.bleedDb != null && r.bleedDb > 12) v.push({ k: 'bleed', msg: 'Your speakers leak into your mic: use headphones.' });
    r.ok = !v.length; r.verdicts = v;
    r.summary = r.ok ? 'Sounds good' : v.map(x => x.msg.split(':')[0]).join(', ');
    return r;
  }

  return { micCheck, PREFIX, now, setOffset, esc, $, fmt, store, isLocal, campaigns, hifi, Engine };
})();
