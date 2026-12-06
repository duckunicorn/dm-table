// Party tab: the players' characters, read from D&D Beyond through a small relay (see relay/worker.js).
// Tracks conditions and HP changes the DM announces (by voice or by hand), checks them against each player's
// sheet, and reminds players who forget to update. Characters without D&D Beyond are tracked here directly.
{
  const { esc, $, store } = TT;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + ' s ago' : Math.round(s / 60) + ' min ago'; };

  // ---------- reading a D&D Beyond sheet ----------
  const COND = { 1: 'Blinded', 2: 'Charmed', 3: 'Deafened', 4: 'Exhaustion', 5: 'Frightened', 6: 'Grappled', 7: 'Incapacitated', 8: 'Invisible', 9: 'Paralyzed', 10: 'Petrified', 11: 'Poisoned', 12: 'Prone', 13: 'Restrained', 14: 'Stunned', 15: 'Unconscious' };
  const CONDS = Object.values(COND);
  const STAT = { 1: 'strength', 2: 'dexterity', 3: 'constitution', 4: 'intelligence', 5: 'wisdom', 6: 'charisma' };
  const DMG = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
  function parseSheet(j) {
    const d = j?.data || j;
    if (!d || !Array.isArray(d.stats)) throw new Error('not a character sheet');
    const mods = Object.values(d.modifiers || {}).flat().filter(Boolean);
    const level = (d.classes || []).reduce((a, c) => a + (c.level || 0), 0) || 1;
    const score = id => {
      const over = d.overrideStats?.find(s => s.id === id)?.value; if (over) return over;
      let v = (d.stats.find(s => s.id === id)?.value || 10) + (d.bonusStats?.find(s => s.id === id)?.value || 0);
      for (const m of mods) if (m.subType === STAT[id] + '-score') { if (m.type === 'bonus') v += m.value ?? m.fixedValue ?? 0; else if (m.type === 'set') v = Math.max(v, m.value ?? 0); }
      return Math.min(30, v);
    };
    const conMod = Math.floor((score(3) - 10) / 2);
    const perLevel = mods.filter(m => m.type === 'bonus' && m.subType === 'hit-points-per-level').reduce((a, m) => a + (m.value ?? m.fixedValue ?? 0), 0);
    const max = d.overrideHitPoints || Math.max(1, (d.baseHitPoints || 0) + (d.bonusHitPoints || 0) + (conMod + perLevel) * level);
    const set = type => [...new Set(mods.filter(m => m.type === type && DMG.includes(m.subType)).map(m => m.subType))];
    return {
      name: d.name || 'Unnamed',
      cls: (d.classes || []).map(c => `${c.definition?.name || ''} ${c.level}${c.subclassDefinition?.name ? ' (' + c.subclassDefinition.name + ')' : ''}`).join(' / '),
      race: d.race?.fullName || '', level,
      max, hp: Math.max(0, max - (d.removedHitPoints || 0)), temp: d.temporaryHitPoints || 0,
      conds: (d.conditions || []).map(c => ({ name: COND[c.id] || 'Condition ' + c.id, level: c.level || null })),
      resist: set('resistance'), immune: set('immunity'), vuln: set('vulnerability'),
      langs: [...new Set(mods.filter(m => m.type === 'language').map(m => m.friendlySubtypeName).filter(Boolean))],
      death: d.deathSaves || null,
      avatar: d.decorations?.avatarUrl || null,
      url: d.readonlyUrl || `https://www.dndbeyond.com/characters/${d.id}`,
      modified: d.dateModified || null,
    };
  }

  // ---------- data ----------
  // char: { key, ddb (id or null), nick, aliases, player, sheet (parsed), fetched, err, own: { hp, max, temp } (no D&D Beyond),
  //         conds: [{ name, level, at }] (tracked here), checks: [check] }
  const key = () => 'tt.party.' + TT.campaigns.current().id;
  let party = [];
  const load = () => { party = store.get(key(), []); party.forEach(c => { c.conds ||= []; c.checks ||= []; }); };
  const save = () => store.set(key(), party.map(({ busy, ...c }) => c));
  const DEFAULT_RELAY = 'https://dm-table-relay.jrqbuque.workers.dev';   // this site's own relay; others can set theirs below
  const relay = () => String(store.get('tt.ddbRelay', '') || DEFAULT_RELAY).replace(/\/+$/, '');
  const byKey = k => party.find(c => c.key === k);
  const nameOf = c => c.nick || c.sheet?.name || c.own?.name || 'Character';
  const firstName = c => nameOf(c).replace(/^Copy of\s+/i, '').split(/\s+/)[0];
  const aliasesOf = c => [...new Set([nameOf(c), firstName(c), ...String(c.aliases || '').split(',').map(s => s.trim()).filter(Boolean)])];
  const hpOf = c => c.ddb ? (c.sheet ? { hp: c.sheet.hp, max: c.sheet.max, temp: c.sheet.temp } : null) : c.own;

  // ---------- fetching ----------
  async function fetchSheet(c) {
    if (!c.ddb || c.busy) return;
    const r = relay();
    if (!r) { c.err = 'Set up the D&D Beyond connection first (at the bottom of the Party panel).'; render(); return; }
    c.busy = true;
    try {
      const res = await fetch(`${r}/character/${c.ddb}`, { cache: 'no-store' });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error(res.status === 403 || res.status === 404 || /private|not found/i.test(j?.message || '') ? 'This character is private. Ask the player to set Character Privacy to Public on D&D Beyond.' : (j?.message || 'HTTP ' + res.status));
      const before = c.sheet;
      c.sheet = parseSheet(j); c.fetched = Date.now(); c.err = null;
      if (before && (before.hp !== c.sheet.hp || before.temp !== c.sheet.temp)) c.changedAt = Date.now();
      verify(c);
    } catch (e) { c.err = e.message === 'Failed to fetch' ? 'Couldn’t reach the relay. Check its address.' : e.message; }
    c.busy = false;
    save(); render(); sendStatus(c);
  }
  // Refresh sheets: often while a change is waiting to be checked, otherwise every 20 seconds while the tab is open.
  setInterval(() => {
    if (!relay() || document.hidden) return;
    const now = Date.now();
    for (const c of party) {
      if (!c.ddb) continue;
      const waiting = c.checks.some(k => k.state === 'wait' || k.state === 'off');
      const every = waiting ? 6000 : 20000;
      if (now - (c.fetched || 0) > every && (waiting || document.body.dataset.tab === 'party' || TT.voice?.on?.())) fetchSheet(c);
    }
  }, 2000);

  // ---------- HP changes: what the DM announced vs. what the sheet says ----------
  // check: { id, op: 'damage'|'heal'|'temp', amount (after defenses), raw, type, note, expect: { hp, temp }, from: { hp, temp }, at, state: 'wait'|'ok'|'off'|'done', reminded }
  function defend(c, amount, type, half) {
    let n = Math.max(0, Math.round(Number(amount) || 0));
    if (half) n = Math.floor(n / 2);
    const s = c.sheet; let note = half ? 'half damage' : '';
    if (s && type) {
      if (s.immune.includes(type)) { note = `immune to ${type}`; n = 0; }
      else if (s.resist.includes(type)) { note = `resistant to ${type}`; n = Math.floor(n / 2); }
      else if (s.vuln.includes(type)) { note = `vulnerable to ${type}`; n *= 2; }
    }
    return { n, note };
  }
  function baseline(c) {
    // the latest expected values, so several announcements in a row add up
    const open = c.checks.filter(k => k.state !== 'done');
    const last = open[open.length - 1];
    const h = hpOf(c);
    return last ? { ...last.expect, max: h?.max ?? 0 } : h;
  }
  function changeHP(c, op, amount, type, half) {
    const b = baseline(c); if (!b) return null;
    let expect, n, note = '';
    if (op === 'damage') {
      ({ n, note } = defend(c, amount, type, half));
      const fromTemp = Math.min(b.temp || 0, n);
      expect = { hp: Math.max(0, b.hp - (n - fromTemp)), temp: (b.temp || 0) - fromTemp };
    } else if (op === 'heal') {
      n = Math.max(0, Math.round(Number(amount) || 0));
      expect = { hp: Math.min(b.max, b.hp + n), temp: b.temp || 0 };
    } else {
      n = Math.max(0, Math.round(Number(amount) || 0));
      expect = { hp: b.hp, temp: Math.max(b.temp || 0, n) };   // temporary HP don't stack: keep the higher
      if ((b.temp || 0) >= n) note = 'already had as many temporary HP';
    }
    if (!c.ddb) {   // no sheet to check: track it here
      c.own.hp = expect.hp; c.own.temp = expect.temp;
      save(); render(); sendStatus(c);
      return { n, note, expect, local: true };
    }
    const k = { id: uid(), op, amount: n, raw: Number(amount) || 0, type: type || '', note, expect, from: { hp: b.hp, temp: b.temp || 0 }, at: Date.now(), state: 'wait', reminded: false };
    c.checks.push(k);
    c.checks = c.checks.slice(-12);
    save(); render(); sendStatus(c);
    setTimeout(() => fetchSheet(c), 4000);
    return { n, note, expect, check: k.id };
  }
  function verify(c) {
    const s = c.sheet; if (!s) return;
    const open = c.checks.filter(k => k.state === 'wait' || k.state === 'off');
    if (!open.length) return;
    const last = open[open.length - 1];
    if (s.hp === last.expect.hp && s.temp === last.expect.temp) {
      open.forEach(k => { k.state = 'done'; });
      log(`✓ ${firstName(c)}’s sheet is right: ${s.hp}/${s.max}${s.temp ? ' +' + s.temp + ' temp' : ''}`);
      return;
    }
    // a player may update for one hit at a time; any matching earlier step counts as progress
    for (const k of open) if (s.hp === k.expect.hp && s.temp === k.expect.temp) { open.filter(x => x.at <= k.at).forEach(x => { x.state = 'done'; }); }
    const still = c.checks.filter(k => k.state === 'wait' || k.state === 'off');
    if (!still.length) return;
    const newest = still[still.length - 1];
    const quiet = Date.now() - Math.max(newest.at, c.changedAt || 0);
    const changed = c.changedAt && c.changedAt > newest.at;
    if (quiet > 60000 || (changed && quiet > 30000)) {
      still.forEach(k => { k.state = 'off'; });
      if (!newest.reminded && $('#ptyRemind').checked) remind(c, still, changed);
    }
  }
  function describe(k) {
    const verb = k.op === 'damage' ? `take ${k.amount}${k.type ? ' ' + k.type : ''} damage` : k.op === 'heal' ? `regain ${k.amount} HP` : `gain ${k.amount} temporary HP`;
    return verb + (k.note ? ` (${k.note}${k.amount !== k.raw && k.op === 'damage' ? ', from ' + k.raw : ''})` : '');
  }
  function remind(c, ks, changed) {
    const s = c.sheet, last = ks[ks.length - 1];
    const what = ks.map(describe).join(', then ');
    const text = `The DM said you ${what}. Your D&D Beyond sheet shows ${s.hp}/${s.max} HP${s.temp ? ' and ' + s.temp + ' temporary HP' : ''}, but it should be ${last.expect.hp}/${s.max} HP${last.expect.temp ? ' and ' + last.expect.temp + ' temporary HP' : ''}.${changed ? ' (It changed, but not to the right number.)' : ''}`;
    ks.forEach(k => { k.reminded = true; });
    const pl = playerOf(c);
    if (pl) { TT.dm.send(pl, { t: 'remind', id: last.id, text }); log(`🔔 Reminded ${firstName(c)} to update their HP`); }
    else log(`⚠ ${firstName(c)}’s sheet doesn’t match (no linked player to remind)`);
    save(); render();
  }
  function acceptSheet(c) {   // the DM says the sheet is right after all
    c.checks.forEach(k => { if (k.state !== 'done') k.state = 'done'; });
    save(); render();
  }

  // ---------- conditions ----------
  function condName(x) { const n = String(x || '').trim().toLowerCase(); return CONDS.find(c => c.toLowerCase() === n) || CONDS.find(c => c.toLowerCase().startsWith(n.slice(0, 5))) || null; }
  function setCond(c, name, on, level) {
    const n = condName(name); if (!n) return null;
    const had = c.conds.find(x => x.name === n);
    if (on) {
      if (had && (n !== 'Exhaustion' || had.level === level)) return { changed: false };
      const prev = had ? { ...had } : null;
      c.conds = c.conds.filter(x => x.name !== n).concat({ name: n, level: n === 'Exhaustion' ? Math.max(1, Math.min(6, Number(level) || (had?.level || 0) + 1)) : null, at: Date.now() });
      save(); render(); sendStatus(c);
      return { changed: true, prev };
    }
    if (!had) return { changed: false, onSheet: !!c.sheet?.conds.some(x => x.name === n) };
    c.conds = c.conds.filter(x => x.name !== n);
    save(); render(); sendStatus(c);
    return { changed: true, prev: had, onSheet: !!c.sheet?.conds.some(x => x.name === n) };
  }

  // ---------- players ----------
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  function playerOf(c) {
    const ps = TT.dm.players();
    if (c.player) return ps.find(p => norm(p.name) === norm(c.player)) || null;
    return ps.find(p => aliasesOf(c).some(a => norm(a) === norm(p.name))) || null;   // a player who joined with the character's name
  }
  function sendStatus(c) {
    const pl = playerOf(c); if (!pl) return;
    const h = hpOf(c);
    const conds = [...c.conds.map(x => x.name + (x.level ? ' ' + x.level : '')), ...(c.sheet?.conds || []).filter(x => !c.conds.some(y => y.name === x.name)).map(x => x.name + (x.level ? ' ' + x.level : ''))];
    TT.dm.send(pl, { t: 'me', name: nameOf(c), hp: h?.hp ?? null, max: h?.max ?? null, temp: h?.temp ?? 0, conds });
  }
  TT.dm.on('join', () => setTimeout(() => { party.forEach(sendStatus); render(); }, 800));
  TT.dm.on('leave', () => render());

  // ---------- applying commands (from voice, the typed box, or buttons) ----------
  // cmd: { op: condition_add|condition_remove|damage|heal|temp_hp, targets: [keys], condition, level, amount, damage_type, half }
  // returns [{ text, undo }]
  function apply(cmd) {
    const out = [];
    for (const k of cmd.targets || []) {
      const c = byKey(k); if (!c) continue;
      const who = firstName(c);
      if (cmd.op === 'condition_add' || cmd.op === 'condition_remove') {
        const on = cmd.op === 'condition_add';
        const r = setCond(c, cmd.condition, on, cmd.level);
        if (!r) continue;
        const n = condName(cmd.condition);
        if (!r.changed) { out.push({ text: on ? `${who} is already ${n}` : `${who} wasn’t ${n} here${r.onSheet ? ' (it’s on their D&D Beyond sheet)' : ''}`, undo: null }); continue; }
        out.push({
          text: on ? `${who} is ${n}${cmd.level && n === 'Exhaustion' ? ' (level ' + c.conds.find(x => x.name === n).level + ')' : ''}` : `${who} is no longer ${n}${r.onSheet ? ' (still on their D&D Beyond sheet)' : ''}`,
          undo: () => { c.conds = c.conds.filter(x => x.name !== n); if (r.prev) c.conds.push(r.prev); save(); render(); sendStatus(c); },
        });
      } else if (cmd.op === 'damage' || cmd.op === 'heal' || cmd.op === 'temp_hp' || cmd.op === 'set_hp') {
        let op = cmd.op === 'temp_hp' ? 'temp' : cmd.op, amount = Math.round(Number(cmd.amount) || 0);
        const type = DMG.includes(String(cmd.damage_type || '').toLowerCase()) ? cmd.damage_type.toLowerCase() : '';
        const b = baseline(c);
        if (!b) { out.push({ text: `${who}: no HP yet (sheet not loaded)`, undo: null }); continue; }
        // "heal to full" and "you're at 30 HP" become an ordinary heal or damage of the difference
        if (op === 'heal' && cmd.to_full) amount = b.max - b.hp;
        else if (op === 'set_hp') {
          const want = Math.max(0, Math.min(b.max, amount));
          if (want === b.hp) { out.push({ text: `${who} is already at ${b.hp} HP`, undo: null }); continue; }
          op = want > b.hp ? 'heal' : 'damage'; amount = Math.abs(want - b.hp);
          if (op === 'damage' && b.temp) amount += b.temp;   // setting HP means temporary HP are gone too
        }
        if (op === 'heal' && amount <= 0 && cmd.to_full) { out.push({ text: `${who} is already at full HP (${b.hp}/${b.max})`, undo: null }); continue; }
        if (amount <= 0) { out.push({ text: `${who}: didn’t catch an amount, nothing changed`, undo: null }); continue; }
        const before = c.ddb ? null : { ...c.own };
        const r = changeHP(c, op, amount, cmd.op === 'set_hp' ? '' : type, cmd.op === 'set_hp' ? false : cmd.half);
        if (!r) { out.push({ text: `${who}: no HP yet (sheet not loaded)`, undo: null }); continue; }
        const txt = cmd.op === 'set_hp' ? `${who} is set to ${r.expect.hp} HP` : cmd.to_full && op === 'heal' ? `${who} heals ${r.n} → ${r.expect.hp} HP (full)` : op === 'damage' ? `${who} takes ${r.n}${type ? ' ' + type : ''} damage${r.note ? ' (' + r.note + ')' : ''} → ${r.expect.hp} HP` : op === 'heal' ? `${who} heals ${r.n} → ${r.expect.hp} HP` : `${who} gets ${r.n} temp HP`;
        out.push({
          text: txt,
          undo: () => {
            if (!c.ddb) { Object.assign(c.own, before); }
            else {
              const ch = c.checks.find(x => x.id === r.check);
              if (ch && ch.state !== 'done') c.checks = c.checks.filter(x => x !== ch);
              else if (ch) {   // the player already applied it: ask them to put it back
                const back = op === 'damage' ? changeHP(c, 'heal', ch.from.hp - ch.expect.hp) : op === 'heal' ? changeHP(c, 'damage', ch.expect.hp - ch.from.hp) : null;
                const pl = playerOf(c); if (back && pl) TT.dm.send(pl, { t: 'remind', id: uid(), text: `Never mind: the DM took that back. Put your HP back to ${ch.from.hp}${ch.from.temp ? ' (and ' + ch.from.temp + ' temporary HP)' : ''}.` });
              }
            }
            save(); render(); sendStatus(c);
          },
        });
      }
    }
    if (out.length && TT.rec?.active?.()) TT.rec.log('sys', out.map(o => o.text).join('; '));
    return out;
  }
  // Names the voice parser can use: everyone at the table, with nicknames.
  function roster() {
    return party.map(c => {
      const h = hpOf(c);
      return { key: c.key, name: nameOf(c), aliases: aliasesOf(c), player: playerOf(c)?.name || c.player || '', hp: h?.hp ?? null, max: h?.max ?? null, temp: h?.temp ?? 0,
        conditions: [...new Set([...c.conds.map(x => x.name), ...(c.sheet?.conds || []).map(x => x.name)])], resist: c.sheet?.resist || [], immune: c.sheet?.immune || [] };
    });
  }
  function resolve(name) {
    const n = norm(name); if (!n) return null;
    return party.find(c => aliasesOf(c).some(a => norm(a) === n))?.key
      || party.find(c => aliasesOf(c).some(a => norm(a).startsWith(n) || n.startsWith(norm(a)) && norm(a).length >= 3))?.key
      || party.find(c => norm(playerOf(c)?.name || c.player) === n)?.key || null;
  }

  // ---------- log (shared with voice) ----------
  const logEl = () => $('#ptyLog');
  function log(text) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="muted small">${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> ${esc(text)}`;
    logEl().prepend(li);
    while (logEl().children.length > 60) logEl().lastChild.remove();
  }

  // ---------- rendering ----------
  function render() {
    $('#ptyRelayState').innerHTML = relay() ? `Using <code>${esc(relay().replace(/^https?:\/\//, ''))}</code>` : '<span class="warn">Not set up yet.</span> D&D Beyond characters need it; characters added by hand work without it.';
    const ps = TT.dm.players();
    $('#ptyList').innerHTML = party.map(c => {
      const h = hpOf(c), s = c.sheet;
      const pl = playerOf(c);
      const pct = h?.max ? Math.max(0, Math.min(100, h.hp / h.max * 100)) : 0;
      const tempPct = h?.max && h.temp ? Math.min(100 - pct, h.temp / h.max * 100) : 0;
      const sheetConds = (s?.conds || []).filter(x => !c.conds.some(y => y.name === x.name));
      const open = c.checks.filter(k => k.state === 'wait' || k.state === 'off');
      const last = open[open.length - 1];
      const check = last ? (last.state === 'wait'
        ? `<div class="pty-check wait">⏳ Waiting for the sheet: should be ${last.expect.hp}/${s?.max ?? '?'}${last.expect.temp ? ' +' + last.expect.temp + ' temp' : ''} (${esc(open.map(describe).join(', then '))})</div>`
        : `<div class="pty-check off">⚠ Sheet shows ${s?.hp}/${s?.max}${s?.temp ? ' +' + s.temp : ''}, expected ${last.expect.hp}${last.expect.temp ? ' +' + last.expect.temp : ''}. ${last.reminded ? 'Player reminded.' : ''} <button class="small ghost" data-pacc="${esc(c.key)}">Sheet is right</button> <button class="small ghost" data-prem="${esc(c.key)}">Remind again</button></div>`) : '';
      return `<article class="pty-card${h && h.hp === 0 ? ' down' : ''}" data-pk="${esc(c.key)}">
        <div class="pty-head">
          <div class="pty-av">${s?.avatar ? `<img src="${esc(s.avatar)}" alt="">` : esc(nameOf(c).replace(/^Copy of\s+/i, '').slice(0, 1))}</div>
          <div class="pty-id"><b>${esc(nameOf(c))}</b><span class="muted small">${esc([s?.cls || (c.ddb ? '' : 'Tracked here'), s?.race].filter(Boolean).join(' · '))}</span></div>
          <div class="pty-acts">${c.ddb ? `<a class="small" href="${esc(s?.url || 'https://www.dndbeyond.com/characters/' + c.ddb)}" target="_blank" rel="noopener">Sheet ↗</a><button class="icon ghost small" data-pref="${esc(c.key)}" title="Refresh now" aria-label="Refresh">↻</button>` : ''}<button class="icon ghost small" data-pdel="${esc(c.key)}" title="Remove from the party" aria-label="Remove">✕</button></div>
        </div>
        ${c.err ? `<div class="err small">${esc(c.err)}</div>` : ''}
        ${h ? `<div class="pty-hp" title="${h.hp} of ${h.max} HP${h.temp ? ', ' + h.temp + ' temporary' : ''}"><i style="width:${pct.toFixed(1)}%"></i>${tempPct ? `<i class="temp" style="width:${tempPct.toFixed(1)}%"></i>` : ''}<span>${h.hp}/${h.max}${h.temp ? ` <span class="small">+${h.temp} temp</span>` : ''}</span></div>` : '<div class="muted small">Loading sheet…</div>'}
        ${h && h.hp === 0 && s?.death ? `<div class="small">Death saves: ${'✔'.repeat(s.death.successCount || 0)}${'✖'.repeat(s.death.failCount || 0) || ''}${s.death.isStabilized ? ' · stable' : ''}</div>` : ''}
        ${check}
        <div class="pty-conds">${c.conds.map(x => `<button class="chip cond" data-pcrm="${esc(c.key)}|${esc(x.name)}" title="Tracked here. Click to remove.">${esc(x.name)}${x.level ? ' ' + x.level : ''} ✕</button>`).join('')}${sheetConds.map(x => `<span class="chip cond sheet" title="Set on their D&D Beyond sheet">${esc(x.name)}${x.level ? ' ' + x.level : ''} ⓓ</span>`).join('')}
          <select class="small pty-addc" data-pcadd="${esc(c.key)}" aria-label="Add a condition to ${esc(nameOf(c))}"><option value="">+ condition</option>${CONDS.map(n => `<option>${n}</option>`).join('')}</select></div>
        <form class="pty-quick" data-pq="${esc(c.key)}"><input type="text" inputmode="text" placeholder="12 fire" aria-label="Amount and damage type for ${esc(nameOf(c))}" maxlength="24"><button class="small" data-qop="damage">Damage</button><button class="small" data-qop="heal">Heal</button><button class="small" data-qop="temp_hp">Temp</button></form>
        <div class="pty-meta small muted">
          <label>Player <select data-pplay="${esc(c.key)}"><option value="">${pl && !c.player ? esc(pl.name) + ' (auto)' : 'Not linked'}</option>${ps.map(p => `<option${norm(c.player) === norm(p.name) ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}${c.player && !ps.some(p => norm(p.name) === norm(c.player)) ? `<option selected>${esc(c.player)}</option>` : ''}</select></label>
          <label>Also called <input type="text" data-palias="${esc(c.key)}" value="${esc(c.aliases || '')}" placeholder="${esc(firstName(c))}, nicknames" maxlength="80"></label>
          ${s ? `<span>Speaks ${esc(s.langs.join(', ') || '—')}</span>` : ''}
          ${s && (s.resist.length || s.immune.length || s.vuln.length) ? `<span>${[s.resist.length && 'Resists ' + s.resist.join(', '), s.immune.length && 'Immune to ' + s.immune.join(', '), s.vuln.length && 'Vulnerable to ' + s.vuln.join(', ')].filter(Boolean).map(esc).join(' · ')}</span>` : ''}
          ${c.fetched ? `<span>Sheet read ${ago(c.fetched)}</span>` : ''}
        </div>
      </article>`;
    }).join('') || '<div class="empty">No characters yet. Paste a D&amp;D Beyond character link above, or add one by hand.</div>';
  }
  setInterval(() => { if (document.body.dataset.tab === 'party' && !document.activeElement?.closest?.('#ptyList')) render(); }, 5000);

  // ---------- adding characters ----------
  async function addDdb(text) {
    const id = (String(text).match(/characters\/(\d{4,12})/) || String(text).match(/^\s*(\d{4,12})\s*$/) || [])[1];
    if (!id) { toast('Paste a D&D Beyond character link, like dndbeyond.com/characters/123456789'); return; }
    if (party.some(c => c.ddb === id)) { toast('That character is already in the party.'); return; }
    const c = { key: uid(), ddb: id, nick: '', aliases: '', player: '', sheet: null, conds: [], checks: [] };
    party.push(c); save(); render();
    await fetchSheet(c);
    if (c.sheet) toast(`Added ${c.sheet.name}`);
  }
  function addOwn(name, max) {
    const m = Math.max(1, Math.min(999, Number(max) || 10));
    const c = { key: uid(), ddb: null, nick: String(name).slice(0, 60), aliases: '', player: '', own: { hp: m, max: m, temp: 0 }, conds: [], checks: [] };
    party.push(c); save(); render();
  }

  // ---------- controls ----------
  $('#ptyAdd').addEventListener('submit', e => { e.preventDefault(); const v = $('#ptyAddLink').value.trim(); if (v) { addDdb(v); $('#ptyAddLink').value = ''; } });
  $('#ptyOwn').addEventListener('submit', e => { e.preventDefault(); const n = $('#ptyOwnName').value.trim(); if (!n) return; addOwn(n, $('#ptyOwnMax').value); $('#ptyOwnName').value = ''; $('#ptyOwnMax').value = ''; });
  $('#ptyRelaySave').addEventListener('click', async () => {
    let v = $('#ptyRelay').value.trim().replace(/\/+$/, '');
    if (v && !/^https:\/\//.test(v)) v = 'https://' + v;
    store.set('tt.ddbRelay', v); $('#ptyRelay').value = v;
    render();
    if (!v) return;
    try { const r = await fetch(v + '/character/0', { cache: 'no-store' }); toast(r.status === 404 || r.ok || r.status === 400 ? 'Relay reached.' : 'Relay answered with ' + r.status); party.forEach(c => { c.fetched = 0; }); }
    catch { toast('Couldn’t reach that relay. Check the address.'); }
  });
  $('#ptyRelay').value = relay();
  $('#ptyRemind').checked = store.get('tt.ptyRemind', true);
  $('#ptyRemind').addEventListener('change', e => store.set('tt.ptyRemind', e.target.checked));
  $('#ptyList').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.pref || b.dataset.pdel || b.dataset.pacc || b.dataset.prem;
    if (b.dataset.pref) { const c = byKey(k); if (c) { c.fetched = 0; fetchSheet(c); } }
    else if (b.dataset.pdel) { const c = byKey(k); if (c && confirm(`Remove ${nameOf(c)} from the party?`)) { party = party.filter(x => x !== c); save(); render(); } }
    else if (b.dataset.pacc) { const c = byKey(k); if (c) acceptSheet(c); }
    else if (b.dataset.prem) { const c = byKey(k); if (c) { const ks = c.checks.filter(x => x.state === 'off'); ks.forEach(x => { x.reminded = false; }); remind(c, ks, false); } }
    else if (b.dataset.pcrm) { const [ck, n] = b.dataset.pcrm.split('|'); const c = byKey(ck); if (c) { setCond(c, n, false); log(`${firstName(c)} is no longer ${n}`); } }
  });
  $('#ptyList').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.pcadd) { const c = byKey(t.dataset.pcadd); if (c && t.value) { setCond(c, t.value, true); log(`${firstName(c)} is ${t.value}`); } }
    else if (t.dataset.pplay != null) { const c = byKey(t.dataset.pplay); if (c) { c.player = t.value; save(); render(); sendStatus(c); } }
    else if (t.dataset.palias) { const c = byKey(t.dataset.palias); if (c) { c.aliases = t.value.slice(0, 80); save(); render(); } }
  });
  $('#ptyList').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target.closest('[data-pq]'); if (!f) return;
    const op = e.submitter?.dataset.qop || 'damage';
    const m = f.querySelector('input').value.trim().toLowerCase().match(/^(\d{1,4})\s*([a-z]*)/);
    if (!m) { toast('Type an amount, like “12” or “12 fire”.'); return; }
    const type = DMG.find(t => m[2] && t.startsWith(m[2])) || '';
    const res = apply({ op, targets: [f.dataset.pq], amount: Number(m[1]), damage_type: type });
    res.forEach(r => log(r.text));
    f.querySelector('input').value = '';
  });
  window.addEventListener('campaignchange', () => { load(); render(); });
  window.addEventListener('tabchange', e => { if (e.detail === 'party') { render(); party.forEach(c => { if (c.ddb && Date.now() - (c.fetched || 0) > 8000) fetchSheet(c); }); } });

  TT.party = { roster, resolve, apply, log, list: () => party, parseSheet, refresh: () => party.forEach(c => fetchSheet(c)), languagesOfPlayer: name => { const c = party.find(x => norm(playerOf(x)?.name || x.player) === norm(name)); return c?.sheet?.langs || null; }, CONDS, DMG };
  load(); render();
}
