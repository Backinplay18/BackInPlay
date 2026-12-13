// Inventory + Orders storage on Supabase.
// Open  /api/sync?action=health  in a browser to self-test the connection.

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || '';

async function sb(method, path, body) {
  const res = await fetch(SUPABASE_URL + path, {
    method,
    headers: {
      // New-style sb_secret_ keys are not JWTs: send them ONLY in `apikey`.
      apikey: SUPABASE_KEY,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) {}
  return { ok: res.ok, status: res.status, json, text };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store, max-age=0'); // never serve stale inventory
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { type, action } = req.query;

  // ---------- self-test ----------
  if (action === 'health') {
    const out = {
      hasUrl: !!SUPABASE_URL,
      hasKey: !!SUPABASE_KEY,
      keyStartsWith: SUPABASE_KEY.slice(0, 10)
    };
    if (!out.hasUrl || !out.hasKey) {
      out.problem = 'SUPABASE_URL or SUPABASE_SERVICE_KEY is missing in Vercel. Add it, then redeploy.';
      return res.status(500).json(out);
    }
    try {
      const r = await sb('GET', '/rest/v1/store?select=key');
      out.supabaseStatus = r.status;
      out.supabaseReply = (r.text || '').slice(0, 300);
      out.ok = r.ok;
      if (r.status === 404) out.problem = 'The "store" table does not exist. Run the SQL again in Supabase.';
      else if (r.status === 401 || r.status === 403) out.problem = 'Supabase rejected the key. Re-copy the secret key into SUPABASE_SERVICE_KEY and redeploy.';
      else if (r.ok && Array.isArray(r.json) && r.json.length === 0) out.problem = 'Connected, but the table is empty. Run the INSERT part of the SQL.';
    } catch (e) {
      out.ok = false;
      out.problem = 'Could not reach Supabase: ' + e.message + ' (check SUPABASE_URL spelling)';
    }
    return res.status(out.ok ? 200 : 500).json(out);
  }

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return res.status(500).json({ error: 'Supabase env vars are not set on this deployment.' });
  }

  const key = type === 'orders' ? 'orders' : 'inventory';

  try {
    // ---------- save ----------
    if (action === 'save') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const valid = key === 'orders' ? Array.isArray(body) : (body && typeof body === 'object' && !Array.isArray(body));
      if (!valid) return res.status(400).json({ error: 'Bad data shape for ' + key });

      const r = await sb('POST', '/rest/v1/store?on_conflict=key', {
        key,
        value: body,
        updated_at: new Date().toISOString()
      });
      if (!r.ok) {
        console.error('Supabase save failed', r.status, r.text);
        return res.status(500).json({ error: 'Supabase save failed', status: r.status, detail: r.text.slice(0, 300) });
      }
      return res.status(200).json({ success: true });
    }

    // ---------- get ----------
    const r = await sb('GET', `/rest/v1/store?key=eq.${key}&select=value`);
    if (!r.ok) {
      console.error('Supabase read failed', r.status, r.text);
      return res.status(500).json({ error: 'Supabase read failed', status: r.status, detail: r.text.slice(0, 300) });
    }
    if (Array.isArray(r.json) && r.json.length > 0) return res.status(200).json(r.json[0].value);
    return res.status(200).json(key === 'orders' ? [] : {});
  } catch (e) {
    console.error('sync error', e);
    return res.status(500).json({ error: e.message });
  }
};
