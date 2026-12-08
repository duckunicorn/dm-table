// Run sheet tab: planning a session with AI.
// 1. "Plan with AI": a chat with Gemini that knows the campaign (notes, party, scenes, handouts). Every answer that
//    changes the plan is written straight onto a run sheet as beats, with Undo.
// 2. "Use another AI": the site writes a prompt with the campaign context and the exact format it wants. Paste it
//    into ChatGPT, Claude or any other AI, plan there, then paste the AI's final answer back to make the beats.
{
  const { esc, $, store } = TT;
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const camp = () => TT.campaigns.current();

  // ---------- what the AI should know ----------
  function partyText() {
    const list = TT.party?.list?.() || [];
    if (!list.length) return '(no characters added on the Party tab)';
    return list.map(c => {
      const s = c.sheet, name = (c.nick || s?.name || c.own?.name || 'Character').replace(/^Copy of\s+/i, '');
      const bits = [s?.race, s?.cls || (s?.level ? 'level ' + s.level : ''), s ? `${s.max} max HP` : c.own ? `${c.own.max} max HP` : '', s?.langs?.length ? 'speaks ' + s.langs.join(', ') : ''].filter(Boolean);
      return `- ${name}${c.player ? ` (played by ${c.player})` : ''}${bits.length ? ': ' + bits.join(', ') : ''}`;
    }).join('\n');
  }
  function notesText(budget) {
    const notes = (TT.notes?.campaignNotes?.() || []).slice();
    if (!notes.length) return '(no notes yet)';
    // session recaps and plans first, so the most recent story is never cut
    notes.sort((a, b) => (/session|recap/i.test(b.cat + b.title) ? 1 : 0) - (/session|recap/i.test(a.cat + a.title) ? 1 : 0));
    let out = '', cut = 0;
    for (const n of notes) {
      const block = `### ${n.title} [${n.cat}]\n${String(n.body || '').trim()}\n\n`;
      if (out.length + block.length > budget) { cut++; out += `### ${n.title} [${n.cat}] (not included, too long)\n\n`; continue; }
      out += block;
    }
    return out.trim() + (cut ? `\n\n(${cut} note${cut === 1 ? '' : 's'} left out to keep this short.)` : '');
  }
  function context({ budget = 120000, notes = true } = {}) {
    const c = camp();
    const scenes = TT.dm.scenes().map(s => s.name);
    const hos = TT.handouts?.list() || [];
    return `${c.kind === 'oneshot' ? 'One-shot' : 'Campaign'}: "${c.name}" (played ${TT.mode?.inPerson?.() ? 'in person, around a table with a tablet as the shared table screen' : 'online, over Discord'})

The party:
${partyText()}

Saved scenes (each sets music, ambience and weather at once; use these exact names): ${scenes.length ? scenes.map(n => `"${n}"`).join(', ') : '(none saved yet)'}

Handouts (pictures the DM can show players; use these exact names): ${hos.length ? hos.map(h => `"${h.name}"${h.desc ? ` (${h.desc.slice(0, 80)})` : ''}`).join(', ') : '(none yet)'}

${notes ? `The DM's notes for this ${c.kind === 'oneshot' ? 'one-shot' : 'campaign'} (canon: don't contradict them):\n${notesText(budget)}` : `Note titles: ${(TT.notes?.campaignNotes?.() || []).map(n => n.title).join(', ') || '(none)'}`}`;
  }
  const BEAT_RULES = `How to write the beats:
- A beat is one part of the session the DM runs in order: a scene, an encounter, a reveal, a travel stretch. Usually 4 to 10 beats.
- "minutes": rough planned time. Together they should fit the session length if the DM gave one.
- "read_aloud": boxed text the DM reads to the players when the beat starts. Second person, vivid, 2 to 4 sentences, under 550 characters. Never decide what the player characters do or feel. Leave it empty if the beat doesn't need one.
- "notes": Markdown for the DM: the goal of the beat, what's here, NPCs and what they want, checks with DCs, any combat (creatures by SRD name, how many, tactics, balanced for this party), clues and secrets, what happens if the players go another way, and how it leads to the next beat. Refer to the DM's notes as [[Note Title]].
- "scene": the exact name of a saved scene that fits, or "" if none does. Then put a short music/ambience idea in "sound_idea" (for example "tense drums, heavy rain").
- "handout": the exact name of a handout to show at this beat, or "". If a new one would help, describe it in the notes.
- "linked_notes": titles of the DM's existing notes this beat uses (NPCs, places, factions).
- Build on the DM's notes and the last session. Mark new inventions clearly in the notes as ideas.`;

  // ---------- 1. plan with the built-in AI ----------
  const SCHEMA = {
    type: 'OBJECT', required: ['reply', 'changed', 'beats'],
    properties: {
      reply: { type: 'STRING' }, changed: { type: 'BOOLEAN' }, session_title: { type: 'STRING' },
      beats: { type: 'ARRAY', items: { type: 'OBJECT', required: ['title'], properties: {
        title: { type: 'STRING' }, minutes: { type: 'INTEGER' }, scene: { type: 'STRING' }, sound_idea: { type: 'STRING' },
        handout: { type: 'STRING' }, read_aloud: { type: 'STRING' }, notes: { type: 'STRING' }, linked_notes: { type: 'ARRAY', items: { type: 'STRING' } },
      } } },
    },
  };
  let chat = [], target = null, busy = false, ctrl = null;   // target: the run sheet this chat writes to
  const log = [];   // [{ who: 'me'|'ai'|'sys', text, undo }]

  function system() {
    return `You are the Dungeon Master's session planner inside DM Table, a tool for running D&D 5th edition games. Only the DM sees this, so spoilers are fine. You plan the next session with the DM as a run sheet of beats, and every plan you return is written straight onto their run sheet.

${BEAT_RULES}

Answer in JSON:
- "reply": a short message to the DM (1 to 4 sentences): what you planned or changed, and at most one question if something important is unclear.
- "changed": true if "beats" is a new or edited plan to write onto the run sheet; false if the DM only asked a question or chatted, in which case return the current beats unchanged.
- "session_title": a short name for the session.
- "beats": the whole plan, every beat in order (not just the changed ones).
If the DM's first message is vague, still make a good first draft from their notes and ask one question in "reply".

${context()}`;
  }
  function currentPlanText() {
    const p = target && TT.runsheet.planOf(target);
    return p && p.beats.length ? `\n\n(The run sheet right now, including any edits the DM made by hand:)\n${JSON.stringify(p)}` : '';
  }
  async function send(text) {
    if (busy || !text.trim()) return;
    if (!TT.ai?.hasKey()) { toast('Add a Gemini API key first (Notes & AI → ⚙).'); return; }
    if (!target && $('#planInto').value !== 'new') target = $('#planInto').value;
    busy = true; render();
    log.push({ who: 'me', text }); renderLog();
    chat.push({ role: 'user', parts: [{ text: text + currentPlanText() }] });
    ctrl = new AbortController();
    try {
      const out = await TT.ai.generate({ systemInstruction: { parts: [{ text: system() }] }, contents: chat, generationConfig: { temperature: 0.8, responseMimeType: 'application/json', responseSchema: SCHEMA } }, ctrl.signal);
      let j; try { j = JSON.parse(out); } catch { throw new Error('the AI’s answer wasn’t readable. Try again.'); }
      chat.push({ role: 'model', parts: [{ text: out }] });
      const entry = { who: 'ai', text: String(j.reply || '').trim() || 'Here’s the plan.' };
      if (j.changed && Array.isArray(j.beats) && j.beats.length) {
        const r = TT.runsheet.applyPlan({ title: j.session_title, beats: j.beats }, target);
        if (r) { target = r.id; entry.undo = r.undo; entry.note = `Updated the run sheet: ${j.beats.length} beat${j.beats.length === 1 ? '' : 's'}`; }
      }
      log.push(entry);
    } catch (e) {
      chat.pop();
      if (e.name !== 'AbortError') log.push({ who: 'sys', text: e.status === 429 ? 'Gemini’s free limit is reached for the moment. Wait a minute and send again.' : 'Something went wrong: ' + e.message });
    }
    busy = false; ctrl = null; render(); renderLog();
  }
  function renderLog() {
    $('#planLog').innerHTML = log.map((m, i) => `<div class="plan-msg ${m.who}">${m.who === 'ai' ? (TT.notes?.md ? TT.notes.md(m.text) : esc(m.text)) : esc(m.text)}${m.note ? `<div class="plan-note small">✓ ${esc(m.note)}${m.undo ? ` <button class="small ghost" data-plundo="${i}">Undo</button>` : ''}</div>` : ''}</div>`).join('')
      || '<div class="muted small">Tell it about the session: where the party is, what you want to happen, how long you’ll play. It reads your notes and party, then writes the beats onto a run sheet. Keep chatting to change them.</div>';
    $('#planLog').scrollTop = 1e9;
  }
  function render() {
    $('#planSend').disabled = busy; $('#planSend').textContent = busy ? 'Planning…' : 'Send';
    $('#planStop').hidden = !busy;
    const s = TT.runsheet.current();
    const opts = [['new', 'A new run sheet'], ...(s ? [[s.id, `This one: “${s.name}”`]] : [])];
    const keep = target || $('#planInto').value || (s && !s.beats.length ? s.id : 'new');
    $('#planInto').innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
    if (target && !opts.some(o => o[0] === target)) { const t = TT.runsheet.data().sheets.find(x => x.id === target); if (t) $('#planInto').insertAdjacentHTML('beforeend', `<option value="${esc(t.id)}">“${esc(t.name)}”</option>`); }
    $('#planInto').value = keep; if (!$('#planInto').value) $('#planInto').value = 'new';
    $('#planInto').disabled = !!target;
  }
  // the planner takes over the big right-hand panel; the beat list on the left stays in view
  function openBox(id) {
    const show = id && $('#' + id).hidden;
    $('#planBox').hidden = !(show && id === 'planBox'); $('#extBox').hidden = !(show && id === 'extBox');
    document.querySelector('.beat-panel').classList.toggle('planning', !!show);
    $('#planBtn').setAttribute('aria-pressed', String(!$('#planBox').hidden)); $('#extBtn').setAttribute('aria-pressed', String(!$('#extBox').hidden));
    return show;
  }
  document.querySelectorAll('[data-planclose]').forEach(b => b.addEventListener('click', () => openBox(null)));
  $('#runBeats').addEventListener('click', e => { if (e.target.closest('[data-bsel]')) openBox(null); });
  $('#planBtn').addEventListener('click', () => { if (openBox('planBox')) { render(); renderLog(); $('#planIn').focus(); } });
  $('#planForm').addEventListener('submit', e => { e.preventDefault(); const t = $('#planIn').value; $('#planIn').value = ''; send(t); });
  $('#planIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#planForm').requestSubmit(); } });
  $('#planStop').addEventListener('click', () => ctrl?.abort());
  $('#planNew').addEventListener('click', () => { if (busy) return; chat = []; log.length = 0; target = null; render(); renderLog(); });
  $('#planLog').addEventListener('click', e => {
    const b = e.target.closest('[data-plundo]'); if (!b) return;
    const m = log[Number(b.dataset.plundo)];
    if (m?.undo && TT.runsheet.restore(m.undo)) { m.note = 'Undone'; m.undo = null; chat.push({ role: 'user', parts: [{ text: '(The DM pressed Undo on your last change. The run sheet is back to the earlier version.)' }] }, { role: 'model', parts: [{ text: '{"reply":"Okay, undone.","changed":false,"beats":[]}' }] }); renderLog(); }
  });

  // ---------- 2. plan with another AI ----------
  function extPrompt() {
    const withNotes = $('#extNotes').checked;
    return `I'm the Dungeon Master of a D&D 5th edition game, and I'd like your help planning my next session. I run the game with a tool called DM Table, and I'll paste your final plan into it, so it needs to be in a particular format at the end.

Please start by asking me what I have in mind for this session (where the party is, what should happen, how long we'll play), unless I've already said. Then plan it with me. Suggest ideas, and change things when I ask.

When I say I'm happy with the plan (or ask for the final version), reply with the complete plan as ONE JSON code block, in exactly this format and with nothing important outside it:

\`\`\`json
{
  "title": "Short name for the session",
  "beats": [
    {
      "title": "Ambush at the bridge",
      "minutes": 30,
      "scene": "",
      "sound_idea": "tense drums, rushing river",
      "handout": "",
      "read_aloud": "Boxed text I read aloud when this beat starts.",
      "notes": "Markdown notes for me: goal, NPCs, checks with DCs, combat, secrets, what if the players go another way, how it leads on.",
      "linked_notes": ["Note Title"]
    }
  ]
}
\`\`\`

${BEAT_RULES}

Here's what you need to know about my game:

${context({ budget: withNotes ? 45000 : 0, notes: withNotes })}`;
  }
  function renderExt() { $('#extPrompt').value = extPrompt(); $('#extSize').textContent = `${Math.round($('#extPrompt').value.length / 1000)}k characters`; }
  $('#extBtn').addEventListener('click', () => { if (openBox('extBox')) { renderExt(); renderExtInto(); } });
  $('#extNotes').addEventListener('change', renderExt);
  $('#extCopy').addEventListener('click', async () => {
    renderExt();
    try { await navigator.clipboard.writeText($('#extPrompt').value); toast('Prompt copied. Paste it into your AI.'); }
    catch { $('#extPrompt').select(); document.execCommand('copy'); toast('Prompt copied.'); }
  });
  function renderExtInto() {
    const s = TT.runsheet.current();
    $('#extInto').innerHTML = `<option value="new">A new run sheet</option>${s ? `<option value="${esc(s.id)}">Replace “${esc(s.name)}”</option>` : ''}`;
    $('#extInto').value = s && !s.beats.length ? s.id : 'new';
  }
  // the AI's answer: a JSON block (fenced or not), or Markdown headings as a fallback
  function parseAnswer(text) {
    const t = String(text || '');
    const tries = [...t.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(m => m[1]).reverse();
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
    const a2 = t.indexOf('['), b2 = t.lastIndexOf(']');
    if (a2 >= 0 && b2 > a2) tries.push(t.slice(a2, b2 + 1));
    for (const x of tries) {
      try {
        const j = JSON.parse(x.replace(/,\s*([}\]])/g, '$1'));   // forgive trailing commas
        const beats = Array.isArray(j) ? j : j.beats || j.plan?.beats || j.session?.beats;
        if (Array.isArray(beats) && beats.length) return { title: j.title || j.session_title || j.name, beats };
      } catch {}
    }
    const hs = TT.runsheet.parseHeadings(t);
    return hs?.length ? { headings: hs } : null;
  }
  $('#extGo').addEventListener('click', () => {
    const p = parseAnswer($('#extIn').value);
    if (!p) { toast('Couldn’t find a plan in that. Paste the AI’s whole final answer (the part with the JSON block).'); return; }
    const into = $('#extInto').value === 'new' ? null : $('#extInto').value;
    let r;
    if (p.headings) r = TT.runsheet.applyPlan(p.headings.map(b => ({ title: b.title, minutes: b.mins, read_aloud: b.read, notes: b.notes, linked_notes: b.links })), into);
    else r = TT.runsheet.applyPlan(p, into);
    if (!r) { toast('That plan had no beats.'); return; }
    const n = TT.runsheet.current().beats.length;
    toast(`Made ${n} beat${n === 1 ? '' : 's'}${p.headings ? ' from the headings' : ''}`);
    $('#extIn').value = ''; openBox(null);
    lastExt = r.undo; $('#extUndo').hidden = false;
  });
  let lastExt = null;
  $('#extUndo').addEventListener('click', () => { if (lastExt && TT.runsheet.restore(lastExt)) { lastExt = null; $('#extUndo').hidden = true; toast('Undone'); } });
  window.addEventListener('campaignchange', () => { chat = []; log.length = 0; target = null; render(); renderLog(); });

  TT.planner = { context, extPrompt, parseAnswer };
}
