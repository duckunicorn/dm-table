// Whole-campaign backup: one .zip with the campaign's notes, handouts, scenes, random sounds, run sheets,
// Spotify pins, look, and optionally the sounds added on this device and the recordings.
// Restoring adds it as a new campaign or replaces the original, then reloads the page.
{
  const { esc, $, store } = TT;
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 3000); };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const mb = b => b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(b > 104857600 ? 0 : 1) + ' MB';
  const safe = s => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'campaign';
  const FORMAT = 'dm-table-backup', VERSION = 1;

  // ---------- the app's browser databases (opened with the same versions and stores the app uses) ----------
  const DBS = {
    notes: { name: 'dm-table-notes', v: 1, stores: { notes: 'id' } },
    handouts: { name: 'dm-table-handouts', v: 1, stores: { handouts: 'id' } },
    sounds: { name: 'dm-table', v: 1, stores: { sounds: 'id' } },
    rec: { name: 'dm-table-rec', v: 2, stores: { sessions: 'id', chunks: 'k', kv: 'k' } },
  };
  const open = d => new Promise((res, rej) => {
    const r = indexedDB.open(d.name, d.v);
    r.onupgradeneeded = () => { for (const [s, k] of Object.entries(d.stores)) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: k }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('database busy'));
  });
  const q = (db, st, mode, fn) => new Promise((res, rej) => { const x = fn(db.transaction(st, mode).objectStore(st)); x.onsuccess = () => res(x.result); x.onerror = () => rej(x.error); });
  const getAll = (db, st, range) => q(db, st, 'readonly', s => s.getAll(range));
  const put = (db, st, v) => q(db, st, 'readwrite', s => s.put(v));
  const del = (db, st, k) => q(db, st, 'readwrite', s => s.delete(k));
  const range = t => IDBKeyRange.bound(t + ':', t + ':\uffff');
  const extOf = type => ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/flac': 'flac' }[String(type).split(';')[0]] || 'bin');

  // Settings kept per campaign end in ".<campaign id>" (scenes, random sounds, run sheets, Spotify pins, look, last note)
  const keysOf = id => { const out = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('tt.') && k.endsWith('.' + id) && !k.startsWith('tt.lastBackup.')) out[k.slice(0, -id.length - 1)] = store.get(k, null); } return out; };

  // ---------- gathering ----------
  async function gather(id, { sounds, recs }) {
    const [nd, hd, sd, rd] = await Promise.all([open(DBS.notes), open(DBS.handouts), open(DBS.sounds), open(DBS.rec)]);
    try {
      const notes = (await getAll(nd, 'notes')).filter(n => n.campaign === id);
      const handouts = (await getAll(hd, 'handouts')).filter(h => h.campaign === id);
      const keys = keysOf(id);
      // sounds used by this campaign's scenes and random sounds, or every sound added on this device
      const used = new Set();
      for (const sc of keys['tt.scenes'] || []) { if (sc.music?.id) used.add(sc.music.id); (sc.ambience || []).forEach(a => used.add(a.id)); (sc.cues || []).forEach(c => used.add(c)); }
      for (const c of keys['tt.cues'] || []) used.add(c.sfx);
      const allSounds = await getAll(sd, 'sounds');
      const soundList = allSounds.filter(x => sounds === 'all' || (sounds === 'used' && used.has(x.id)));
      const sessions = recs ? (await getAll(rd, 'sessions')).filter(s => s.campaign === id) : [];
      const allSessions = (await getAll(rd, 'sessions')).filter(s => s.campaign === id);
      const recBytes = allSessions.reduce((a, s) => a + s.tracks.reduce((b, t) => b + (t.browser === false ? 0 : t.bytes || 0), 0), 0);
      return { notes, handouts, keys, soundList, allSounds, used, sessions, allSessions, recBytes, rd };
    } finally { nd.close(); hd.close(); sd.close(); }
  }

  // ---------- backing up ----------
  let bakId = null;
  async function openBackup(id) {
    bakId = id;
    const c = TT.campaigns.list().find(x => x.id === id); if (!c) return;
    $('#bakName').textContent = c.name;
    $('#bakInfo').textContent = 'Counting…';
    $('#bakDlg').hidden = false; document.body.classList.add('dlg-open');
    const g = await gather(id, { sounds: 'none', recs: false });
    g.rd.close();
    const usedSounds = g.allSounds.filter(x => g.used.has(x.id));
    const sz = l => l.reduce((a, x) => a + (x.size || x.blob?.size || 0), 0);
    const runs = g.keys['tt.runs']?.sheets?.length || 0;
    $('#bakInfo').innerHTML = `${g.notes.length} notes, ${g.handouts.length} handouts (${mb(sz(g.handouts.map(h => h.blob)))}), ${(g.keys['tt.scenes'] || []).length} scenes, ${(g.keys['tt.cues'] || []).length} random sounds, ${runs} run sheet${runs === 1 ? '' : 's'}, and the campaign’s look.`;
    $('#bakSndUsedLbl').textContent = `Only sounds this campaign’s scenes use (${usedSounds.length}, ${mb(sz(usedSounds))})`;
    $('#bakSndAllLbl').textContent = `Every sound added on this device (${g.allSounds.length}, ${mb(sz(g.allSounds))})`;
    $('#bakSndUsed').checked = true;
    $('#bakRec').checked = false;
    $('#bakRecLbl').textContent = g.allSessions.length ? `Include ${g.allSessions.length} recording${g.allSessions.length === 1 ? '' : 's'} (${mb(g.recBytes)})` : 'No recordings in this campaign';
    $('#bakRec').disabled = !g.allSessions.length;
    $('#bakLast').textContent = lastText(id);
  }
  function lastText(id) {
    const t = store.get('tt.lastBackup.' + id, null);
    if (!t) return 'Never backed up.';
    const d = Math.floor((Date.now() - t) / 86400000);
    return `Last backed up ${d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'}.`;
  }
  async function makeBackup() {
    const id = bakId, c = TT.campaigns.list().find(x => x.id === id); if (!c) return;
    const sounds = $('#bakSndNone').checked ? 'none' : $('#bakSndAll').checked ? 'all' : 'used';
    const btn = $('#bakGo'); btn.disabled = true; const old = btn.textContent; btn.textContent = 'Packing…';
    try {
      const JSZip = await TT.loadLib('JSZip');
      const g = await gather(id, { sounds, recs: $('#bakRec').checked });
      const z = new JSZip();
      const man = { format: FORMAT, version: VERSION, exported: new Date().toISOString(), campaign: { id: c.id, name: c.name, kind: c.kind, created: c.created }, keys: g.keys,
        notes: g.notes, handouts: [], sounds: [], sessions: [] };
      for (const h of g.handouts) { const f = `handouts/${h.id}.${extOf(h.blob?.type)}`; z.file(f, h.blob); const { blob, ...meta } = h; man.handouts.push({ ...meta, file: f, type: h.blob?.type || '' }); }
      for (const s of g.soundList) { const f = `sounds/${encodeURIComponent(s.id)}.${extOf(s.blob?.type)}`; z.file(f, s.blob); const { blob, ...meta } = s; man.sounds.push({ ...meta, file: f, type: s.blob?.type || '' }); }
      let total = 0;
      for (const s of g.sessions) {
        const files = [];
        const ids = [...s.tracks.filter(t => t.browser !== false).map(t => t.id), ...(s.tx?.chunks || []).map(x => 'tx-' + x.id)];
        for (const tid of ids) for (const ch of await getAll(g.rd, 'chunks', range(tid))) { const f = `recordings/${encodeURIComponent(ch.k)}`; z.file(f, ch.blob); files.push({ k: ch.k, track: ch.track, seq: ch.seq, file: f }); total += ch.blob.size; }
        man.sessions.push({ session: s, chunks: files });
        if (total > 1.6 * 1073741824) throw new Error('the recordings are too big for one backup file. Untick recordings and save them to a folder from the Recording tab instead');
      }
      g.rd.close();
      z.file('dm-table-backup.json', JSON.stringify(man));
      z.file('README.txt', `Backup of “${c.name}” from DM Table, made ${new Date().toLocaleString()}.\nTo restore it, open DM Table, go to Campaigns & one-shots → Restore a backup, and pick this file.\n`);
      const blob = await z.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = `${safe(c.name)} backup ${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      store.set('tt.lastBackup.' + id, Date.now());
      closeBak();
      toast(`Backup downloaded (${mb(blob.size)})`);
    } catch (e) { toast('Couldn’t make the backup: ' + e.message); }
    btn.disabled = false; btn.textContent = old;
  }
  const closeBak = () => { $('#bakDlg').hidden = true; if (!document.querySelector('.gate.dlg:not([hidden])')) document.body.classList.remove('dlg-open'); };

  // ---------- restoring ----------
  let pending = null;   // { zip, man }
  async function pick(file) {
    try {
      const JSZip = await TT.loadLib('JSZip');
      const zip = await JSZip.loadAsync(file);
      const mf = zip.file('dm-table-backup.json');
      if (!mf) throw new Error('this isn’t a DM Table campaign backup');
      const man = JSON.parse(await mf.async('string'));
      if (man.format !== FORMAT || !man.campaign?.id) throw new Error('this isn’t a DM Table campaign backup');
      if (man.version > VERSION) throw new Error('this backup is from a newer version of DM Table. Reload the page and try again');
      pending = { zip, man };
      const same = TT.campaigns.list().find(x => x.id === man.campaign.id);
      const runs = man.keys?.['tt.runs']?.sheets?.length || 0;
      $('#resInfo').innerHTML = `<b>${esc(man.campaign.name)}</b>, backed up ${esc(new Date(man.exported).toLocaleString())}: ${man.notes.length} notes, ${man.handouts.length} handouts, ${(man.keys?.['tt.scenes'] || []).length} scenes, ${runs} run sheet${runs === 1 ? '' : 's'}, ${man.sounds.length} sounds, ${man.sessions.length} recordings.`;
      $('#resReplace').hidden = !same;
      $('#resReplace').textContent = same ? `Replace “${same.name}”` : '';
      $('#resNote').textContent = same ? `“${same.name}” is already here. Replacing it deletes its current notes, handouts, scenes, run sheets and recordings first.` : '';
      $('#resDlg').hidden = false; document.body.classList.add('dlg-open');
    } catch (e) { toast('Couldn’t read that file: ' + e.message); }
  }
  async function restore(replace) {
    const { zip, man } = pending || {}; if (!man) return;
    const btns = [$('#resNew'), $('#resReplace')]; btns.forEach(b => { b.disabled = true; });
    $('#resNote').textContent = 'Restoring…';
    const [nd, hd, sd, rd] = await Promise.all([open(DBS.notes), open(DBS.handouts), open(DBS.sounds), open(DBS.rec)]);
    try {
      const old = man.campaign.id;
      const list = TT.campaigns.list();
      let id = old, suffix = '';
      if (replace) {
        // clear the campaign being replaced
        for (const n of (await getAll(nd, 'notes')).filter(n => n.campaign === id)) await del(nd, 'notes', n.id);
        for (const h of (await getAll(hd, 'handouts')).filter(h => h.campaign === id)) await del(hd, 'handouts', h.id);
        for (const s of (await getAll(rd, 'sessions')).filter(s => s.campaign === id)) {
          for (const t of s.tracks) await q(rd, 'chunks', 'readwrite', st => st.delete(range(t.id)));
          for (const x of s.tx?.chunks || []) await q(rd, 'chunks', 'readwrite', st => st.delete(range('tx-' + x.id)));
          await del(rd, 'sessions', s.id);
        }
        for (const k of Object.keys(keysOf(id))) store.del(k + '.' + id);
        store.set('tt.campaigns', list.map(c => c.id === id ? { ...c, name: man.campaign.name, kind: man.campaign.kind } : c));
      } else {
        id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        suffix = '-' + Math.random().toString(36).slice(2, 6);
        let name = man.campaign.name;
        if (list.some(c => c.name === name)) name = (name + ' (restored)').slice(0, 60);
        store.set('tt.campaigns', [...list, { id, name, kind: man.campaign.kind === 'oneshot' ? 'oneshot' : 'campaign', created: Date.now() }]);
      }
      const reId = x => replace ? x : x + suffix;
      // notes and handouts get fresh ids when added as a copy, so both copies can live side by side
      const noteIds = new Map();
      for (const n of man.notes) { const nid = reId(n.id); noteIds.set(n.id, nid); await put(nd, 'notes', { ...n, id: nid, campaign: id }); }
      const hoIds = new Map();
      for (const h of man.handouts) {
        const f = zip.file(h.file); if (!f) continue;
        const blob = new Blob([await f.async('arraybuffer')], { type: h.type || 'image/jpeg' });
        const { file, type, ...meta } = h; const hid = reId(h.id); hoIds.set(h.id, hid);
        await put(hd, 'handouts', { ...meta, id: hid, campaign: id, blob });
      }
      // sounds are shared by every campaign on this device: add the ones that aren't here yet
      const have = new Set((await getAll(sd, 'sounds')).map(s => s.id));
      let added = 0;
      for (const s of man.sounds) {
        if (have.has(s.id)) continue;
        const f = zip.file(s.file); if (!f) continue;
        const { file, type, ...meta } = s;
        await put(sd, 'sounds', { ...meta, blob: new Blob([await f.async('arraybuffer')], { type: type || 'audio/mpeg' }) }); added++;
      }
      // settings: run sheets point at handouts, which may have new ids
      for (const [k, v] of Object.entries(man.keys || {})) {
        let val = v;
        if (k === 'tt.runs' && v?.sheets) val = { ...v, sheets: v.sheets.map(sh => ({ ...sh, beats: (sh.beats || []).map(b => ({ ...b, handout: b.handout ? hoIds.get(b.handout) || '' : '' })) })) };
        if (k === 'tt.curNote' && v) val = noteIds.get(v) || null;
        store.set(k + '.' + id, val);
      }
      for (const { session, chunks } of man.sessions) {
        const s = JSON.parse(JSON.stringify(session));
        s.id = reId(s.id); s.campaign = id;
        const tMap = new Map();
        s.tracks.forEach(t => { const n = reId(t.id); tMap.set(t.id, n); t.id = n; });
        (s.tx?.chunks || []).forEach(x => { tMap.set('tx-' + x.id, 'tx-' + reId(x.id)); x.id = reId(x.id); });
        if (s.notes?.noteId) s.notes.noteId = noteIds.get(s.notes.noteId) || null;
        delete s.dir;   // the folder copy belongs to the original computer
        for (const c of chunks) {
          const f = zip.file(c.file); if (!f) continue;
          const track = tMap.get(c.track) || c.track;
          await put(rd, 'chunks', { k: track + ':' + String(c.seq).padStart(7, '0'), track, seq: c.seq, blob: new Blob([await f.async('arraybuffer')]) });
        }
        await put(rd, 'sessions', s);
      }
      store.set('tt.campaign', id);
      store.set('tt.lastBackup.' + id, Date.now());
      sessionStorage.setItem('tt.restored', JSON.stringify({ name: man.campaign.name, notes: man.notes.length, handouts: man.handouts.length, sounds: added }));
      location.reload();
    } catch (e) {
      $('#resNote').textContent = 'Something went wrong: ' + e.message;
      btns.forEach(b => { b.disabled = false; });
    } finally { nd.close(); hd.close(); sd.close(); rd.close(); }
  }
  const closeRes = () => { pending = null; $('#resDlg').hidden = true; if (!document.querySelector('.gate.dlg:not([hidden])')) document.body.classList.remove('dlg-open'); };

  // ---------- controls ----------
  document.addEventListener('click', e => { const b = e.target.closest('[data-campbak]'); if (b) openBackup(b.dataset.campbak); });
  $('#bakGo').addEventListener('click', makeBackup);
  $('#bakCancel').addEventListener('click', closeBak);
  $('#resFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) pick(f); });
  $('#resNew').addEventListener('click', () => restore(false));
  $('#resReplace').addEventListener('click', () => restore(true));
  $('#resCancel').addEventListener('click', closeRes);
  $('#campBakNow')?.addEventListener('click', () => openBackup(TT.campaigns.current().id));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('#bakDlg').hidden) closeBak(); if (!$('#resDlg').hidden) closeRes(); } });

  TT.backup = { last: lastText, open: openBackup };
  const done = sessionStorage.getItem('tt.restored');
  if (done) { sessionStorage.removeItem('tt.restored'); try { const r = JSON.parse(done); setTimeout(() => toast(`Restored “${r.name}”: ${r.notes} notes, ${r.handouts} handouts${r.sounds ? ', ' + r.sounds + ' sounds' : ''}`), 600); } catch {} }
}
