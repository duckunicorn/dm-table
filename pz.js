// Puzzles shared by the DM screen and the player page: the rules for each kind, and how a puzzle is drawn.
// The DM's screen holds the answers and the true state; players only ever get the public view.
{
  const esc = TT.esc;
  const SETS = {
    digits: '0123456789'.split(''),
    letters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
    runes: 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃ'.split(''),
    elements: ['🔥', '💧', '🌪️', '🪨', '⚡', '❄️'],
    moon: ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'],
    colours: ['🔴', '🟠', '🟡', '🟢', '🔵', '🟣'],
  };
  const SET_NAMES = { digits: 'Numbers 0–9', letters: 'Letters A–Z', runes: 'Runes', elements: 'Elements', moon: 'Moon phases', colours: 'Colours' };
  const TYPES = { riddle: 'Riddle', lock: 'Combination lock', order: 'Put in order', lights: 'Light the runes' };
  const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(a|an|the|is|it|its)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const sing = w => w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w;
  function riddleRight(guess, answers) {
    const g = norm(guess).split(' ').map(sing).join(' ');
    return answers.some(a => { const n = norm(a).split(' ').map(sing).join(' '); return n && (g === n || (' ' + g + ' ').includes(' ' + n + ' ')); });
  }
  const shuffle = (n, rnd = Math.random) => { const a = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const press = (grid, size, i) => { const r = Math.floor(i / size), c = i % size; for (const [dr, dc] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < size && cc >= 0 && cc < size) grid[rr * size + cc] = !grid[rr * size + cc]; } };

  // ---------- state ----------
  function fresh(p) {
    if (p.type === 'riddle') return { guesses: [], solved: false };
    if (p.type === 'lock') return { pos: p.dials.map(() => 0), solved: false, tries: 0 };
    if (p.type === 'order') {
      let arr; do arr = shuffle(p.items.length); while (p.items.length > 1 && arr.every((v, i) => v === i));
      return { arr, solved: false, moves: 0 };
    }
    if (p.type === 'lights') {
      const n = p.size * p.size, grid = Array(n).fill(true);
      do { for (let k = 0; k < Math.max(3, p.scramble || 5); k++) press(grid, p.size, Math.floor(Math.random() * n)); } while (grid.every(Boolean));
      return { grid, solved: false, moves: 0 };
    }
    return { solved: false };
  }
  // a player's action; returns a short note for the DM's log, or null if nothing changed
  function act(p, st, a, who) {
    if (st.solved || !a || typeof a !== 'object') return null;
    if (p.type === 'riddle' && typeof a.guess === 'string' && a.guess.trim()) {
      const text = a.guess.trim().slice(0, 120), ok = riddleRight(text, p.answers);
      st.guesses.push({ who: String(who).slice(0, 40), text, ok }); st.guesses = st.guesses.slice(-30);
      if (ok) st.solved = true;
      return `${who} guessed “${text}”${ok ? ' ✓' : ''}`;
    }
    if (p.type === 'lock' && Number.isInteger(a.dial) && p.dials[a.dial]) {
      const n = SETS[p.dials[a.dial].set].length;
      st.pos[a.dial] = (st.pos[a.dial] + (a.dir < 0 ? n - 1 : 1)) % n;
      if (st.pos.every((v, i) => v === p.code[i])) st.solved = true;
      return st.solved ? `${who} opened the lock` : null;
    }
    if (p.type === 'order' && Number.isInteger(a.from) && Number.isInteger(a.to)) {
      const { arr } = st; if (a.from < 0 || a.to < 0 || a.from >= arr.length || a.to >= arr.length || a.from === a.to) return null;
      const [x] = arr.splice(a.from, 1); arr.splice(a.to, 0, x); st.moves++;
      if (arr.every((v, i) => v === i)) st.solved = true;
      return st.solved ? `${who} got the order right` : null;
    }
    if (p.type === 'lights' && Number.isInteger(a.cell) && a.cell >= 0 && a.cell < p.size * p.size) {
      press(st.grid, p.size, a.cell); st.moves++;
      if (st.grid.every(Boolean)) st.solved = true;
      return st.solved ? `${who} lit every rune` : null;
    }
    return null;
  }
  // what players see (never the answers)
  function view(p, st) {
    const v = { id: p.id, type: p.type, title: p.title, prompt: p.prompt || '', hints: (p.hintsShown || []).slice(-5), solved: !!st.solved, success: p.success || '' };
    if (p.type === 'riddle') v.guesses = st.guesses.slice(-10);
    if (p.type === 'lock') v.dials = p.dials.map((d, i) => ({ symbols: SETS[d.set], pos: st.pos[i], label: d.label || '' }));
    if (p.type === 'order') v.items = st.arr.map(i => p.items[i]);
    if (p.type === 'lights') { v.size = p.size; v.grid = st.grid; v.moves = st.moves; }
    return v;
  }

  // ---------- drawing (DOM) ----------
  function render(el, v, onAct, opts = {}) {
    let body = '';
    if (v.type === 'riddle') {
      body = `<ul class="pz-guesses">${v.guesses.map(g => `<li class="${g.ok ? 'ok' : ''}"><b>${esc(g.who)}</b>: ${esc(g.text)} ${g.ok ? '✓' : '✗'}</li>`).join('') || '<li class="muted small">No guesses yet.</li>'}</ul>
        ${v.solved || opts.dm ? '' : `<form class="hstack pz-guess"><input type="text" maxlength="120" placeholder="Your answer" aria-label="Your answer" style="flex:1"><button class="primary" type="submit">Answer</button></form>`}`;
    } else if (v.type === 'lock') {
      body = `<div class="pz-lock">${v.dials.map((d, i) => `<div class="pz-dial">${d.label ? `<span class="small muted">${esc(d.label)}</span>` : ''}<button class="icon" data-d="${i}" data-dir="-1" aria-label="Turn dial ${i + 1} back" ${v.solved || opts.dm ? 'disabled' : ''}>▲</button><span class="pz-sym" aria-label="Dial ${i + 1}: ${esc(d.symbols[d.pos])}">${esc(d.symbols[d.pos])}</span><button class="icon" data-d="${i}" data-dir="1" aria-label="Turn dial ${i + 1} on" ${v.solved || opts.dm ? 'disabled' : ''}>▼</button></div>`).join('')}</div>`;
    } else if (v.type === 'order') {
      body = `<ol class="pz-order">${v.items.map((it, i) => `<li><span>${esc(it)}</span><span class="hstack"><button class="icon small" data-from="${i}" data-to="${i - 1}" aria-label="Move ${esc(it)} up" ${i && !v.solved && !opts.dm ? '' : 'disabled'}>↑</button><button class="icon small" data-from="${i}" data-to="${i + 1}" aria-label="Move ${esc(it)} down" ${i < v.items.length - 1 && !v.solved && !opts.dm ? '' : 'disabled'}>↓</button></span></li>`).join('')}</ol>`;
    } else if (v.type === 'lights') {
      body = `<div class="pz-lights" style="grid-template-columns:repeat(${v.size},1fr)">${v.grid.map((on, i) => `<button class="pz-rune${on ? ' on' : ''}" data-cell="${i}" aria-label="Rune ${i + 1}, ${on ? 'lit' : 'dark'}" ${v.solved || opts.dm ? 'disabled' : ''}>${SETS.runes[i % SETS.runes.length]}</button>`).join('')}</div><p class="muted small">Touching a rune flips it and its neighbours. Light them all.</p>`;
    }
    el.innerHTML = `<div class="pz ${v.solved ? 'solved' : ''}">
      <h2 class="pz-title">${esc(v.title || TYPES[v.type])}</h2>
      ${v.prompt ? `<p class="pz-prompt">${esc(v.prompt)}</p>` : ''}
      ${body}
      ${v.hints?.length ? `<div class="pz-hints">${v.hints.map(h => `<p>💡 ${esc(h)}</p>`).join('')}</div>` : ''}
      ${v.solved ? `<div class="pz-done">✨ Solved!${v.success ? ' ' + esc(v.success) : ''}</div>` : ''}
    </div>`;
    if (opts.dm) return;
    el.querySelector('.pz-guess')?.addEventListener('submit', e => { e.preventDefault(); const i = e.target.querySelector('input'); if (i.value.trim()) { onAct({ guess: i.value.trim() }); i.value = ''; } });
    el.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', () => onAct({ dial: Number(b.dataset.d), dir: Number(b.dataset.dir) })));
    el.querySelectorAll('[data-from]').forEach(b => b.addEventListener('click', () => onAct({ from: Number(b.dataset.from), to: Number(b.dataset.to) })));
    el.querySelectorAll('[data-cell]').forEach(b => b.addEventListener('click', () => onAct({ cell: Number(b.dataset.cell) })));
  }

  TT.pz = { SETS, SET_NAMES, TYPES, fresh, act, view, render, riddleRight };
}
