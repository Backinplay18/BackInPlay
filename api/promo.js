// Promo code API on Supabase
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || '';

const DEFAULT_PROMOS = {
  'GOLFING1': { type: 'fixed', value: 7, minOrder: 50, expires: '2026-12-31', usedBy: [] }
};

async function sb(method, path, body) {
  const res = await fetch(SUPABASE_URL + path, {
    method,
    headers: {
      apikey: SUPABASE_KEY, // secret keys go ONLY in apikey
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

async function getPromos() {
  try {
    const r = await sb('GET', '/rest/v1/store?key=eq.promos&select=value');
    if (r.ok && Array.isArray(r.json) && r.json.length > 0 && r.json[0].value) return r.json[0].value;
  } catch (e) {}
  return DEFAULT_PROMOS;
}

async function savePromos(promos) {
  const r = await sb('POST', '/rest/v1/store?on_conflict=key', {
    key: 'promos', value: promos, updated_at: new Date().toISOString()
  });
  if (!r.ok) throw new Error('Supabase save failed (' + r.status + '): ' + r.text.slice(0, 200));
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const { action } = req.query;

  // ── VALIDATE a promo code ──
  if (action === 'validate' && req.method === 'POST') {
    const { code, contact, orderTotal } = req.body;
    const key = (code || '').toUpperCase().trim();

    const promos = await getPromos();
    const promo = promos[key];
    if (!promo) return res.status(200).json({ valid: false, message: 'Invalid promo code.' });

    if (new Date() > new Date(promo.expires)) {
      return res.status(200).json({ valid: false, message: 'This promo code has expired.' });
    }

    if (promo.minOrder && orderTotal < promo.minOrder) {
      return res.status(200).json({ valid: false, message: `This code requires a minimum order of $${promo.minOrder}.` });
    }

    const usedBy = promo.usedBy || [];
    if (contact && usedBy.includes(contact.toLowerCase())) {
      return res.status(200).json({ valid: false, message: 'You have already used this promo code.' });
    }

    if (promo.maxUses && usedBy.length >= promo.maxUses) {
      return res.status(200).json({ valid: false, message: 'This promo code has reached its usage limit.' });
    }

    let discount = 0;
    let description = '';
    if (promo.type === 'fixed') {
      discount = promo.value;
      description = `$${promo.value} off`;
    } else if (promo.type === 'percent') {
      discount = Math.round((orderTotal * promo.value / 100) * 100) / 100;
      description = `${promo.value}% off`;
    } else if (promo.type === 'shipping') {
      discount = 0;
      description = 'Free shipping';
    }

    return res.status(200).json({
      valid: true,
      type: promo.type,
      discount,
      description,
      message: `✅ ${description} applied!`
    });
  }

  // ── REDEEM a promo code ──
  if (action === 'redeem' && req.method === 'POST') {
    const { code, contact } = req.body;
    const key = (code || '').toUpperCase().trim();

    const promos = await getPromos();
    if (promos[key] && contact) {
      if (!promos[key].usedBy) promos[key].usedBy = [];
      promos[key].usedBy.push(contact.toLowerCase());
      try { await savePromos(promos); } catch(e) { return res.status(500).json({ success: false, error: e.message }); }
    }

    return res.status(200).json({ success: true });
  }

  // ── GET all promos (dashboard) ──
  if (action === 'get' && req.method === 'GET') {
    const promos = await getPromos();
    return res.status(200).json(promos);
  }

  // ── SAVE promos (dashboard) ──
  if (action === 'save' && req.method === 'POST') {
    try { await savePromos(req.body); } catch(e) { return res.status(500).json({ success: false, error: e.message }); }
    return res.status(200).json({ success: true });
  }

  return res.status(400).json({ error: 'Unknown action' });
};
