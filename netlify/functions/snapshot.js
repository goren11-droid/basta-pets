// צילום מצב של כל הנתונים מ-Firebase לצד שרת, בלי תלות בטלפון או בדפדפן.
// נקרא אוטומטית כל 6 שעות (scheduled-backup.js), ואפשר גם ידנית: /.netlify/functions/snapshot
const DB = 'https://basta-615d3-default-rtdb.firebaseio.com';
const KEEP = 120; // 6 שעות * 120 = 30 יום

const toArr = x => !x ? [] : (Array.isArray(x) ? x : Object.values(x)).filter(Boolean);

function parseDate(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})/);
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})$/);
  if (m) return { y: m[3].length === 2 ? 2000 + (+m[3]) : +m[3], m: +m[2], d: +m[1] };
  return null;
}

function summarize(data) {
  const orders = toArr(data.orders);
  let nov = 0, dec = 0, latest = 0, latestStr = '';
  orders.forEach(o => {
    const p = parseDate(o.date);
    if (!p) return;
    if (p.y === 2026 && p.m === 11) nov++;
    if (p.y === 2026 && p.m === 12) dec++;
    const k = p.y * 10000 + p.m * 100 + p.d;
    if (k > latest) { latest = k; latestStr = String(p.d).padStart(2, '0') + '/' + String(p.m).padStart(2, '0') + '/' + p.y; }
  });
  return { orders: orders.length, clients: toArr(data.clients).length, nov, dec, latest, latestStr };
}

async function makeSnapshot() {
  const r = await fetch(DB + '/basta.json');
  if (!r.ok) throw new Error('read failed HTTP ' + r.status);
  const data = await r.json();
  if (!data || !data.orders) return { skipped: 'no data in Firebase' };

  const key = new Date().toISOString().slice(0, 16).replace(':', '-'); // 2026-12-28T10-20
  const meta = Object.assign(summarize(data), { ts: Date.now() });

  const put = await fetch(DB + '/basta_snapshots/' + key + '.json', { method: 'PUT', body: JSON.stringify(data) });
  if (!put.ok) throw new Error('snapshot write failed HTTP ' + put.status);
  const putMeta = await fetch(DB + '/basta_snapshots_meta/' + key + '.json', { method: 'PUT', body: JSON.stringify(meta) });
  if (!putMeta.ok) throw new Error('meta write failed HTTP ' + putMeta.status);

  // שומרים KEEP אחרונים
  const kr = await fetch(DB + '/basta_snapshots_meta.json?shallow=true');
  const keys = Object.keys((await kr.json()) || {}).sort();
  if (keys.length > KEEP) {
    for (const k of keys.slice(0, keys.length - KEEP)) {
      await fetch(DB + '/basta_snapshots/' + k + '.json', { method: 'DELETE' });
      await fetch(DB + '/basta_snapshots_meta/' + k + '.json', { method: 'DELETE' });
    }
  }
  return Object.assign({ key }, meta);
}

exports.makeSnapshot = makeSnapshot;
exports.handler = async () => {
  try {
    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(await makeSnapshot()) };
  } catch (e) {
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: e.message }) };
  }
};
