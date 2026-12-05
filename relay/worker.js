// DM Table relay: a tiny Cloudflare Worker that lets the DM screen read public D&D Beyond character sheets.
// D&D Beyond doesn't let web pages read sheets directly (no CORS), so this fetches them server-side.
// It only does one thing: GET /character/<id> returns that character's public sheet, and only for the sites below.
const SITES = ['https://duckunicorn.github.io', 'http://localhost:8080', 'http://127.0.0.1:8080'];

export default {
  async fetch(req) {
    const origin = req.headers.get('Origin') || '';
    const allowed = SITES.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : SITES[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const m = new URL(req.url).pathname.match(/^\/character\/(\d{1,12})\/?$/);
    if (req.method !== 'GET' || !m) return new Response('DM Table relay: try /character/<id>', { status: 404, headers: cors });
    if (!allowed) return new Response('This relay only works for DM Table.', { status: 403, headers: cors });
    try {
      const r = await fetch(`https://character-service.dndbeyond.com/character/v5/character/${m[1]}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'DM-Table-relay' },
        cf: { cacheTtl: 4, cacheEverything: true },
      });
      return new Response(await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    } catch (e) {
      return new Response(JSON.stringify({ success: false, message: 'Couldn’t reach D&D Beyond' }), { status: 502, headers: { ...cors, 'Content-Type': 'application/json' } });
    }
  },
};
