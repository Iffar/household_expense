"use strict";
// Sample household for "Kipróbálom mintaadatokkal": invented people, cards and purchases,
// dated relative to today. Stored only in this browser (the app's demo mode, localStorage 'hz-demo').
// Needs makeDefaults() from app/defaults.js.
function makeSample() {
  const d = makeDefaults();
  d.sample = true;
  d.people = [{ id: 'p1', name: 'Anna' }, { id: 'p2', name: 'Bence' }, { id: 'p3', name: 'Kati mama' }, { id: 'p4', name: 'Nagyi' }];
  const all = ['p1', 'p2', 'p3', 'p4'];
  d.rules.forEach(r => { if (r.shared_by && r.shared_by.length > 1) r.shared_by = all; });
  d.accounts = [
    { id: 'a1', name: 'Anna OTP', bank: 'OTP', owner: 'p1' }, { id: 'a2', name: 'Bence Revolut', bank: 'Revolut', owner: 'p2' },
    { id: 'a3', name: 'Kati Erste', bank: 'Erste', owner: 'p3' }, { id: 'a4', name: 'Anna Wise', bank: 'Wise', owner: 'p1' },
  ];
  const now = new Date(), tx = [];
  const pad = n => String(n).padStart(2, '0');
  const add = (back, day, acc, payer, desc, amount, category, sharedBy) => {
    const dt = new Date(now.getFullYear(), now.getMonth() - back, day);
    if (dt > now) return;
    tx.push({ id: 'm' + (tx.length + 1), date: dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()), payer, accountId: acc, desc, amount, currency: 'HUF',
      category, sharedBy: sharedBy || null, splitSrc: sharedBy ? 'rule' : '', catSrc: category ? 'rule' : '', bankCat: '', deleted: false });
  };
  const cards = ['a1', 'a2', 'a3'], owner = { a1: 'p1', a2: 'p2', a3: 'p3' };
  for (let n = 0; n < 12; n++) {
    add(n, 4, 'a1', 'p1', 'NETFLIX.COM', -4990, 'subs', ['p1', 'p2']);
    add(n, 6, 'a2', 'p2', 'SPOTIFY P2B3', -2390, 'subs', ['p2']);
    add(n, 9, 'a3', 'p3', 'MVM NEXT ÁRAMSZÁMLA', -(n === 1 ? 41800 : 18900 + (n * 733) % 2400), 'util', all);
    add(n, 11, 'a3', 'p3', 'FŐGÁZ DÍJNET', -(n < 3 || n > 9 ? 24600 - (n * 311) % 1800 : 9200 + (n * 173) % 900), 'util', all);
    add(n, 14, 'a1', 'p1', 'FCSM VÍZDÍJ', -7800 - (n * 97) % 600, 'util', all);
    [2, 8, 15, 22, 28].forEach((w, k) => {
      const a = cards[(n + k) % 3];
      add(n, w, a, owner[a], ['LIDL BUDAPEST', 'SPAR 1123', 'ALDI ÉRD', 'TESCO BUDAÖRS', 'PRÍMA KÖZÉRT'][k], -(9400 + (w * n * 37 + k * 911) % 11000), 'groc', all);
    });
    add(n, 12, 'a2', 'p2', 'WOLT BUDAPEST', -(6800 + (n * 421) % 3500), 'eatout', ['p1', 'p2']);
    add(n, 19, 'a1', 'p1', 'ROSSMANN 112', -(4200 + (n * 251) % 2400), 'supplies', all);
    add(n, 17, 'a3', 'p3', 'BENU GYÓGYSZERTÁR', -(3100 + (n * 177) % 2200), 'health', ['p4']);
    add(n, 21, 'a2', 'p2', 'MOL TÖLTŐÁLLOMÁS', -(18000 + (n * 613) % 5000), 'transport', ['p1', 'p2']);
    add(n, 25, 'a1', 'p1', 'TELEKOM MOBIL', -8990, 'phone', ['p1']);
    if (n % 2 === 0) add(n, 26, 'a2', 'p2', 'CINEMA CITY ALLEE', -5600, 'fun', ['p1', 'p2']);
  }
  add(1, 3, 'a1', 'p1', 'IKEA BUDAÖRS', -38990, 'furn', all);
  add(1, 5, 'a2', 'p2', 'PIZZA KING ÁTRIUM', -21400, 'eatout', ['p2']);
  add(1, 20, 'a4', 'p1', 'ADAC VIGNETTE', -11500, 'travel', ['p1', 'p2']);
  add(0, 1, 'a1', 'p1', 'CSOMAGKÉZBESÍTÉS 4471', -2490, null, null);
  add(0, 1, 'a2', 'p2', 'SZÉP UTCAI PÉKSÉG', -3180, null, null);
  d.tx = tx;
  const pizza = tx.find(t => t.desc === 'PIZZA KING ÁTRIUM');
  d.settings = { ...d.settings, onboard: { done: true }, noRemind: ['a1', 'a2', 'a3', 'a4'],
    units: [{ id: 'u1', name: 'Anna és Bence', members: ['p1', 'p2'] }, { id: 'u2', name: 'Kati és Nagyi', members: ['p3', 'p4'] }],
    friendGroups: [{ id: 'g1', name: 'Kedd esti társaság', members: ['Dóri', 'Marci', 'Lili'] }],
    advances: pizza ? [{ id: 'ad1', tx: pizza.id, items: [
      { id: 'i1', name: 'Dóri', amount: 5350, paid: { cash: pizza.date } }, { id: 'i2', name: 'Marci', amount: 5350, paid: null }, { id: 'i3', name: 'Lili', amount: 5350, paid: null }] }] : [] };
  return d;
}
// Opens the app in demo mode with the sample household. Someone already using the app with a
// real household keeps it: the demo can be left from the app's Általános page.
function openSample(appUrl) {
  try {
    const cur = JSON.parse(localStorage.getItem('hz-demo') || 'null');
    if (!cur || cur.sample) localStorage.setItem('hz-demo', JSON.stringify(makeSample()));
    localStorage.setItem('hz-mode', 'demo');
  } catch (e) { /* storage blocked: the app still opens */ }
  location.href = appUrl;
}
