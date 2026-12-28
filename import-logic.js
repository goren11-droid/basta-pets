// לוגיקה טהורה לייבוא ייצוא של סמארטבי (בלי DOM), כדי שאפשר יהיה לבדוק אותה בנפרד.
(function (root) {
  function n(x) {
    const v = parseFloat(String(x == null ? '' : x).replace(/,/g, ''));
    return isFinite(v) ? v : 0;
  }

  // ניקוי שם מוצר להשוואה: גרשיים, יחידות, רווחים
  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/[״"”“׳'`´]/g, '')
      .replace(/(\d)\s*(קג|ק)/g, '$1 קג')
      .replace(/(\d)([א-תa-z])/g, '$1 $2')
      .replace(/[^\u0590-\u05ffa-z0-9.\s]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function tokens(s) {
    return norm(s).split(' ').filter(t => t && t !== 'קג' && t !== 'ק');
  }
  const isNum = t => /^\d+(\.\d+)?$/.test(t);

  // מוצר מהקטלוג שהכי דומה לנושא החשבונית. מספרים (משקל) חייבים להתאים.
  function matchProduct(subject, products) {
    const a = tokens(subject);
    if (!a.length) return null;
    const an = a.filter(isNum);
    let best = null, bestScore = 0;
    for (const p of products) {
      const b = tokens(p.name);
      if (!b.length) continue;
      const bn = b.filter(isNum);
      if (an.length && bn.length && an.some(x => !bn.includes(x))) continue; // משקל שונה
      if (!!an.length !== !!bn.length) continue;                             // אחד עם משקל והשני בלי
      const common = a.filter(t => b.includes(t)).length;
      const score = (2 * common) / (a.length + b.length);
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return bestScore >= 0.6 ? { product: best, score: bestScore } : null;
  }

  function dateKey(s) {
    const m = String(s || '').match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
    return m ? (+m[3]) * 10000 + (+m[2]) * 100 + (+m[1]) : 0;
  }

  function paymentOf(r) {
    const cash = n(r['סה"כ מזומן']), card = n(r['סה"כ אשראי']), wire = n(r['סה"כ העברות בנקאיות']);
    const other = n(r['סה"כ תשלום אחר']);
    const otherType = String(r['סוג תשלום אחר'] || '').split(':')[0].trim();
    const received = n(r['סה"כ תקבול']);
    if (otherType === 'טרם שולם' || received < 0.005) return { method: 'טרם שולם', paid: false };
    const cands = [
      ['מזומן', cash], ['אשראי', card], ['העברה בנקאית', wire],
      [otherType === 'ביט' || otherType === 'פייבוקס' ? otherType : (otherType || 'אחר'), other]
    ];
    cands.sort((x, y) => y[1] - x[1]);
    return { method: cands[0][0], paid: true };
  }

  // rows: שורות הייצוא (אובייקטים לפי שמות העמודות). cloud: {orders, clients, products}
  function buildImport(rows, cloud, opts) {
    opts = opts || {};
    const skipCredited = opts.skipCredited !== false;
    const existingInv = new Set(cloud.orders.map(o => String(o.invoiceNum || '')).filter(Boolean));
    const existingIds = new Set(cloud.orders.map(o => o.id));
    const clientNames = new Set(cloud.clients.map(c => String(c.name || '').trim()));
    const active = rows.filter(r => String(r['מבוטל?'] || '').trim() !== 'כן');

    const isCredit = r => String(r['זיכוי/חיוב'] || '').trim() === 'זיכוי' || /זיכוי/.test(String(r['סוג מסמך'] || ''));
    const credits = active.filter(isCredit);
    const invoices = active.filter(r => !isCredit(r) && /חשבונית מס/.test(String(r['סוג מסמך'] || '')) && n(r['סה"כ סכום']) > 0);
    const otherDocs = active.length - credits.length - invoices.length;

    const credited = new Set();
    credits.forEach(c => {
      const amt = Math.abs(n(c['סה"כ סכום'])), name = String(c['שם לקוח'] || '').trim(), ck = dateKey(c['תאריך']);
      const m = invoices.find(i => !credited.has(i) && String(i['שם לקוח'] || '').trim() === name &&
        Math.abs(n(i['סה"כ סכום']) - amt) < 0.01 && dateKey(i['תאריך']) <= ck);
      if (m) credited.add(m);
    });

    const newOrders = [], newClients = [], unmatched = {};
    const stats = { invoices: invoices.length, credits: credits.length, otherDocs, alreadyThere: 0, creditedSkipped: 0, matchedCost: 0, revenue: 0 };
    const seenClient = new Set();

    invoices.forEach(r => {
      const num = String(r['מספר חשבונית'] || '').trim();
      if (!num) return;
      if (existingInv.has(num) || existingIds.has('sb' + num)) { stats.alreadyThere++; return; }
      if (credited.has(r) && skipCredited) { stats.creditedSkipped++; return; }

      const name = String(r['שם לקוח'] || '').trim();
      const phone = String(r['טלפון לקוח'] || '').trim();
      const subject = String(r['נושא'] || '').trim() || 'מוצר';
      const total = Math.round(n(r['סה"כ סכום']) * 100) / 100;
      const pay = paymentOf(r);
      const m = matchProduct(subject, cloud.products);
      const cost = m ? n(m.product.cost) : 0;
      if (m) stats.matchedCost++; else unmatched[subject] = (unmatched[subject] || 0) + 1;

      const item = { name: subject, price: total, quantity: 1, cost };
      if (m && m.product.id) item.productId = m.product.id;
      newOrders.push({
        id: 'sb' + num, clientName: name, date: String(r['תאריך'] || '').trim(), invoiceNum: num,
        invoiceSent: true, isPaid: pay.paid, isSupplied: true, paymentMethod: pay.method,
        total, totalCost: cost, items: [item], createdAt: Date.now(),
        costSource: m ? 'catalog' : 'missing'
      });
      stats.revenue += total;

      if (name && !clientNames.has(name) && !seenClient.has(name)) {
        seenClient.add(name);
        newClients.push({ name, phone, city: '', address: '', active: true });
      }
    });
    stats.revenue = Math.round(stats.revenue * 100) / 100;
    return { newOrders, newClients, unmatched, stats };
  }

  // ממזג הזמנות חדשות לקיימות, ממוין לפי תאריך יורד (יציב)
  function mergeOrders(existing, added) {
    return existing.concat(added)
      .map((o, i) => ({ o, i, k: dateKey(o.date) }))
      .sort((a, b) => b.k - a.k || a.i - b.i)
      .map(x => x.o);
  }


  // ---- ייבוא ישיר מה-API של סמארטבי (עם פירוט מוצרים) ----
  function fmtDate(d) {
    const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[3] + '/' + m[2] + '/' + m[1];
    return String(d || '').trim();
  }
  function apiPayment(rd) {
    rd = rd || {};
    const other = (rd.otherItems && rd.otherItems[0] && String(rd.otherItems[0].description || '').split(':')[0].trim()) || '';
    if (other === 'טרם שולם' || n(rd.totalPaid) < 0.005) return { method: 'טרם שולם', paid: false };
    const c = [['מזומן', n(rd.totalCash)], ['אשראי', n(rd.totalCreditCards)], ['העברה בנקאית', n(rd.totalWireTransfers)],
      [other === 'ביט' || other === 'פייבוקס' ? other : (other || 'אחר'), n(rd.totalOther)]];
    c.sort((a, b) => b[1] - a[1]);
    return { method: c[0][0], paid: true };
  }
  const isCreditDoc = d => n(d.invoiceDetails && d.invoiceDetails.total) < 0 || /credit|זיכוי/i.test(String(d.docType));

  // docs: מערך מסמכים מ-/Documents/search. מחזיר הזמנות חדשות + עדכון פירוט להזמנות קיימות שנוצרו בייבוא
  function buildApiImport(docs, cloud) {
    const byInv = {};
    cloud.orders.forEach(o => { if (o.invoiceNum) byInv[String(o.invoiceNum)] = o; });
    const clientBy = {};
    cloud.clients.forEach(c => { clientBy[String(c.name || '').trim()] = c; });
    const stats = { docs: docs.length, credits: 0, alreadyThere: 0, upgraded: 0, revenue: 0, matched: 0, lines: 0 };
    const newOrders = [], upgrades = [], newClients = [], clientFix = [], unmatched = {}, seen = new Set();

    docs.forEach(d => {
      if (isCreditDoc(d)) { stats.credits++; return; }
      if (d.isDraft) return;
      const num = String(d.index || '').trim();
      if (!num) return;
      const items = ((d.documentItems && d.documentItems.paymentItems) || []).filter(i => i && (i.description || n(i.pricePerUnit)));
      if (!items.length) return;
      const out = items.map(i => {
        const name = String(i.description || 'מוצר').trim();
        const m = matchProduct(name, cloud.products);
        const cost = m ? n(m.product.cost) : 0;
        stats.lines++; if (m) stats.matched++; else unmatched[name] = (unmatched[name] || 0) + 1;
        const it = { name, price: Math.round(n(i.pricePerUnit) * 100) / 100, quantity: n(i.quantity) || 1, cost };
        if (m && m.product.id) it.productId = m.product.id;
        return it;
      });
      const total = Math.round(n(d.invoiceDetails && d.invoiceDetails.total) * 100) / 100;
      const totalCost = out.reduce((a, i) => a + i.cost * i.quantity, 0);
      const cu = d.customer || {};
      const name = String(cu.name || '').trim();
      const ex = byInv[num];
      if (ex) {
        if (/^sb/.test(String(ex.id)) && !ex.detailed) {
          upgrades.push({ invoiceNum: num, items: out, totalCost, hasMissing: out.some(i => !i.cost) });
          stats.upgraded++;
        } else stats.alreadyThere++;
      } else if (!seen.has(num)) {
        seen.add(num);
        const pay = apiPayment(d.receiptDetails);
        newOrders.push({
          id: 'sb' + num, clientName: name, date: fmtDate(d.docDate || d.creationDate), invoiceNum: num,
          invoiceSent: true, isPaid: pay.paid, isSupplied: true, paymentMethod: pay.method,
          total, totalCost, items: out, createdAt: Date.now(), detailed: true
        });
        stats.revenue += total;
      }
      if (name) {
        const c = clientBy[name];
        if (!c && !newClients.some(x => x.name === name)) newClients.push({ name, phone: String(cu.mainPhone || '').trim(), city: String(cu.cityName || '').trim(), address: String(cu.address || '').trim(), active: true });
        else if (c && ((!c.city && cu.cityName) || (!c.address && cu.address)) && !clientFix.some(x => x.name === name))
          clientFix.push({ name, city: String(cu.cityName || '').trim(), address: String(cu.address || '').trim() });
      }
    });
    stats.revenue = Math.round(stats.revenue * 100) / 100;
    return { newOrders, upgrades, newClients, clientFix, unmatched, stats };
  }

  const api = { buildApiImport, fmtDate, n, norm, tokens, matchProduct, dateKey, paymentOf, buildImport, mergeOrders };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ImportLogic = api;
})(typeof window !== 'undefined' ? window : this);
