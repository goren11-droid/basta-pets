// Extracts positioned text items from a public SmartBee invoice PDF.
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
globalThis.pdfjsWorker = require('pdfjs-dist/legacy/build/pdf.worker.js');
exports.handler = async (event) => {
  try {
    const u = (event.queryStringParameters || {}).u || '';
    if (!/^https:\/\/smartbee\.co\.il\/public\/files\/[\w.\/-]+\.pdf$/.test(u)) return { statusCode: 400, body: 'bad url' };
    const r = await fetch(u);
    if (!r.ok) return { statusCode: 502, body: 'fetch ' + r.status };
    const data = new Uint8Array(await r.arrayBuffer());
    const doc = await pdfjs.getDocument({ data, disableWorker: true, useSystemFonts: true }).promise;
    const page = await doc.getPage(1);
    const tc = await page.getTextContent();
    const items = tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: Math.round(i.transform[4]), y: Math.round(i.transform[5]) }));
    return { statusCode: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify({ items }) };
  } catch (e) { return { statusCode: 500, body: String(e && e.stack || e) }; }
};
