// DM screen: how this campaign is played. Saved per campaign.
//   play: 'online' (everyone on their own device) or 'inperson' (around a table; a tablet can be the table screen)
//   rec:  'off', 'recap' (your mic only, for a transcript and recap) or 'podcast' (every recording feature)
//   sound (in person): 'dm' plays from this laptop, 'table' from the table screen
// Switching only hides features. Nothing is deleted, so switching back brings everything back.
// Elements opt in with data-only="online|inperson" and data-rec="on|podcast" (see style.css).
{
  const { $, store } = TT;
  const toast = msg => { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };
  const camp = () => TT.campaigns.current();
  // campaigns made before modes existed keep everything they had
  const get = () => { const c = camp(); return { play: c.mode === 'inperson' ? 'inperson' : 'online', rec: ['off', 'recap', 'podcast'].includes(c.rec) ? c.rec : 'podcast', sound: c.sound === 'table' ? 'table' : 'dm' }; };
  let cur = get();

  function apply(first) {
    const prev = cur; cur = get();
    const b = document.body.classList;
    b.toggle('mode-inperson', cur.play === 'inperson'); b.toggle('mode-online', cur.play === 'online');
    b.toggle('rec-off', cur.rec === 'off'); b.toggle('rec-recap', cur.rec === 'recap'); b.toggle('rec-podcast', cur.rec === 'podcast');
    $('#modeSel').value = cur.play; $('#recLvl').value = cur.rec; $('#soundFrom').value = cur.sound;
    // in person, "Hear it here" follows where the sound comes from; back online, your own choice comes back
    const setHear = h => { if ($('#hear').checked !== h) { $('#hear').checked = h; $('#hear').dispatchEvent(new Event('change')); } };
    if (cur.play === 'inperson') {
      if (prev.play !== 'inperson' || first) { if (prev.play !== 'inperson') store.set('tt.hearOnline', $('#hear').checked); }
      setHear(cur.sound === 'dm');
    } else if (prev.play === 'inperson' && !first) setHear(store.get('tt.hearOnline', true));
    // a tab that just got hidden: go back to the soundboard
    const tabBtn = document.querySelector(`[role=tab][aria-selected=true]`);
    if (tabBtn && getComputedStyle(tabBtn).display === 'none') TT.showTab?.('sound');
    TT.dm.setPlay?.({ mode: cur.play, sound: cur.sound });
    window.dispatchEvent(new CustomEvent('modechange', { detail: { ...cur, prev: first ? null : prev } }));
  }
  function set(patch) {
    if (TT.rec?.active?.() && 'rec' in patch) { toast('Stop the recording before changing this.'); apply(); return; }
    const g = get();
    TT.campaigns.update(camp().id, { mode: patch.play ?? g.play, rec: patch.rec ?? g.rec, sound: patch.sound ?? g.sound });
    // campaigns.update fires campaignchange, which re-applies
  }
  $('#modeSel').addEventListener('change', e => {
    set({ play: e.target.value });
    toast(e.target.value === 'inperson' ? 'In person: sound plays in the room, players’ phones stay quiet' : 'Online: sound plays on every player’s device');
  });
  $('#recLvl').addEventListener('change', e => set({ rec: e.target.value }));
  $('#soundFrom').addEventListener('change', e => set({ sound: e.target.value }));
  window.addEventListener('campaignchange', () => apply());

  TT.mode = { get: () => ({ ...cur }), inPerson: () => cur.play === 'inperson', rec: () => cur.rec };
  apply(true);
}
