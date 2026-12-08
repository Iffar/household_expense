"use strict";
/* Otthoni pénzügyek – user interface */
const IGNORE = 'ignore';
let S = null;              // all data, loaded from the database
const PAGE = 50;           // rows per page in long lists

const ui = Object.assign({
  page: 'overview', from: '', to: '', balAll: true, scope: 'all', catPath: [], catPage: 0,
  ppl: null, pplCat: null, pplPage: 0,
  txF: { payer: '', cat: '', acct: '', status: 'all', q: '', page: 0 },
}, JSON.parse(localStorage.getItem('hz-ui') || '{}'));
ui.keep = new Set(); ui.txSel = new Set(); ui.imp = null; ui.showManual = false;
const saveUi = () => localStorage.setItem('hz-ui', JSON.stringify({ trip: ui.trip, advTab: ui.advTab, page: ui.page, from: ui.from, to: ui.to, balAll: ui.balAll, scope: ui.scope, ppl: ui.ppl, _init: 1 }));

// ---------- helpers ----------
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(n).toLocaleString('hu-HU') + ' Ft';
const fdate = d => d ? d.replace(/-/g, '. ') + '.' : '';
const today = () => Parse.ymd(new Date());
const MONTHS = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
const MSHORT = ['jan', 'febr', 'márc', 'ápr', 'máj', 'jún', 'júl', 'aug', 'szept', 'okt', 'nov', 'dec'];

const person = id => S.people.find(p => p.id === id);
const pname = id => (person(id) || { name: '?' }).name;
const cat = id => S.categories.find(c => c.id === id);
const catName = id => id ? (cat(id) || { name: id }).name : 'Kategória nélkül';
const acct = id => S.accounts.find(a => a.id === id);
// Category groups: the saved order (settings.catGroups, which can also hold empty groups) first, then any other group a category names.
const allGroups = () => { const used = S.categories.filter(c => c.id !== IGNORE).map(c => c.grp); return [...new Set([...(S.settings.catGroups || []), ...used])]; };
const groups = () => { const used = new Set(S.categories.filter(c => c.id !== IGNORE).map(c => c.grp)); return allGroups().filter(g => used.has(g)); };
const rates = () => S.settings.rates || {};
// Exchange rate to HUF. Automatic mode: the ECB monthly average for the item's month (cached in the sheet);
// manual mode, or when no ECB rate is known: the rate typed on the Háztartás page.
const fxAuto = () => true;
const fxMonths = c => ((S.settings.fx || {}).monthly || {})[c];
function rate(c, d) {
  if (!c || c === 'HUF') return 1;
  const m = fxAuto() && fxMonths(c);
  if (m) {
    const keys = Object.keys(m).sort(), k = (d || today()).slice(0, 7);
    if (m[k]) return m[k];
    const before = keys.filter(x => x < k);
    if (before.length) return m[before[before.length - 1]];
    if (keys.length) return m[keys[0]];
  }
  return rates()[c] ?? 1;
}
// Forint value of an item. Foreign items get their forint value fixed once, at the ECB rate of their own day (column "huf").
const hufOf = t => (!t.currency || t.currency === 'HUF') ? Math.abs(t.amount) : (t.huf != null ? t.huf : Math.abs(t.amount) * rate(t.currency, t.date));
const noRate = t => t.currency && t.currency !== 'HUF' && t.huf == null && !isSummary(t);
// ---- advances: the household paid for others (e.g. friends at a dinner) who pay back later ----
// S.settings.advances = [{ id, tx, items: [{ id, name, amount, paid: null | { tx } | { cash: date } }] }]
let advCache = null, advSrc = null;
function advMap() {
  const l = S.settings.advances || [];
  if (advSrc !== l) { advSrc = l; advCache = { byTx: new Map(l.map(a => [a.tx, a])), repaid: new Map() }; l.forEach(a => a.items.forEach(i => { if (i.paid && i.paid.tx) advCache.repaid.set(i.paid.tx, { a, i }); })); }
  return advCache;
}
const advOf = t => advMap().byTx.get(t.id);
const advTotal = a => a ? a.items.reduce((x, i) => x + (+i.amount || 0), 0) : 0;
const advOpen = a => a.items.filter(i => !i.paid);
// Only the household's own part of an advanced expense counts in the reports.
// The user's own description (t.note) wins over the bank text for display; rules, search keys and duplicate checks use t.desc.
const dsc = t => (t && (t.note || t.desc)) || '';
const val = t => t.amount < 0 ? (tripOf(t) ? tripVal(t) : tripMap().used.has(t.id) ? 0 : Math.max(0, hufOf(t) - advTotal(advOf(t)))) : 0;
const incOff = t => t.amount > 0 && (S.settings.noIncoming || []).includes(t.accountId);
const counted = t => t.amount < 0 && t.category !== IGNORE;
const shareOf = t => (t.sharedBy && t.sharedBy.length) ? t.sharedBy : [t.payer];
// Split defaults. Precedence: manual choice on the item > rule > category default > the payer alone.
// t.splitSrc tells where the current split came from: 'manual', 'rule', 'cat' or '' (unknown / older data).
const useToShared = u => !u || !u.length || u[0] === 'payer' ? null : [...u];
const canAuto = t => t.splitSrc === 'cat' || (!t.splitSrc && !(t.sharedBy && t.sharedBy.length));
function catDefault(t) {
  if (!canAuto(t)) return false;
  const c = cat(t.category), u = c && c.use && c.use.length ? c.use : null;
  const sb = u ? useToShared(u) : (t.splitSrc === 'cat' ? null : t.sharedBy), src = u ? 'cat' : '';
  if (JSON.stringify(sb || null) === JSON.stringify(t.sharedBy || null) && (t.splitSrc || '') === src) return false;
  t.sharedBy = sb; t.splitSrc = src; return true;
}
const isShared = t => { const s = shareOf(t); return !(s.length === 1 && s[0] === t.payer); };
const inRange = (d, f, to) => (!f || d >= f) && (!to || d <= to);
// The topic (group) of an item, as every report shows it: no category, a category without a group (or a deleted one) goes to Egyéb.
const grpOf = t => !t.category ? 'Kategória nélkül' : (cat(t.category) || {}).grp || 'Egyéb';
const portion = (t, p) => { const s = shareOf(t); return s.includes(p) ? val(t) / s.length : 0; };
const sum = (list, fn = val) => list.reduce((a, t) => a + fn(t), 0);
// ---- closed years: the main sheet keeps monthly summary rows, the items live in a separate archive sheet ----
const isSummary = t => String(t.accountId || '').startsWith('archive:');
const archives = () => (S.settings.archives || []);
const archiveOf = y => archives().find(a => a.year === String(y));
const ARC = {};   // year -> transactions loaded from that year's archive sheet
const shareKey = t => [...(t.sharedBy || [])].sort().join(',');
const sumKey = t => [t.date.slice(0, 7), t.payer, t.category || '', shareKey(t)].join('|');
function expand(items) {
  const out = [];
  for (const t of items) {
    const y = t.date.slice(0, 4);
    if (isSummary(t) && ARC[y]) out.push(...ARC[y].filter(a => counted(a) && sumKey(a) === sumKey(t)));
    else out.push(t);
  }
  return out;
}
function archiveNote(items) {
  const ys = [...new Set(items.filter(isSummary).map(t => t.date.slice(0, 4)))].filter(y => !ARC[y]);
  return ys.length ? `<p class="note sun small">A ${ys.join(', ')}. év le van zárva, itt havi összesítések látszanak. <button class="b small" data-act="loadArc" data-y="${h(ys.join(','))}">Tételek betöltése az archívumból</button></p>` : '';
}

// Each person keeps one colour everywhere (chips, charts, balances).
const PCOLORS = ['#1f6f78', '#d9822b', '#7a4fa0', '#2f8f4e', '#c2416b', '#3f63b5', '#8a6d1f', '#5b6b7a'];
const pcolor = id => PCOLORS[Math.max(0, S.people.findIndex(p => p.id === id)) % PCOLORS.length];
const pdot = id => `<span class="dot" style="--pc:${pcolor(id)}"></span>`;
const initials = n => { const w = String(n || '?').trim().split(/\s+/); return (w.length > 1 && !/^\d/.test(w[0]) ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); };
const empty = (title, text = '', actions = '') => `<div class="empty"><b>${title}</b>${text}${actions ? `<div class="row">${actions}</div>` : ''}</div>`;
const emptyPeriod = key => empty('Nincs kiadás ebben az időszakban.', '<div class="small">Válassz másik hónapot, vagy nézd a teljes időszakot.</div>', `<button class="b small" data-act="preset" data-k="${h(key)}" data-p="all">Teljes időszak</button>`);

let DB = null, opening = false, startMsg = '';
// Friendly explanation when a remembered household can't be opened.
function goneMsg(x) {
  const st = x && x.status;
  if (st === 404 || st === 410) return 'A legutóbb megnyitott háztartás táblázata már nem érhető el: törölték, kukába került, vagy megszűnt a hozzáférésed. Válassz egy másikat, vagy hozz létre újat.';
  if (st === 403) return 'Ehhez a háztartáshoz már nincs hozzáférésed. Kérd meg a tulajdonost, hogy ossza meg veled újra, vagy válassz másikat.';
  return 'Nem sikerült megnyitni a háztartást: ' + ((x && x.message) || x) + ' Válassz másikat, vagy próbáld újra.';
}
async function openFailed(x) {
  localStorage.removeItem('hz-sheet'); DB = null; S = null; accessCache = null;
  startMsg = goneMsg(x);
  showStart(Auth.valid() ? 'household' : 'login');
}
// ---- saving / loading indicator ----
let pending = 0, lastSaved = null, syncErr = false;
function setSync(state) {
  const txt = { loading: 'Betöltés…', saving: 'Mentés…', error: 'Nem sikerült menteni' }[state]
    || (lastSaved ? 'Mentve ' + lastSaved.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' }) : (S && S.demo ? 'Próba mód' : 'Naprakész'));
  document.querySelectorAll('[data-sync]').forEach(el => { el.className = 'sync ' + (state || ''); el.textContent = txt; });
}
async function call(op, ...args) {
  const reading = ['loadAll', 'listAccess', 'allTx', 'loadArchiveTx'].includes(op);
  pending++; setSync(reading ? 'loading' : 'saving');
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { const r = await DB[op](...args); if (!reading) { lastSaved = new Date(); syncErr = false; } return r; }
      catch (e) {
        if (e.needAuth && attempt === 0) {
          const ok = await modal('Újra be kell jelentkezni', '<p>A Google-bejelentkezés óránként lejár. Kattints a folytatáshoz, a módosításod nem vész el.</p>', 'Folytatás');
          if (ok) { try { await Auth.signIn(''); continue; } catch (x) { /* fall through */ } }
        }
        syncErr = !reading;
        if (opening) throw e;
        if (e.status === 404 || e.status === 410) { toast('A háztartás táblázata már nem érhető el (törölték, vagy megszűnt a hozzáférésed).', { err: true, action: { label: 'Másik háztartás', fn: () => { localStorage.removeItem('hz-sheet'); DB = null; accessCache = null; showStart('household'); } } }); throw e; }
        toast((reading ? 'Nem sikerült betölteni: ' : 'Nem sikerült menteni: ') + (e.message || e), { err: true, action: { label: 'Adatok újratöltése', fn: () => refresh() } });
        throw e;
      }
    }
  } finally { pending--; if (!pending) setSync(syncErr ? 'error' : ''); }
}
let toastT;
// toast(msg) | toast(msg, true) for errors | toast(msg, { err, action: { label, fn } })
function toast(msg, o) {
  if (typeof o !== 'object' || !o) o = { err: !!o };
  const el = document.getElementById('toast');
  const ms = o.action ? 8000 : o.err ? 7000 : 3500;
  el.innerHTML = `${o.err ? '' : `<svg class="tcheck" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m7.5 12.3 3 3 6-6.3"/></svg>`}<span>${h(msg)}</span>${o.action ? `<button type="button">${h(o.action.label)}</button>` : ''}<i class="tbar" style="animation-duration:${ms}ms"></i>`;
  el.className = o.err ? 'err' : ''; el.hidden = false; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  if (o.action) el.querySelector('button').onclick = () => { el.hidden = true; o.action.fn(); };
  clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, ms);
}
function modal(title, body, okLabel = 'Rendben', danger = false) {
  return new Promise(res => {
    const el = document.getElementById('modal'), back = document.activeElement;
    el.innerHTML = `<div class="mbox" role="dialog" aria-modal="true" aria-labelledby="mTitle"><h3 id="mTitle">${title}</h3><div>${body}</div><div class="row end" style="margin-top:18px">
      <button class="b" id="mNo">Mégse</button><button class="b p ${danger ? 'd' : ''}" id="mYes">${okLabel}</button></div></div>`;
    el.hidden = false;
    const close = v => { el.hidden = true; el.innerHTML = ''; document.removeEventListener('keydown', key); if (back && back.focus) back.focus(); res(v); };
    const key = e => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', key);
    el.onclick = e => { if (e.target === el) close(null); };
    const inp = el.querySelector('input[type=text]');
    if (inp) { inp.focus(); inp.select(); inp.onkeydown = e => { if (e.key === 'Enter') close(inp.value); }; }
    else el.querySelector('#mYes').focus();
    el.querySelector('#mNo').onclick = () => close(null);
    el.querySelector('#mYes').onclick = () => close(inp ? inp.value : true);
  });
}

// Where an item's category came from: 'manual' (set by hand, never overwritten), 'rule', 'bank' (bank-category mapping) or '' (none).
// Older items have no record, so it is worked out: if it matches the current rule or bank mapping it counts as automatic, otherwise as manual.
function catSource(t) {
  if (t.catSrc) return t.catSrc;
  if (!t.category) return '';
  const r = ruleOf(t); if (r && r.category === t.category) return 'rule';
  const bm = t.bankCat && catMapOf(acct(t.accountId))[t.bankCat]; if (bm && bm === t.category) return 'bank';
  return 'manual';
}
// Rules win over the bank mapping, and both can replace each other's earlier choice, but a category set by hand always stays.
function applyRules(list, stats) {
  const changed = []; stats = stats || {};
  for (const t of list) {
    if (t.amount >= 0 || isSummary(t)) continue;
    const src = catSource(t), r = ruleOf(t);
    const bm = t.bankCat && catMapOf(acct(t.accountId))[t.bankCat]; const bank = bm && cat(bm) ? bm : null;
    const want = r ? r.category : bank, wsrc = r ? 'rule' : bank ? 'bank' : '';
    if (!want) continue;
    if (src === 'manual') { if (want !== t.category) stats.manual = (stats.manual || 0) + 1; continue; }
    const splitBefore = JSON.stringify([t.sharedBy || null, t.splitSrc || '']);
    const catChanged = want !== t.category;
    t.category = want; t.catSrc = wsrc;
    if (r && r.shared_by && r.shared_by.length) { if (t.splitSrc !== 'manual' && (t.splitSrc || !(t.sharedBy && t.sharedBy.length) || catChanged)) { t.sharedBy = useToShared(r.shared_by); t.splitSrc = 'rule'; } }
    else if (catChanged && t.splitSrc === 'rule') { t.sharedBy = null; t.splitSrc = ''; catDefault(t); }
    else catDefault(t);
    const splitChanged = JSON.stringify([t.sharedBy || null, t.splitSrc || '']) !== splitBefore;
    if (!catChanged && !splitChanged && src === wsrc) continue;
    if (catChanged) stats[wsrc] = (stats[wsrc] || 0) + 1; else if (splitChanged) stats.split = (stats.split || 0) + 1;
    changed.push({ id: t.id, category: t.category, catSrc: t.catSrc, sharedBy: t.sharedBy, splitSrc: t.splitSrc || '' });
  }
  return changed;
}
// Description rules: a rule with a note gives matching expenses that own description (noteSrc 'rule').
// A description set by hand (any note without noteSrc 'rule', or noteSrc 'manual' even when empty) is never replaced.
const noteRuleOf = t => S.rules.find(r => r.note && r.match && lc(t.desc).includes(lc(r.match)));
function applyNoteRules(list) {
  const ch = [];
  for (const t of list) {
    if (t.amount >= 0 || isSummary(t) || t.noteSrc === 'manual' || (t.note && t.noteSrc !== 'rule')) continue;
    const r = noteRuleOf(t), want = r ? r.note : '';
    if ((t.note || '') === want) continue;
    t.note = want; t.noteSrc = want ? 'rule' : '';
    ch.push({ id: t.id, note: t.note, noteSrc: t.noteSrc });
  }
  return ch;
}
const mergeCh = (a, b) => { const m = new Map(a.map(c => [c.id, { ...c }])); b.forEach(c => m.set(c.id, { ...(m.get(c.id) || {}), ...c })); return [...m.values()]; };
// Advance rules: a rule with adv = 'ask' (just mark it) or a friend-group id (preload the group, equal parts) marks matching
// expenses as advances to check. They wait on the Megelőlegezések page (auto: true) until confirmed. Removing one is remembered
// in settings.advNo, so the rule does not add it again.
const advRuleOf = t => S.rules.find(r => r.adv && r.match && lc(t.desc).includes(lc(r.match)));
async function advNoSet(txId, on) {
  const cur = (S.settings.advNo || []).filter(x => x !== txId), next = on ? [...cur, txId] : cur;
  if (next.length !== (S.settings.advNo || []).length || on) { S.settings.advNo = next; await call('setSetting', 'advNo', next); }
}
function advFromRule(t, r) {
  const g = r.adv !== 'ask' && fgroups().find(x => x.id === r.adv);
  const names = g ? g.members : [], per = names.length ? Math.round(hufOf(t) / (names.length + 1)) : 0;
  return { id: uid(), tx: t.id, auto: true, rule: r.id, items: names.map(n => ({ id: uid(), name: n, amount: per, paid: null })) };
}
async function applyAdvRules(list) {
  const have = advMap().byTx, no = new Set(S.settings.advNo || []), add = [];
  for (const t of list) {
    if (t.amount >= 0 || isSummary(t) || t.category === IGNORE || have.has(t.id) || no.has(t.id)) continue;
    const r = advRuleOf(t); if (r) add.push(advFromRule(t, r));
  }
  if (add.length) { S.settings.advances = [...(S.settings.advances || []), ...add]; await call('setSetting', 'advances', S.settings.advances); }
  return add.length;
}
// Runs the rules on every item, saves, and says what happened.
async function runRules(prefix = '') {
  const snap = new Map(S.tx.map(t => [t.id, { id: t.id, category: t.category, catSrc: t.catSrc || '', sharedBy: t.sharedBy || null, splitSrc: t.splitSrc || '', note: t.note || '', noteSrc: t.noteSrc || '' }]));
  const advBefore = S.settings.advances || [];
  const st = {}, ch0 = applyRules(S.tx, st), nch = applyNoteRules(S.tx), ch = mergeCh(ch0, nch); st.note = nch.length;
  if (ch.length) { await call('updateTxMany', ch); if (ui.page === 'tx') ch.forEach(c => ui.keep.add(c.id)); }
  const since = Parse.ymd(new Date(Date.now() - ADV_DAYS * 864e5));
  st.adv = await applyAdvRules(S.tx.filter(t => t.date >= since));
  const parts = [];
  if (st.rule) parts.push(`${st.rule} tétel kapott kategóriát szabályból`);
  if (st.bank) parts.push(`${st.bank} a bank kategóriájából`);
  if (st.split) parts.push(`${st.split} tételnél frissült, kik használják`);
  if (st.note) parts.push(`${st.note} tételnél frissült a leírás szabályból`);
  if (st.adv) parts.push(`${st.adv} tétel megelőlegezésnek jelölve (ellenőrizd a Baráti elszámolások oldalon)`);
  let msg = parts.length ? parts.join(', ') + '.' : 'Nincs változás: minden tétel már a szabályok szerint áll.';
  if (st.manual) msg += ` ${st.manual} tételnél egy szabály mást mondana, de azt kézzel állítottad be, ezért nem írtam felül.`;
  const back = ch.map(c => snap.get(c.id));
  toast((prefix ? prefix + ' ' : '') + msg, ch.length || st.adv ? { action: { label: 'Visszavonás', fn: async () => {
    back.forEach(b => Object.assign(S.tx.find(t => t.id === b.id), b)); if (back.length) await call('updateTxMany', back);
    if (st.adv) { S.settings.advances = advBefore; await call('setSetting', 'advances', advBefore); }
    toast('Visszaállítva.'); render(); } } } : undefined);
  return ch.length + (st.adv || 0);
}
const bankMap = () => S.settings.bankCatMap || DEFAULT_BANKCAT_MAP;
// Each account has its own bank-category matching; OTP accounts start from the common OTP defaults.
const catMapOf = a => ({ ...(a && a.bank === 'OTP' ? bankMap() : {}), ...((a && a.catMap) || {}) });
const suggestKey = desc => (desc || '').toLowerCase().split('·').pop().replace(/[0-9*#/\\_:;,.()\[\]-]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 2).join(' ');

// ---------- period ----------
function presetRange(k) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  if (k === 'thisM') return [Parse.ymd(new Date(y, m, 1)), Parse.ymd(new Date(y, m + 1, 0))];
  if (k === 'lastM') return [Parse.ymd(new Date(y, m - 1, 1)), Parse.ymd(new Date(y, m, 0))];
  if (k === 'thisY') return [y + '-01-01', y + '-12-31'];
  if (k === 'last12') return [Parse.ymd(new Date(y, m - 11, 1)), Parse.ymd(new Date(y, m + 1, 0))];
  return ['', ''];
}
function monthOf(f, to) {
  if (!f || !to) return null;
  const [y, m] = f.split('-').map(Number);
  return (f.endsWith('-01') && to === Parse.ymd(new Date(y, m, 0))) ? { y, m: m - 1 } : null;
}
function periodLabel(f, to) {
  if (!f && !to) return 'Teljes időszak';
  const mo = monthOf(f, to);
  if (mo) return `${mo.y}. ${MONTHS[mo.m]}`;
  if (f && to && f.endsWith('-01-01') && to.endsWith('-12-31') && f.slice(0, 4) === to.slice(0, 4)) return f.slice(0, 4) + '. év';
  return `${fdate(f) || '…'} – ${fdate(to) || '…'}`;
}
// One period for every report page and Tranzakciók (ui.from/ui.to, remembered across pages and reloads).
const PERIOD_PAGES = ['overview', 'categories', 'people', 'tx', 'regular', 'advances'];
const usesPeriod = () => (PERIOD_PAGES.includes(ui.page) && !(ui.page === 'advances' && advTab() === 'sum')) || (ui.page === 'balance' && !ui.balAll);
function periodBar(key = 'rep') {
  const P = ui;
  const presets = [['thisM', 'Ez a hónap'], ['lastM', 'Előző hónap'], ['thisY', 'Idei év'], ['last12', '12 hónap'], ['all', 'Mind']];
  const active = presets.find(([k]) => { const [f, t] = presetRange(k); return f === P.from && t === P.to; });
  return `<div class="period gperiod"><div class="step"><button data-act="mstep" data-k="${h(key)}" data-d="-1" title="Előző hónap (← billentyű)" aria-label="Előző hónap">◀</button>
    <span class="lbl">${h(periodLabel(P.from, P.to))}</span>
    <button data-act="mstep" data-k="${h(key)}" data-d="1" title="Következő hónap (→ billentyű)" aria-label="Következő hónap">▶</button></div>
    <div class="segs">${presets.map(([k, l]) => `<button class="seg ${active && active[0] === k ? 'on' : ''}" data-act="preset" data-k="${h(key)}" data-p="${h(k)}">${l}</button>`).join('')}
    <details><summary class="${h(!active && monthOf(P.from, P.to) == null ? 'on' : '')}">Egyéni…</summary><div class="custom"><input type="date" data-pf="${h(key)}" data-w="from" value="${h(P.from)}" aria-label="Kezdete"> – <input type="date" data-pf="${h(key)}" data-w="to" value="${h(P.to)}" aria-label="Vége"></div></details></div>${periodWarn()}</div>`;
}
function setPeriod(key, f, to) {
  ui.from = f; ui.to = to; ui.catPage = 0; ui.pplPage = 0; ui.txF.page = 0; ui.keep.clear();
}

// ---------- shell ----------
document.getElementById('side').addEventListener('click', e => { const a = e.target.closest('[data-page]'); if (a) go(a.dataset.page); });
document.getElementById('tabbar').addEventListener('click', e => { const a = e.target.closest('[data-nav]'); if (a) go(a.dataset.nav); });
// Kimutatások: one menu item, the report pages are tabs inside it.
const REPORT_TABS = [['overview', 'Áttekintés'], ['categories', 'Témák'], ['people', 'Személyek'], ['regular', 'Rendszeres'], ['year', 'Éves']];
const REPORT_PAGES = [...REPORT_TABS.map(x => x[0]), 'balance'];
const navOf = pg => REPORT_PAGES.includes(pg) ? 'overview' : ({ advPre: 'advances', trip: 'advances', setPeople: 'more', accts: 'more', setCats: 'more', setData: 'more', welcome: 'more', import: 'more' }[pg] || pg);
const reportTabs = () => `<div class="reptabs" role="tablist">${REPORT_TABS.map(([k, l]) => `<button role="tab" aria-selected="${h(ui.page === k || (k === 'overview' && ui.page === 'balance'))}" class="rtab ${ui.page === k || (k === 'overview' && ui.page === 'balance') ? 'on' : ''}" data-go="${h(k)}">${l}</button>`).join('')}</div>`;
// "Több" on phones: everything that is not in the bottom bar.
function vMore() {
  const it = (pg, ic, l, sub, cls = '') => `<a class="moreit ${cls}" data-go="${h(pg)}">${icon(ic)}<span><b>${l}</b>${sub ? `<span class="sub">${sub}</span>` : ''}</span></a>`;
  return `<h1>Több</h1>
  <div class="morelist">${it('import', 'import', 'Importálás', 'Bankkivonat betöltése', 'edit-only')}</div>
  <h2 class="secth">Beállítások</h2>
  <div class="morelist">${S.role === 'admin' && !obDone() ? it('welcome', 'welcome', 'Első lépések', 'A háztartás beállítása lépésenként') : ''}${it('setPeople', 'setPeople', 'Személyek és meghívás', 'Ki tartozik a háztartásba, ki látja', 'edit-only admin-only')}${it('accts', 'accts', 'Számlák', 'Kártyák és bankszámlák', 'edit-only')}${it('setCats', 'setCats', 'Kategóriák és szabályok', 'Mi minek számít, automatikus besorolás', 'edit-only admin-only')}${it('setData', 'setData', 'Általános', 'Háztartás neve, adatok, archívum')}<a class="moreit" href="${GUIDE}" target="_blank" rel="noopener">${icon('help')}<span><b>Útmutató</b><span class="sub">Hogyan működik, lépésről lépésre</span></span></a></div>
  <div class="morelist">${S.demo ? '' : `<a class="moreit" data-act="hhSwitch">${icon('switch')}<span><b>Másik háztartás</b><span class="sub">${h(S.title || '')}</span></span></a><a class="moreit" data-act="refresh">${icon('refresh')}<span><b>Frissítés</b><span class="sub">Friss adatok betöltése a táblázatból</span></span></a>`}</div>`;
}
// The "Új" button: the three ways to add money, one tap away.
async function quickMenu() {
  const opt = (k, ic, t, d) => `<button type="button" class="qopt" data-q="${h(k)}"><span class="qic">${icon(ic)}</span><span><b>${t}</b><span class="sub">${d}</span></span></button>`;
  const el = document.getElementById('modal'), back = document.activeElement;
  el.innerHTML = `<div class="mbox qmenu" role="dialog" aria-modal="true" aria-labelledby="qmT"><h3 id="qmT">Mit rögzítesz?</h3>
    ${opt('cash', 'cash', 'Készpénzes költés', 'Összeg, kategória, ki használja')}
    ${opt('split', 'split', 'Szétosztott számla', 'Barátoknak is fizettél, és visszaadják')}
    ${opt('import', 'import', 'Kivonat importálása', 'Fájl a bankból')}
    <div class="row end" style="margin-top:6px"><button class="b" id="mNo">Mégse</button></div></div>`;
  el.hidden = false; el.querySelector('.qopt').focus();
  const r = await new Promise(res => {
    const key = e => { if (e.key === 'Escape') res(null); const k = { '1': 'cash', '2': 'split', '3': 'import' }[e.key]; if (k) res(k); };
    document.addEventListener('keydown', key);
    el.onclick = e => { const b = e.target.closest('[data-q]'); if (b) res(b.dataset.q); else if (e.target.id === 'mNo' || e.target === el) res(null); };
    el._off = () => document.removeEventListener('keydown', key);
  });
  el._off(); el.hidden = true; el.innerHTML = ''; el.onclick = null;
  if (r === 'cash') quickCash(); else if (r === 'split') advPreEdit(null); else if (r === 'import') go('import'); else if (back && back.focus) back.focus();
}
function go(page, opts = {}) {
  if (S && ((S.role === 'viewer' && EDIT_PAGES.includes(page)) || (S.role === 'member' && ADMIN_PAGES.includes(page)))) page = 'overview';
  ui.page = page; Object.assign(ui, opts);
  if (page !== 'tx') ui.keep.clear();
  render();
  document.getElementById('main').scrollTop = 0;
}
let lastPage = null, lastNums = [];
function render() {
  const nav = navOf(ui.page), side = REPORT_PAGES.includes(ui.page) ? 'overview' : ({ advPre: 'advances', trip: 'advances' }[ui.page] || ui.page);
  document.querySelectorAll('#side [data-page]').forEach(a => a.classList.toggle('on', a.dataset.page === side));
  document.querySelectorAll('#tabbar [data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === nav));
  const n = S.tx.filter(t => t.amount < 0 && !t.category).length;
  const na = (S.settings.advances || []).filter(a => a.auto || advOpen(a).length || (a.pre && !a.tx && preCands(a).length)).length + trips().filter(tr => tripStatus(tr).open.length).length;
  document.querySelectorAll('[data-badge]').forEach(b => { const v = b.dataset.badge === 'untag' ? n : na; b.hidden = !v; b.textContent = v; });
  const views = { more: vMore, advPre: vAdvPre, year: vYear, trip: vTrip, advances: vAdvances, regular: vRegular, overview: vOverview, balance: vBalance, categories: vCategories, people: vPeople, tx: vTx, import: vImport, setPeople: vSetPeople, setCats: vSetCats, accts: vAccts, setData: vSetData, welcome: vWizard };
  // A page that no longer exists (e.g. the old Súgó, remembered from an earlier visit) falls back to Áttekintés.
  if (typeof views[ui.page] !== 'function') ui.page = 'overview';
  const needsData = ['overview', 'balance', 'categories', 'people', 'regular'].includes(ui.page) && !S.tx.length;
  const wn = document.getElementById('wizNav'); if (wn) wn.hidden = !(S.role === 'admin' && !obDone());
  const fab = document.getElementById('fab'); if (fab) fab.hidden = S.canEdit === false || ui.page === 'welcome' || ui.page === 'advPre';
  document.body.classList.toggle('noedit', S.canEdit === false);
  const M = document.getElementById('main'), isRep = REPORT_PAGES.includes(ui.page) && !needsData, samePage = lastPage === ui.page;
  M.innerHTML = `<div class="wrap ${isRep ? 'rep' : ''} pg-${ui.page}">${needsData ? (S.role === 'admin' && !obDone() ? vWizard() : vWelcome()) : (isRep ? reportTabs() + (usesPeriod() ? periodBar() : '') + views[ui.page]() : withPeriod(views[ui.page]()))}</div>`;
  const on = document.querySelector('#side [data-page].on');
  document.getElementById('topTitle').textContent = isRep ? 'Kimutatások' : ui.page === 'more' ? 'Több' : on ? on.querySelector('.lb').textContent.trim() : 'Otthoni pénzügyek';
  juice(M, samePage);
  lastPage = ui.page;
  saveUi();
}
// Pages with their own title get the period picker right below it.
const withPeriod = html => !usesPeriod() ? html : /<\/h1>/.test(html) ? html.replace(/<\/h1>/, '</h1>' + periodBar()) : periodBar() + html;
// Feedback after a render: a new page grows its bars once; on the same page, changed totals count to their new value.
const calm = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const numOf = s => { const m = /^(−|-)?\s?([\d\s\u00a0\u202f]+)\s?Ft$/.exec((s || '').trim()); return m ? (m[1] ? -1 : 1) * +m[2].replace(/\D/g, '') : null; };
function juice(M, samePage) {
  const els = [...M.querySelectorAll('.stat .v, .hero .amt, td.n.tot, .bigsum')], nums = els.map(e => numOf(e.textContent));
  if (calm()) { lastNums = nums; return; }
  if (!samePage) { M.classList.remove('enter'); void M.offsetWidth; M.classList.add('enter'); clearTimeout(M._t); M._t = setTimeout(() => M.classList.remove('enter'), 900); }
  else if (lastNums.length === nums.length) els.forEach((e, i) => {
    const a = lastNums[i], b = nums[i]; if (a == null || b == null || a === b) return;
    const t0 = performance.now(), D = 520, ease = x => 1 - Math.pow(1 - x, 3);
    e.classList.add('tick');
    const step = t => { const k = Math.min(1, (t - t0) / D); e.textContent = fmt(Math.round(a + (b - a) * ease(k))); if (k < 1) requestAnimationFrame(step); else { e.textContent = fmt(b); e.classList.remove('tick'); } };
    requestAnimationFrame(step);
  });
  lastNums = nums;
}
const personOpts = (sel, blank) => (blank ? `<option value="">${blank}</option>` : '') + S.people.map(p => `<option value="${h(p.id)}" ${p.id === sel ? 'selected' : ''}>${h(p.name)}</option>`).join('');
// "Kihagyva" is a system category: never counted. It goes last, after a divider, so it is not mistaken for a normal one.
const catOpts = sel => `<option value="">– válassz –</option>` + groups().map(g => `<optgroup label="${h(g)}">` + S.categories.filter(c => c.grp === g && c.id !== IGNORE).map(c => `<option value="${h(c.id)}" ${c.id === sel ? 'selected' : ''}>${h(c.name)}</option>`).join('') + '</optgroup>').join('')
  + `<option disabled>──────────────</option><option value="${h(IGNORE)}" ${sel === IGNORE ? 'selected' : ''}>⊘ Kihagyva (nem számít)</option>`;
function pager(total, page, key) {
  const pages = Math.ceil(total / PAGE);
  if (pages <= 1) return '';
  return `<div class="pager small"><span class="mute">${page * PAGE + 1}–${Math.min(total, (page + 1) * PAGE)} / ${total}</span>
    <button class="b small" data-act="page" data-k="${h(key)}" data-d="-1" ${page <= 0 ? 'disabled' : ''}>Előző</button>
    <span class="mute">${page + 1}. / ${pages} oldal</span>
    <button class="b small" data-act="page" data-k="${h(key)}" data-d="1" ${page >= pages - 1 ? 'disabled' : ''}>Következő</button></div>`;
}
// Why a report shows less (or more) than the bank amount: a trip or a bill split with friends.
const shareNote = t => {
  if (t.virt || t.virtBy) return `<div class="sub">Közös program: ${h(t.trip.name)}. ${h(t.virtBy)} fizette (${fmt(t.full)}), ebből a tiétek ${fmt(val(t))}</div>`;
  const tr = tripOf(t), a = advOf(t); if (t.amount >= 0 || (!tr && !a)) return '';
  return `<div class="sub">${tr ? `Közös program: ${h(tr.name)}` : 'Szétosztott számla'}, a bankban ${fmt(hufOf(t))}, ebből a tiétek ${fmt(val(t))}</div>`; };
function itemTable(items, valFn, page, key, keepOrder) {
  const note = keepOrder ? '' : archiveNote(items);
  items = keepOrder ? items : expand(items).sort((a, b) => b.date.localeCompare(a.date));
  const shown = items.slice(page * PAGE, (page + 1) * PAGE);
  return `<table class="itl"><tr><th>Dátum</th><th>Leírás</th><th>Fizette</th><th>Kié</th><th class="n">Összeg</th></tr>
    ${shown.map(t => `<tr><td style="white-space:nowrap">${fdate(t.date)}</td><td>${h(dsc(t))}${shareNote(t)}</td><td style="white-space:nowrap">${t.virtBy ? h(t.virtBy) : pdot(t.payer) + h(pname(t.payer))}</td><td class="small mute">${t.virtBy ? h(shareOf(t).map(pname).join(', ')) : isShared(t) ? 'közös: ' + shareOf(t).map(pname).map(h).join(', ') : 'saját'}</td><td class="n">${fmt(valFn(t))}</td></tr>`).join('')}
  </table>${pager(items.length, page, key)}${note}`;
}
const barRow = (label, v, max, extra = '', attrs = '') => `<tr class="${h(attrs ? 'click' : '')}" ${attrs}><td>${label}</td><td style="width:40%"><div class="barw"><div class="bar" style="width:${max ? v / max * 100 : 0}%"></div></div></td>${extra}<td class="n">${fmt(v)}</td></tr>`;

function vWelcome() {
  if (S.canEdit === false) return `<h1>Üdv!</h1><p class="lead">Ebben a háztartásban még nincs adat. Amint a többiek feltöltik a kiadásokat, itt látod a kimutatásokat.</p>`;
  const done1 = S.accounts.length > 0;
  return `<h1>Üdv a háztartásban!</h1><p class="lead">Még nincs adat. Három lépés, és megvannak az első kimutatások.</p>
  <div class="card"><div class="steps">
    <span class="n">1</span><span>${done1 ? '<span class="pos">Kész: </span>' : ''}${S.role === 'admin' ? 'A <a class="lnk" data-go="setPeople">Személyek</a> oldalon írd át a neveket, a' : 'A'} <a class="lnk" data-go="accts">Számlák</a> oldalon pedig vedd fel a bankkártyákat (kié melyik).</span>
    <span class="n">2</span><span>Az <a class="lnk" data-go="import">Importálás</a> oldalon töltsd be a bankok kivonatfájljait (CSV vagy Excel).</span>
    <span class="n">3</span><span>A <a class="lnk" data-go="tx">Tranzakciók</a> oldalon add meg a kategóriát, és hogy kik használják az adott dolgot.</span>
  </div><div class="row" style="margin-top:16px"><button class="b p" data-go="${h(done1 ? 'import' : 'accts')}">${done1 ? 'Kivonat importálása' : 'Első kártya felvétele'}</button></div></div><p class="small mute">${S.demo ? 'Próba mód: az adatok csak ebben a böngészőben vannak.' : 'Minden adat a saját Google Drive-odban lévő táblázatban van: ' + h(S.title)}</p>`;
}

// ---------- FIRST-RUN GUIDE ----------
// Progress lives in settings.onboard {step, done}. Households that already have data and never saw the guide count as done.
const ob = () => S.settings.onboard || {};
const obDone = () => !!ob().done || (S.tx.length > 0 && ob().step === undefined);
async function setOb(o) { S.settings.onboard = { ...ob(), ...o }; await call('setSetting', 'onboard', S.settings.onboard); }
const WIZ = [['people', 'Kik vagytok?'], ['accts', 'Kártyák és számlák'], ['import', 'Első kivonat'], ['done', 'Kész']];
function vWizard() {
  const step = Math.max(0, Math.min(ob().step || 0, WIZ.length - 1)), k = WIZ[step][0];
  const bar = `<ol class="wiz">${WIZ.map(([, l], i) => `<li class="${h(i < step ? 'ok' : i === step ? 'on' : '')}"><button type="button" data-act="wizGo" data-v="${h(i)}"><span class="n">${i < step ? '✓' : i + 1}</span>${l}</button></li>`).join('')}</ol>`;
  let body = '';
  if (k === 'people') body = `<h2>Kik élnek a háztartásban?</h2>
    <p class="small">Írd be mindenkinek a nevét, aki a közös költésekben részt vesz. A közös tételeket köztük osztja el az app. Google-fiók nem kell hozzá, a meghívást később is elintézheted a <b>Személyek és meghívás</b> oldalon.</p>
    <table>${S.people.map(p => `<tr><td style="width:34px">${pdot(p.id)}</td><td><input type="text" data-act="pname" data-id="${h(p.id)}" value="${h(p.name)}" aria-label="Név" style="width:100%;max-width:320px"></td><td class="n">${S.people.length > 1 && !S.tx.some(t => t.payer === p.id) && !S.accounts.some(a => a.owner === p.id) ? `<button class="x" data-act="delPerson" data-id="${h(p.id)}" title="Eltávolítás" aria-label="Eltávolítás">✕</button>` : ''}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:10px"><button class="b small" data-act="addPerson">+ Még valaki</button></div>`;
  if (k === 'accts') body = `<h2>Milyen kártyákkal fizettek?</h2>
    <p class="small">Vegyél fel minden bankkártyát vagy számlát, amelyről a háztartás költ, és add meg, kié. Ami egy kártyáról ment, az a gazdája kiadásaként számít. A készpénzt nem kell felvenni, azt a jobb alsó <b>+</b> gombbal rögzítheted.</p>
    ${S.accounts.length ? `<table>${S.accounts.map(a => `<tr><td>${pdot(a.owner)}<b>${h(a.name)}</b></td><td class="small mute">${h(a.bank)}, ${h(pname(a.owner))}</td><td class="n"><button class="x" data-act="delAcct" data-id="${h(a.id)}" title="Törlés" aria-label="Törlés">✕</button></td></tr>`).join('')}</table>` : ''}
    <div class="fields" style="margin-top:12px"><label>Név<input type="text" id="naName" placeholder="pl. ${h((S.people[0] || {}).name || 'Saját')} OTP kártya"></label><label>Bank<select id="naBank">${['OTP', 'Erste', 'Wise', 'Revolut', 'Egyéb'].map(b => `<option>${b}</option>`).join('')}</select></label><label>Kié<select id="naOwner">${personOpts((myPerson() || S.people[0] || {}).id)}</select></label><div class="act"><button class="b p" data-act="addAcct" data-wiz="1">Hozzáadás</button></div></div>`;
  if (k === 'import') { const n = S.tx.filter(t => !isSummary(t)).length; body = `<h2>Töltsd be az első kivonatot</h2>
    <p class="small">A netbankban vagy a bank appjában keresd a <b>számlatörténet exportálása</b> lehetőséget (CSV vagy Excel). Az OTP-nél és az Erstében a netbank tranzakciós listájánál, a Revolutnál és a Wise-nál a kivonat (Statement) menüben találod. Az első importnál megadod, melyik oszlop mit jelent, és ezt az app megjegyzi.</p>
    ${n ? `<p class="note small"><b>✓ ${n} tétel már bent van.</b> Importálhatsz még, vagy mehetsz tovább.</p>` : ''}
    <div class="row"><button class="b ${n ? '' : 'p'}" data-act="wizImport">Importálás megnyitása</button>${S.accounts.length ? '' : '<span class="small warn">Előbb vegyél fel legalább egy kártyát (2. lépés).</span>'}</div>
    <p class="small mute">Ha most nincs kéznél kivonat, ugorj tovább, és később az <b>Importálás</b> menüben pótolhatod.</p>`; }
  if (k === 'done') body = `<h2>Kész is! Pár tipp a folytatáshoz</h2>
    <div class="steps"><span class="n">1</span><span>A <a class="lnk" data-go="tx">Tranzakciók</a> oldalon add meg a besorolatlan tételek kategóriáját, és hogy kik használják. A <b>Megjegyez</b> gombbal szabály lesz belőle, így legközelebb magától megy.</span>
    <span class="n">2</span><span>A <a class="lnk" data-go="setCats">Kategóriák és szabályok</a> oldalon beállíthatod, melyik kategória alapból kié (például a közművek mindenkié).</span>
    <span class="n">3</span><span>A <a class="lnk" data-go="setPeople">Személyek és meghívás</a> oldalon meghívhatod a családot, hogy ők is lássák vagy töltsék a kiadásokat.</span>
    <span class="n">4</span><span>Ha elakadsz, az oldalak címe melletti <b>?</b> röviden elmagyarázza, mi mire való, a teljes <a class="lnk" href="${GUIDE}" target="_blank" rel="noopener">Útmutató</a> pedig lépésről lépésre végigvezet.</span></div>`;
  const last = step === WIZ.length - 1;
  return `<h1>Első lépések</h1><p class="lead">Négy rövid lépés, és kész a háztartásod. Bármikor abbahagyhatod: legközelebb innen folytatod.</p>${bar}
  <div class="card">${body}
    <div class="row" style="margin-top:18px">${step ? '<button class="b" data-act="wizStep" data-d="-1">Vissza</button>' : ''}<span class="spacer"></span>${last ? '' : '<a class="lnk small" data-act="wizSkip">Kihagyom a bevezetőt</a>'}<button class="b p" data-act="${h(last ? 'wizFinish' : 'wizStep')}" data-d="1">${last ? 'Befejezés' : 'Tovább'}</button></div></div>`;
}

// ---------- QUICK CASH ENTRY ----------
async function quickCash() {
  const el = document.getElementById('modal'), back = document.activeElement;
  const me = (myPerson() || S.people[0] || {}).id;
  const st = { use: 'cat', payer: me };
  const pills = () => `<button type="button" class="chip ${st.use === 'cat' ? 'on' : ''}" data-u="cat" title="A kategória alapértéke dönt">Kategória szerint</button><button type="button" class="chip payer ${st.use === 'payer' ? 'on' : ''}" data-u="payer">Aki fizette</button><button type="button" class="chip all ${st.use === 'all' ? 'on' : ''}" data-u="all">Mindenki</button>${S.people.map(p => { const on = Array.isArray(st.use) && st.use.includes(p.id); return `<button type="button" class="chip ${on ? 'on' : ''}" style="--pc:${pcolor(p.id)}" data-u="${h(p.id)}">${h(p.name)}</button>`; }).join('')}`;
  el.innerHTML = `<div class="mbox qcash" role="dialog" aria-modal="true" aria-labelledby="qcT"><h3 id="qcT">Készpénzes költés</h3>
    <div class="qamt"><input type="text" id="qcAmt" inputmode="decimal" placeholder="0" autocomplete="off" aria-label="Összeg"><span>Ft</span></div>
    <label class="ql">Kategória<select id="qcCat">${catOpts('')}</select></label>
    <label class="ql"><span>Mire? <span class="mute" style="font-weight:400">(nem kötelező)</span></span><input type="text" id="qcDesc" placeholder="pl. piac, fodrász"></label>
    <div class="ql">Ki használja?<div class="pills" id="qcUse">${pills()}</div></div>
    <div class="qrow"><label class="ql">Ki fizette<select id="qcPayer">${personOpts(me)}</select></label><label class="ql">Mikor<input type="date" id="qcDate" value="${h(today())}"></label></div>
    <div class="row end" style="margin-top:14px"><button type="button" class="lnk small" id="qcPre" style="background:none;border:0;cursor:pointer;margin-right:auto;text-align:left">Barátoknak is fizetted? Szétosztott számla előre</button><button class="b" id="mNo">Mégse</button><button class="b p" id="mYes">Mentés</button></div></div>`;
  el.hidden = false; document.getElementById('qcAmt').focus();
  document.getElementById('qcUse').onclick = e => { const b = e.target.closest('[data-u]'); if (!b) return; const u = b.dataset.u; if (['cat', 'payer', 'all'].includes(u)) st.use = u; else { let x = Array.isArray(st.use) ? st.use : []; x = x.includes(u) ? x.filter(y => y !== u) : [...x, u]; st.use = x.length ? x : 'cat'; } document.getElementById('qcUse').innerHTML = pills(); };
  const res = await new Promise(res => {
    const key = e => { if (e.key === 'Escape') { document.removeEventListener('keydown', key); res(null); } if (e.key === 'Enter' && e.target.id === 'qcAmt') { e.preventDefault(); document.getElementById('qcCat').focus(); } };
    document.addEventListener('keydown', key);
    el.onclick = e => { if (e.target.id === 'qcPre') { document.removeEventListener('keydown', key); res('pre'); return; } if (e.target.id === 'mNo' || e.target === el) { document.removeEventListener('keydown', key); res(null); } if (e.target.id === 'mYes') {
      const amt = Parse.amount(document.getElementById('qcAmt').value);
      if (!amt) { toast('Írd be az összeget.', true); document.getElementById('qcAmt').focus(); return; }
      document.removeEventListener('keydown', key);
      res({ amt: Math.abs(amt), cat: document.getElementById('qcCat').value || null, desc: document.getElementById('qcDesc').value.trim(), payer: document.getElementById('qcPayer').value, date: document.getElementById('qcDate').value || today() });
    } };
  });
  el.hidden = true; el.innerHTML = ''; el.onclick = null; if (back && back.focus) back.focus();
  if (!res) return;
  if (res === 'pre') { advPreEdit(null); return; }
  const nt = { id: uid(), accountId: 'manual', payer: res.payer, date: res.date, amount: -res.amt, currency: 'HUF', desc: res.desc || (res.cat ? 'Készpénz: ' + catName(res.cat) : 'Készpénzes költés'), category: res.cat, sharedBy: null, splitSrc: '', manual: true };
  if (st.use === 'payer') { nt.splitSrc = 'manual'; }
  else if (st.use === 'all') { nt.sharedBy = S.people.map(p => p.id); nt.splitSrc = 'manual'; }
  else if (Array.isArray(st.use)) { nt.sharedBy = st.use.length === 1 && st.use[0] === nt.payer ? null : [...st.use]; nt.splitSrc = 'manual'; }
  else if (nt.category) catDefault(nt);
  await call('addTx', [nt]); S.tx.push(nt);
  toast(`Rögzítve: ${fmt(res.amt)}${nt.category ? ', ' + catName(nt.category) : ''}.`, { action: { label: 'Visszavonás', fn: async () => { await call('deleteTx', nt.id); S.tx = S.tx.filter(x => x.id !== nt.id); render(); } } });
  render();
}

// ---------- HELP ----------
const helpQ = sec => `<a class="helpq" data-act="help" data-s="${h(sec)}" title="Mit jelent ez?" aria-label="Mit jelent ez?" role="button" tabindex="0">?</a>`;
const HELP = [
  ['start', 'Hogyan működik?', `<p>Az app a bankkivonatokból összegyűjti, ki mire költött, és kiszámolja, ki mennyit fizetett a közös dolgokból. Az adatok egy Google-táblázatban vannak, a te Google Drive-odon: az app csak azt a táblázatot látja, amit ő maga hozott létre, vagy amit megnyitottál vele.</p>
    <p>A menete: felveszed a személyeket és a kártyákat, betöltöd a kivonatokat, besorolod a tételeket (kategória, és hogy kik használják), és a kimutatások maguktól elkészülnek. Az <b>Első lépések</b> bevezető végigvezet ezen, az <b>Általános</b> oldalról újra megnyithatod.</p>`],
  ['import', 'Importálás', `<p>A bank appjából vagy netbankjából töltsd le a számlatörténetet CSV vagy Excel formában, és húzd be az Importálás oldalra. Előtte válaszd ki, melyik kártya kivonata. Az első alkalommal megadod, melyik oszlop a dátum, az összeg és a leírás, és ezt az app kártyánként megjegyzi.</p>
    <p>Ha ugyanazt az időszakot kétszer töltöd be, a már meglévő tételeket nem veszi fel újra. Egy rosszul sikerült importot a <b>Korábbi importok</b> listában egyben törölhetsz.</p>`],
  ['cats', 'Kategóriák és csoportok', `<p>Minden kiadás kap egy kategóriát (például Élelmiszer), a kategóriák pedig csoportokba tartoznak (például Étel). A kimutatások csoportonként és kategóriánként is összesítenek. A <b>Kategóriák</b> fülön a ⠿ fogantyúval húzva rendezheted őket, egy kategóriát másik csoportba is áthúzhatsz.</p>
    <p>A <b>⊘ Kihagyva</b> különleges kategória: ami ide kerül, az sehol nem számít bele a költésekbe. Ide valók például a saját számlák közötti átutalások és a megtakarítás.</p>`],
  ['split', 'Ki használja? A közös és a saját költés', `<p>Minden kiadásnál megadhatod, kik használják az adott dolgot. Ha egy ember, akkor az ő saját költése. Ha többen, akkor közös, és egyenlően oszlik meg köztük. Alapból annak a kiadása, aki fizette (akinek a kártyájáról ment).</p>
    <p>Hogy egy tétel kié, azt ez a sorrend dönti el:</p>
    <ol><li><b>Kézzel</b> a tételnél beállított érték mindig nyer.</li><li>Ha nincs ilyen, a <b>szabály</b>, ha megadja, kik használják.</li><li>Ha a szabály nem mondja meg, a <b>kategória alapértéke</b> (Kategóriák fül, „Ki használja” oszlop).</li><li>Ha az sincs: <b>aki fizette</b>.</li></ol>
    <p>A tételek alatt kis felirat mutatja, honnan jött a beállítás: „szabályból”, „a kategória alapértéke” vagy „kézzel állítva”.</p>`],
  ['rules', 'Szabályok', `<p>A szabályokkal a hasonló tételek maguktól kapnak kategóriát. Egy szabály egy mondat: <i>ha a leírásban szerepel ez a szöveg, akkor ez a kategória</i>, és ha kell, kik használják. A kis- és nagybetű nem számít.</p>
    <p>A szabályok felülírják a bank kategóriáját és a korábbi automatikus besorolást, de amit kézzel beállítottál, azt soha. Ha több szabály is illik, a listában előrébb álló nyer. A listában bármelyik részre kattintva helyben módosíthatsz, a <b>Részletek</b> gomb pedig megmutatja, mely tételekre illik, és ott állíthatod be a megelőlegezést is. A Tranzakciók oldalon a <b>Megjegyez</b> gomb is szabályt készít.</p>
    <p>A „ki használja” résznél a <b>Nincs</b> azt jelenti, hogy a szabály csak a kategóriát adja meg, a szétosztásról a kategória alapértéke dönt.</p>
    <p>Egy szabály <b>saját leírást</b> is adhat (például minden „CSOMAGKÉZBES” tétel „Futár” legyen). A szabály ilyenkor is a banki szöveget nézi, és a kézzel beírt leírásokat soha nem írja felül. A leírás ablakában (kattints egy tétel leírására) egy pipával azonnal ilyen szabályt készíthetsz.</p>`],
  ['bankcat', 'Banki kategóriák', `<p>Néhány bank (például az OTP) a kivonatban minden tételhez saját kategóriát ír, például „Vendéglátás”. A <b>Számlák</b> oldalon megadhatod, hogy ezek melyik kategóriának feleljenek meg. Ha egy tételre nincs szabály, ez alapján kap kategóriát. A lista az importokkal magától bővül.</p>`],
  ['incoming', 'Bejövő pénz', `<p>A bejövő tételeket (fizetés, visszautalás, feltöltés) az app mindig elmenti, de költésként sosem számolja. Kártyánként a <b>Számlák</b> oldalon kapcsolhatod ki, hogy látszódjanak-e. Bekapcsolva ezekből ismeri fel a megelőlegezések visszafizetéseit és a saját számlák közötti átvezetéseket.</p>`],
  ['balance', 'Ki következik?', `<p>A közös költéseknél nincs közös kassza: mindig valaki fizet a saját kártyájával. Az app összeadja, ki mennyit fizetett a közös dolgokból, és mennyi lett volna a része. Akinek a legkevesebbet fizetett a részéhez képest, az következik.</p>
    <p>Ha valaki átutal a másiknak, hogy kiegyenlítsék, azt ezen az oldalon rögzítheted, és beszámít az egyenlegbe.</p>`],
  ['units', 'Kasszák', `<p>Ha valakik együtt gazdálkodnak (például egy házaspár, vagy aki helyett rendszeresen más fizet), tedd őket egy kasszába a <b>Személyek és meghívás</b> oldalon. A <b>Ki következik?</b> oldal ilyenkor kasszák között számol: mindegy, hogy a kasszán belül kinek a kártyájáról ment a közös vásárlás, és az egymás közötti átutalásaik sem számítanak. A témák és a személyek szerinti kimutatások továbbra is személyenként mutatják, ki mire költött. Egy kassza állhat egy emberből is, alapból mindenki külön kasszán van.</p>`],
  ['advances', 'Szétosztott számlák', `<p>Ha kifizetsz valamit másoknak is (például egy közös pizzát a barátoknak), a Tranzakciók oldalon a 👥 gombbal megadhatod, ki mennyivel tartozik. A kimutatásokban csak a ti részetek számít.</p>
    <p>Ha még nincs bent a kivonat, <b>előre is felviheted</b> (Baráti elszámolások, „+ Előre felviszem”, vagy telefonon a + gomb ablakában): mit, mikor, mennyiért, és ki mennyivel tartozik. Import után az app a dátum és az összeg alapján felajánlja a hozzá illő banki tételt, és egy kattintással összekötöd. Addig „Banki tételre vár” jelzéssel látszik, a visszafizetéseket viszont már addig is követheted.</p>
    <p>A <b>Baráti elszámolások</b> oldal név vagy összeg alapján felajánlja a beérkező visszautalásokat (60 napon belül): „Ez az” gombbal párosíthatod, készpénznél a „Készpénzben megkaptam” gombot használd. A gyakori társaságot csoportként elmentheted, és egy kattintással betöltheted.</p>
    <p>Ha egy helyről mindig másoknak is rendelsz (például pizza a barátoknak), a szabály <b>Részletek</b> ablakában beállíthatod, hogy az ilyen tételeket magától megelőlegezésnek jelölje, akár egy elmentett társasággal, egyenlő részekkel. Ezek a Baráti elszámolások oldal tetején várnak jóváhagyásra. Amit ott „Nem az”-ként jelölsz, azt a szabály nem jelöli meg újra.</p>`],
  ['trips', 'Közös programok', `<p>Ha egy utazáson vagy közös programon (például Balaton, szilveszter) ti is és a barátok is fizettek, és a végén számoltok el, a Baráti elszámolások oldalon hozz létre egy <b>közös programot</b>. Egynapos programnál elég a kezdő dátum. Add meg a résztvevőket (a háztartásból és a barátokat, akár egy elmentett csoportból), a ti kiadásaitokat a kivonatból add hozzá a <b>+</b> jellel, a barátokét pedig a „Barát fizette” gombbal írd be.</p>
    <p>Minden tételnél választhatsz: egyenlően oszlik meg mindenki vagy csak néhányan között, vagy tételesen, összegekkel. Az <b>Elszámolás</b> a lehető legkevesebb utalást mutatja. A nektek járó vagy általatok küldött utalásokat ugyanúgy megkeresem a kivonatban, mint a megelőlegezéseknél. A kimutatásokban csak a ti tényleges részetek számít.</p>`],
  ['transfer', 'Belső átutalások', `<p>Ha a saját számláitok között mozgatsz pénzt (például OTP-ről Revolutra), az nem költés. Az app ezeket párosítja (egy kiadás és egy ugyanakkora bejövő tétel a háztartás egy másik számláján), illetve kulcsszavak és banknevek alapján felajánlja. A jelölt tételeket a Tranzakciók oldal <b>Belső átutalások</b> szűrőjében találod, a párjukkal együtt; ott a <b>Megszüntetés</b> linkkel vissza is vonhatod. Bármelyik tételt kézzel is megjelölheted a sora végén lévő <b>⇄</b> gombbal, és kiválaszthatod a másik oldalát. A felismerés szabályait a <b>Belső átutalás</b> fülön állíthatod.</p>`],
  ['cash', 'Készpénz', `<p>A készpénzes költés nem jelenik meg a kivonatban. Rögzítsd a jobb alsó sarokban lévő <b>+</b> gombbal: összeg, kategória, kik használják, és kész. Telefonon is pár másodperc.</p>`],
  ['regular', 'Rendszeres kiadások', `<p>Itt látod a rezsi alakulását (szól, ha egy hónap a szokásosnál jóval magasabb), és az <b>Előfizetések</b> kategóriájú tételeket havi és éves összesítéssel. Ami rendszeresen, hasonló összeggel ismétlődik, azt javaslatként felajánlja: a ✓ előfizetésnek jelöli (és szabályt készít), a ✕ végleg eltünteti a javaslatok közül (például banki díjaknál).</p>`],
  ['roles', 'Szerepkörök és meghívás', `<p>A <b>Személyek és meghívás</b> oldalon Google-fiók alapján hívhatod meg a családtagokat. Háromféle hozzáférés van:</p>
    <ul><li><b>Megtekintő</b>: csak a kimutatásokat látja.</li><li><b>Tag</b>: egy személyhez kötött, importálhat a saját kártyáira, besorolhat, szabályt készíthet.</li><li><b>Admin</b>: mindent beállíthat. A táblázat tulajdonosa mindig admin.</li></ul>
    <p>A barátoknak az appot is odaadhatod (Általános oldal): ők a saját háztartásukat a saját Drive-jukon kezelik, a ti adataitokat nem látják.</p>`],
  ['archive', 'Év lezárása', `<p>Ha egy év már lezárult, az <b>Általános</b> oldalon átteheted a tételeit egy külön archív táblázatba, így a fő táblázat gyors marad. A kimutatásokban az év havi összesítőként megmarad, és bármikor újranyithatod.</p>`],
  ['fx', 'Devizás tételek', `<p>Az euróban vagy más devizában fizetett tételek forintértékét az app egyszer, a tétel saját napjának hivatalos (EKB) árfolyamán rögzíti, és később sem számolja át. Ehhez csak a devizanemet és a dátumot kérdezi le, más adatot nem küld el. Ha egy napra nincs árfolyam, a tételre kattintva te is megadhatod.</p>`],
];
// The "?" next to a page title opens that part of the help in a small window; the full guide is a separate page (Útmutató).
const GUIDE = '../utmutato/';
const GUIDE_AT = { start: 'tartalom', import: 'kivonat', cats: 'besorolas', split: 'besorolas', rules: 'besorolas', bankcat: 'besorolas', incoming: 'besorolas', transfer: 'besorolas',
  balance: 'ki-kovetkezik', units: 'ki-kovetkezik', advances: 'baratok', trips: 'baratok', cash: 'keszpenz', roles: 'meghivas', regular: 'kimutatasok', fx: 'kimutatasok', archive: 'adatok' };
async function helpPop(sec) {
  const x = HELP.find(([k]) => k === sec) || HELP[0];
  const p = modal(x[1], `<div class="helppop">${x[2]}</div><p class="small" style="margin-bottom:0"><a class="lnk" href="${GUIDE}#${h(GUIDE_AT[x[0]] || 'tartalom')}" target="_blank" rel="noopener">Bővebben az útmutatóban</a></p>`, 'Értem');
  const no = document.getElementById('mNo'); if (no) no.remove();
  await p;
}

// ---------- OVERVIEW ----------
// Settlement units ("kasszák"): people who settle together, e.g. a couple. Everyone not in a unit is their own party.
const unitsCfg = () => (S.settings.units || []).filter(u => u.members && u.members.some(m => person(m)));
function parties() {
  const out = [], seen = new Set();
  for (const u of unitsCfg()) { const m = u.members.filter(x => person(x) && !seen.has(x)); if (!m.length) continue; m.forEach(x => seen.add(x)); out.push({ id: u.id, name: u.name || m.map(pname).join(' és '), members: m, unit: m.length > 1 }); }
  S.people.forEach(p => { if (!seen.has(p.id)) out.push({ id: p.id, name: p.name, members: [p.id], unit: false }); });
  return out;
}
const partyOf = (P, pid) => (P.find(x => x.members.includes(pid)) || {}).id;
const pdotP = x => pdot(x.members[0]);
function balances(f, to) {
  const P = parties(), paid = {}, share = {}, settle = {};
  P.forEach(p => { paid[p.id] = 0; share[p.id] = 0; settle[p.id] = 0; });
  for (const t of S.tx) {
    if (!counted(t) || !isShared(t) || !inRange(t.date, f, to)) continue;
    const v = val(t), s = shareOf(t), pp = partyOf(P, t.payer);
    if (pp && paid[pp] != null) paid[pp] += v;
    s.forEach(x => { const q = partyOf(P, x); if (q && share[q] != null) share[q] += v / s.length; });
  }
  for (const s of S.settlements) {
    if (!inRange(s.date, f, to)) continue;
    const a = partyOf(P, s.from_id), b = partyOf(P, s.to_id); if (a === b) continue;
    if (a && settle[a] != null) settle[a] += s.amount;
    if (b && settle[b] != null) settle[b] -= s.amount;
  }
  const net = {}; P.forEach(p => net[p.id] = paid[p.id] - share[p.id] + settle[p.id]);
  const order = [...P].sort((a, b) => net[a.id] - net[b.id]);
  return { paid, share, settle, net, order, P, byId: id => P.find(x => x.id === id) };
}
// Diverging bars: left of the line = still owes to the shared pot, right = the others owe them.
function divBars(B) {
  const max = Math.max(1, ...B.order.map(p => Math.abs(B.net[p.id])));
  return `<div class="div">${B.order.map(p => { const v = B.net[p.id], w = Math.abs(v) / max * 50; return `<span class="nm">${pdotP(p)}${h(p.name)}</span>
    <span class="track"><span class="seg2 ${v < 0 ? 'owe' : 'get'}" style="width:${Math.abs(v) < 0.5 ? 0 : Math.max(w, 1)}%"></span></span>
    <span class="amt">${v > 0.5 ? '+' : ''}${fmt(Math.abs(v) < 0.5 ? 0 : v)}</span>`; }).join('')}</div>`;
}
function nextPayerHero(B, compact) {
  const p = B.order[0], spread = B.net[B.order[B.order.length - 1].id] - B.net[p.id];
  const even = spread < 1;
  return `<section class="hero"><div><div class="q">Ki fizesse a következő közös vásárlást?</div>
    <div class="who">${even ? 'Bárki' : h(p.name)}</div>
    <p>${even ? 'Most mindenki egyenlően állja a közös kiadásokat.' : p.unit ? `${h(p.name)} fizettek eddig a legkevesebbet a közös dolgokból a részükhöz képest. Bármelyikük kártyája jó.` : `${h(p.name)} fizetett eddig a legkevesebbet a közös dolgokból a saját részéhez képest.`}${compact ? ' <a class="lnk" data-go="balance">Részletek</a>' : ''}</p></div>
    <div>${divBars(B)}<div class="divlegend"><span>még fizetnie kell</span><span>neki jár</span></div></div></section>`;
}
function vOverview() {
  const list = rtx().filter(t => counted(t) && inRange(t.date, ui.from, ui.to));
  const total = sum(list), shared = sum(list.filter(isShared));
  const untag = list.filter(t => !t.category).length;
  const B = balances('', '');
  const byG = {}; list.forEach(t => { const g = grpOf(t); byG[g] = (byG[g] || 0) + val(t); });
  const gs = Object.entries(byG).sort((a, b) => b[1] - a[1]);
  const gmax = Math.max(0, ...gs.map(x => x[1]));
  // last 12 months
  const d = new Date(); const ms = [];
  for (let i = 11; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); ms.push({ y: x.getFullYear(), m: x.getMonth(), key: Parse.ymd(x).slice(0, 7), v: 0 }); }
  rtx().forEach(t => { if (!counted(t)) return; const m = ms.find(m => m.key === t.date.slice(0, 7)); if (m) m.v += val(t); });
  const mmax = Math.max(1, ...ms.map(m => m.v));
  const short = v => v >= 1e6 ? (v / 1e6).toLocaleString('hu-HU', { maximumFractionDigits: 1 }) + ' M' : v >= 1000 ? Math.round(v / 1000) + ' e' : Math.round(v) + '';
  const selMonth = monthOf(ui.from, ui.to);
  return `<h1>Áttekintés</h1><p class="lead">A közös kassza állása és a kiválasztott időszak legfontosabb számai.</p>
  ${B.P.length > 1 ? nextPayerHero(B, true) : ''}
  ${coverageNote()}
  ${(() => { const sp = utilMonths().slice(-2).filter(m => m.spike).pop(); return sp ? `<p class="note warn">A közművek ${sp.y}. ${MONTHS[sp.m]} hónapban szokatlanul magasak: ${fmt(sp.v)}, ${Math.round((sp.v / sp.avg - 1) * 100)}%-kal több a szokásosnál. <a class="lnk" data-go="regular">Részletek</a></p>` : ''; })()}
  <div class="stats">
    <div class="stat"><div class="l">Összes kiadás</div><div class="v">${fmt(total)}</div></div>
    <div class="stat"><div class="l">Ebből közös</div><div class="v">${fmt(shared)}</div></div>
    <div class="stat"><div class="l">Ebből saját</div><div class="v">${fmt(total - shared)}</div></div>
    <div class="stat ${untag ? 'attn' : ''}"><div class="l">Kategória nélkül</div><div class="v">${untag ? untag + ' tétel' : 'Nincs'}</div>${untag ? `<button class="b small edit-only" data-act="reviewUntagged">Átnézem</button>` : ''}</div>
  </div>
  <div class="card"><h2>Témák</h2>${gs.length ? `<table>${gs.map(([g, v]) => barRow(h(g), v, gmax, `<td class="n mute small">${Math.round(v / (total || 1) * 100)}%</td>`, g === 'Kategória nélkül' ? 'data-act="reviewUntagged"' : `data-act="openGroup" data-g="${h(g)}"`)).join('')}</table>` : emptyPeriod('rep')}</div>
  <div class="card"><h2>Az elmúlt 12 hónap</h2><div class="months">${ms.map(m => `<div class="m ${selMonth && selMonth.y === m.y && selMonth.m === m.m ? 'sel' : ''}" data-act="openMonth" data-y="${h(m.y)}" data-m="${h(m.m)}" title="${m.y}. ${MONTHS[m.m]}: ${fmt(m.v)}"><span class="tip">${short(m.v)}</span><div class="col" style="height:${m.v / mmax * 100}%"></div><div class="ml">${MSHORT[m.m]}</div></div>`).join('')}</div>
    <p class="small mute" style="margin:10px 0 0">Kattints egy hónapra, és témák szerint látod, mire ment el.</p></div>
  ${list.length ? `<div class="card"><h2>Legnagyobb tételek</h2>${archiveNote(list)}<table>${expand(list).filter(t => !isSummary(t)).sort((a, b) => val(b) - val(a)).slice(0, 8).map(t => `<tr class="${h(S.canEdit === false || !S.tx.includes(t) ? '' : 'click')}" ${S.tx.includes(t) ? 'data-act="findTx"' : ''} data-q="${h((t.desc || '').slice(0, 40))}"><td class="small" style="white-space:nowrap">${fdate(t.date)}</td><td>${h(dsc(t))}<div class="sub">${pdot(t.payer)}${h(pname(t.payer))}, ${h(catName(t.category))}</div></td><td class="n">${fmt(val(t))}${t.currency && t.currency !== 'HUF' ? `<div class="small mute">${Math.abs(t.amount).toLocaleString('hu-HU')} ${h(t.currency)}</div>` : ''}</td></tr>`).join('')}</table></div>` : ''}`;
}

// ---------- YEAR SUMMARY (Éves összefoglaló): a year against the one before, by topic and category ----------
function vYear() {
  const ys = [...new Set(rtx().filter(counted).map(t => t.date.slice(0, 4)))].sort();
  const now = today(), cy = now.slice(0, 4);
  const y = ui.year && ys.includes(ui.year) ? ui.year : (ys.includes(cy) ? cy : ys[ys.length - 1] || cy), py = String(+y - 1);
  // The running year is compared with the same part of last year, so the numbers are fair.
  const cut = y === cy ? now.slice(5) : '12-31';
  const inY = (t, yy) => t.date.startsWith(yy) && t.date.slice(5) <= cut;
  const cur = rtx().filter(t => counted(t) && inY(t, y)), prev = rtx().filter(t => counted(t) && inY(t, py));
  const T = sum(cur), P = sum(prev), hasP = prev.length > 0;
  const pct = (a, b) => b > 0 ? Math.round((a / b - 1) * 100) : null;
  const delta = (a, b) => { if (!hasP) return '<span class="mute">–</span>'; const d = a - b, q = pct(a, b); return `<span class="${h(d > 0.5 ? 'neg' : d < -0.5 ? 'pos' : 'mute')}">${d > 0.5 ? '+' : d < -0.5 ? '−' : ''}${fmt(Math.abs(d))}${q != null && Math.abs(d) > 0.5 ? ` <span class="small">(${q > 0 ? '+' : ''}${q}%)</span>` : b <= 0 && a > 0 ? ' <span class="small">(új)</span>' : ''}</span>`; };
  const byC = (l) => { const m = {}; l.forEach(t => { const k = t.category || ''; m[k] = (m[k] || 0) + val(t); }); return m; };
  const cC = byC(cur), cP = byC(prev);
  const grpOf = k => k ? (cat(k) || {}).grp || 'Egyéb' : 'Kategória nélkül';
  const G = {}; new Set([...Object.keys(cC), ...Object.keys(cP)]).forEach(k => { const g = grpOf(k); (G[g] = G[g] || { c: 0, p: 0, cats: [] }); G[g].c += cC[k] || 0; G[g].p += cP[k] || 0; G[g].cats.push({ k, c: cC[k] || 0, p: cP[k] || 0 }); });
  const gl = Object.entries(G).sort((a, b) => b[1].c - a[1].c), gmax = Math.max(1, ...gl.map(([, v]) => Math.max(v.c, v.p)));
  const ms = MONTHS.map((_, i) => { const k = String(i + 1).padStart(2, '0'); return { i, c: sum(cur.filter(t => t.date.slice(5, 7) === k)), p: sum(prev.filter(t => t.date.slice(5, 7) === k)) }; });
  const mmax = Math.max(1, ...ms.map(m => Math.max(m.c, m.p))), nM = y === cy ? +now.slice(5, 7) : 12;
  const top = ms.slice(0, nM).reduce((a, m) => m.c > a.c ? m : a, { c: -1 });
  const moves = hasP ? Object.keys({ ...cC, ...cP }).map(k => ({ k, d: (cC[k] || 0) - (cP[k] || 0) })).filter(x => Math.abs(x.d) >= 1000).sort((a, b) => b.d - a.d) : [];
  const ppl = S.people.map(p => ({ p, c: sum(cur, t => portion(t, p.id)), pr: sum(prev, t => portion(t, p.id)) })).filter(x => x.c || x.pr);
  const short = v => v >= 1e6 ? (v / 1e6).toLocaleString('hu-HU', { maximumFractionDigits: 1 }) + ' M' : v >= 1000 ? Math.round(v / 1000) + ' e' : Math.round(v) + '';
  const yi = ys.indexOf(y);
  return `<h1>Éves összefoglaló</h1><p class="lead">Mire ment el a pénz egy év alatt, és mennyiben más, mint az előző évben.</p>
  <div class="period"><div class="step"><button data-act="yearStep" data-y="${h(ys[yi - 1] || '')}" ${yi > 0 ? '' : 'disabled'} aria-label="Előző év">◀</button><span class="lbl">${y}</span><button data-act="yearStep" data-y="${h(ys[yi + 1] || '')}" ${yi >= 0 && yi < ys.length - 1 ? '' : 'disabled'} aria-label="Következő év">▶</button></div>
    ${y === cy ? `<span class="small mute">Az idei év január 1. és ${fdate(now)} között, a tavalyi év ugyanezen időszakával összevetve.</span>` : ''}</div>
  ${archiveNote(cur.concat(prev))}
  <div class="stats"><div class="stat"><div class="l">Összes kiadás ${y}</div><div class="v">${fmt(T)}</div>${hasP ? `<div class="small">${delta(T, P)} ${py}-hoz képest</div>` : ''}</div>
    <div class="stat"><div class="l">${py}${y === cy ? ' (ugyanígy)' : ''}</div><div class="v">${hasP ? fmt(P) : '–'}</div></div>
    <div class="stat"><div class="l">Havi átlag</div><div class="v">${fmt(T / nM)}</div></div>
    <div class="stat"><div class="l">Legtöbb</div><div class="v">${top.c > 0 ? MONTHS[top.i] : '–'}</div>${top.c > 0 ? `<div class="small">${fmt(top.c)}</div>` : ''}</div></div>
  ${!cur.length ? `<div class="card">${empty(`${y}-ben még nincs kiadás.`)}</div>` : `
  <div class="card"><h2>Hónapról hónapra</h2><div class="months yearm">${ms.map(m => `<div class="m" title="${MONTHS[m.i]}: ${y}: ${fmt(m.c)}${hasP ? `, ${py}: ${fmt(m.p)}` : ''}"><span class="tip">${short(m.c)}</span><div class="pair">${hasP ? `<div class="col prev" style="height:${m.p / mmax * 100}%"></div>` : ''}<div class="col" style="height:${m.c / mmax * 100}%"></div></div><div class="ml">${MSHORT[m.i]}</div></div>`).join('')}</div>
    ${hasP ? `<p class="small mute" style="margin:10px 0 0"><span class="lg prev"></span> ${py} <span class="lg"></span> ${y}</p>` : ''}</div>
  <div class="card"><h2>Témák szerint</h2><p class="small mute" style="margin-top:0">Kattints egy témára a kategóriákért.</p>
    <table class="yeart"><tr><th>Téma</th><th class="n">${py}</th><th class="n">${y}</th><th class="n">Változás</th></tr>
    ${gl.map(([g, v], gi) => `<tr class="click grp" data-act="yearGrp" data-g="${h(gi)}"><td><b>${h(g)}</b><div class="ybars">${hasP ? `<div class="bar prev" style="width:${v.p / gmax * 100}%"></div>` : ''}<div class="bar" style="width:${v.c / gmax * 100}%"></div></div></td><td class="n mute">${hasP ? fmt(v.p) : '–'}</td><td class="n"><b>${fmt(v.c)}</b></td><td class="n">${delta(v.c, v.p)}</td></tr>
      ${(ui.yearOpen || []).includes(gi) ? v.cats.sort((a, b) => b.c - a.c).map(c => `<tr class="sub-row"><td style="padding-left:22px">${h(c.k ? catName(c.k) : 'Kategória nélkül')}</td><td class="n mute">${hasP ? fmt(c.p) : '–'}</td><td class="n">${fmt(c.c)}</td><td class="n">${delta(c.c, c.p)}</td></tr>`).join('') : ''}`).join('')}
    <tr class="tot"><td><b>Összesen</b></td><td class="n mute">${hasP ? fmt(P) : '–'}</td><td class="n"><b>${fmt(T)}</b></td><td class="n">${delta(T, P)}</td></tr></table></div>
  ${moves.length ? `<div class="card"><h2>A legnagyobb változások</h2><div class="cols2"><div><h3 class="small">Többet költöttetek</h3><table>${moves.filter(x => x.d > 0).slice(0, 5).map(x => `<tr><td>${h(x.k ? catName(x.k) : 'Kategória nélkül')}</td><td class="n neg">+${fmt(x.d)}</td></tr>`).join('') || '<tr><td class="mute small">semmire</td></tr>'}</table></div>
    <div><h3 class="small">Kevesebbet költöttetek</h3><table>${moves.filter(x => x.d < 0).reverse().slice(0, 5).map(x => `<tr><td>${h(x.k ? catName(x.k) : 'Kategória nélkül')}</td><td class="n pos">−${fmt(-x.d)}</td></tr>`).join('') || '<tr><td class="mute small">semmire</td></tr>'}</table></div></div></div>` : ''}
  ${ppl.length > 1 ? `<div class="card"><h2>Személyenként</h2><p class="small mute" style="margin-top:0">A saját vásárlás az övé, a közösből a ráeső rész.</p><table><tr><th>Személy</th><th class="n">${py}</th><th class="n">${y}</th><th class="n">Változás</th></tr>${ppl.map(x => `<tr><td>${pdot(x.p.id)}${h(x.p.name)}</td><td class="n mute">${hasP ? fmt(x.pr) : '–'}</td><td class="n">${fmt(x.c)}</td><td class="n">${delta(x.c, x.pr)}</td></tr>`).join('')}</table></div>` : ''}`}`;
}
// ---------- data coverage: each account's latest item, and whether the chosen period is fully imported ----------
const lastOf = id => S.tx.filter(t => t.accountId === id && !isSummary(t)).reduce((m, t) => t.date > m ? t.date : m, '');
const acctLabel = a => `${h(a.name)}${norm(a.name).includes(norm(pname(a.owner))) ? '' : ` (${h(pname(a.owner))})`}`;
// Accounts whose data ends more than 3 days before the end of the chosen period (or today). Accounts with no items, or with the
// warning switched off on Számlák (settings.noRemind), are left out.
function missingAccounts() {
  const end = !ui.to || ui.to > today() ? today() : ui.to, off = new Set(S.settings.noRemind || []);
  return S.accounts.filter(a => !off.has(a.id) && a.id !== 'manual').map(a => ({ a, last: lastOf(a.id) }))
    .filter(x => x.last && (new Date(end) - new Date(x.last)) / 864e5 > 3)
    .sort((x, y) => x.last.localeCompare(y.last));
}
// Small warning next to the period picker on every page, with the accounts that are not loaded until the period's end.
function periodWarn() {
  const l = missingAccounts(); if (!l.length) return '';
  const tip = `Nem teljes időszak. Ezeknél a számláknál korábban érnek véget a tételek: ${l.map(x => `${x.a.name} (${fdate(x.last)})`).join(', ')}`;
  return `<details class="pwarn"><summary title="${h(tip)}" aria-label="${h(tip)}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 2.8 19.5h18.4z"/><path d="M12 10v4.5"/><circle cx="12" cy="17" r=".6"/></svg><span>Nem teljes</span></summary>
    <div class="pop"><b>Nem teljes az időszak.</b> Ezeknél a számláknál korábban érnek véget a betöltött tételek:<ul>${l.map(x => `<li>${S.canEdit === false ? acctLabel(x.a) : `<a class="lnk" data-act="importAcct" data-id="${h(x.a.id)}">${acctLabel(x.a)}</a>`}: ${fdate(x.last)}</li>`).join('')}</ul></div></details>`;
}
function coverageNote() {
  const l = missingAccounts(); if (!l.length) return '';
  return `<div class="note sun small remind"><b>${h(periodLabel(ui.from, ui.to))}: még nem teljes.</b> ${l.length === 1 ? 'Ennél a számlánál' : 'Ezeknél a számláknál'} korábban véget érnek a betöltött tételek, ezért a számok kisebbek lehetnek a valósnál.
    <div class="rlist">${l.map(x => `<span class="rchip">${S.canEdit === false ? `<b>${acctLabel(x.a)}</b>` : `<button class="lnk" data-act="importAcct" data-id="${h(x.a.id)}">${acctLabel(x.a)}</button>`} <span class="mute">utolsó tétel: ${fdate(x.last)}</span></span>`).join('')}</div></div>`;
}
function lastImportsCard(accs) {
  if (!accs.length) return '';
  const rows = accs.map(a => ({ a, last: lastOf(a.id), imp: (S.settings.imports || []).filter(x => x.acct === a.id).map(x => x.at).sort().pop() })).sort((x, y) => (x.last || '').localeCompare(y.last || ''));
  return `<div class="card"><h2>Meddig vannak betöltve a számlák</h2><table><tr><th>Számla</th><th>Utolsó tétel</th><th>Utolsó import</th></tr>
    ${rows.map(r => `<tr><td>${acctLabel(r.a)}</td><td>${r.last ? `<b>${fdate(r.last)}</b>` : '<span class="mute">még nincs tétel</span>'}</td><td class="small mute">${r.imp ? fdate(Parse.ymd(new Date(r.imp))) : '–'}</td></tr>`).join('')}</table>
    <p class="small mute" style="margin-bottom:0">Az új kivonatot elég az utolsó tétel dátumától letölteni. Ha átfedés van, a már meglévő tételeket kihagyom.</p></div>`;
}
// ---------- BALANCE ----------
function vBalance() {
  const f = ui.balAll ? '' : ui.from, to = ui.balAll ? '' : ui.to;
  const B = balances(f, to);
  const deb = B.order.filter(p => B.net[p.id] < -0.5).map(p => ({ id: p.id, v: -B.net[p.id] }));
  const cre = [...B.order].reverse().filter(p => B.net[p.id] > 0.5).map(p => ({ id: p.id, v: B.net[p.id] }));
  const sug = []; let i = 0, j = 0;
  while (i < deb.length && j < cre.length) { const x = Math.min(deb[i].v, cre[j].v); sug.push({ from: deb[i].id, to: cre[j].id, v: Math.round(x) }); deb[i].v -= x; cre[j].v -= x; if (deb[i].v < 0.5) i++; if (cre[j].v < 0.5) j++; }
  return `<a class="back" data-go="overview">Áttekintés</a><h1>Ki következik? ${helpQ('balance')}</h1><p class="lead">Ki mennyit fizetett a közös dolgokból, és ehhez képest mennyi lett volna a része.</p>
  <div class="segs" style="margin-bottom:16px"><button class="seg ${ui.balAll ? 'on' : ''}" data-act="balAll" data-v="1">Kezdettől fogva</button><button class="seg ${!ui.balAll ? 'on' : ''}" data-act="balAll" data-v="0">Csak a választott időszak</button></div>
  <p class="small mute" style="margin:-6px 0 14px">${ui.balAll ? 'Az egyenleg a kezdetektől számít, az időszakválasztó itt nem számít.' : `Csak ${h(periodLabel(ui.from, ui.to))} közös költései és átutalásai számítanak. Az időszakot fent állíthatod.`}</p>
  ${nextPayerHero(B, false)}
  <div class="card"><h2>Részletesen</h2><table><tr><th>${B.P.some(x => x.unit) ? 'Kassza' : 'Személy'}</th><th class="n">Fizetett közös dolgokra</th><th class="n">${B.P.some(x => x.unit) ? "Rá eső rész" : "Az ő része"}</th><th class="n">Átutalások</th><th class="n">Egyenleg</th></tr>
    ${B.order.map(p => `<tr><td style="white-space:nowrap">${pdotP(p)}${h(p.name)}${p.unit ? '<div class="sub">közös kassza</div>' : ''}</td><td class="n">${fmt(B.paid[p.id])}</td><td class="n">${fmt(B.share[p.id])}</td><td class="n">${B.settle[p.id] ? fmt(B.settle[p.id]) : '–'}</td><td class="n ${B.net[p.id] >= 0 ? 'pos' : 'neg'}">${B.net[p.id] >= 0.5 ? '+' : ''}${fmt(B.net[p.id])}</td></tr>`).join('')}</table>
    <p class="small mute" style="margin-bottom:0">Pozitív egyenleg: a többiek tartoznak neki. Negatív: ő tartozik a többieknek. A közös tétel egyenlően oszlik meg azok között, akiket bejelöltél rajta.${B.P.some(x => x.unit) ? ' Egy kasszán belül mindegy, kinek a kártyájáról ment a fizetés, és az egymás közötti átutalások sem számítanak.' : ''} A kasszákat a <a class="lnk" data-go="setPeople">Személyek és meghívás</a> oldalon állíthatod be.</p></div>
  ${sug.length ? `<div class="card"><h2>Ha pénzzel rendeznétek</h2><table>${sug.map(x => { const a = B.byId(x.from), b = B.byId(x.to); return `<tr><td>${pdotP(a)}<b>${h(a.name)}</b> utal ${pdotP(b)}<b>${h(b.name)}</b> részére</td><td class="n num">${fmt(x.v)}</td><td class="n edit-only" style="width:1%"><button class="b small" data-act="prefillSettle" data-f="${h(a.members[0])}" data-t="${h(b.members[0])}" data-v="${h(x.v)}">Rögzítem</button></td></tr>`; }).join('')}</table></div>` : ''}
  <div class="card edit-only" id="settleCard"><h2>Átutalások egymás között</h2><p class="small mute">Ha valaki pénzt ad a másiknak a tartozás rendezésére, itt rögzítsd.</p>
    <div class="row"><input type="date" id="stDate" value="${h(today())}" aria-label="Dátum"><select id="stFrom" aria-label="Ki fizetett">${personOpts('')}</select> fizetett <select id="stTo" aria-label="Kinek">${personOpts(S.people[1] && S.people[1].id)}</select> részére <input type="number" id="stAmt" placeholder="Ft" style="width:130px" aria-label="Összeg"><button class="b p" data-act="addSettle">Rögzítés</button></div>
    ${S.settlements.length ? `<table style="margin-top:12px">${[...S.settlements].sort((a, b) => b.date.localeCompare(a.date)).map(s => `<tr><td style="white-space:nowrap">${fdate(s.date)}</td><td>${h(pname(s.from_id))} → ${h(pname(s.to_id))}</td><td class="n">${fmt(s.amount)}</td><td style="width:30px"><button class="x" data-act="delSettle" data-id="${h(s.id)}" title="Törlés" aria-label="Törlés">✕</button></td></tr>`).join('')}</table>` : ''}</div>`;
}

// ---------- CATEGORIES ----------
function scopeBar() {
  return `<div class="segs" style="margin-bottom:14px">${[['all', 'Minden kiadás'], ['shared', 'Csak közös'], ['personal', 'Csak saját']].map(([k, l]) => `<button class="seg ${ui.scope === k ? 'on' : ''}" data-act="scope" data-v="${h(k)}">${l}</button>`).join('')}</div>`;
}
function vCategories() {
  const list = rtx().filter(t => counted(t) && inRange(t.date, ui.from, ui.to) && (ui.scope === 'all' || (ui.scope === 'shared' ? isShared(t) : !isShared(t))));
  const [g, c] = ui.catPath;
  const crumb = `<div class="crumb"><a data-act="catPath" data-p="">Minden téma</a>${g ? ` › <a data-act="catPath" data-p="${h(g)}">${h(g)}</a>` : ''}${c !== undefined ? ` › ${h(catName(c))}` : ''}</div>`;
  let body;
  if (c !== undefined) {
    const items = list.filter(t => (t.category || '') === c);
    body = `<div class="stats"><div class="stat"><div class="l">${h(catName(c))}</div><div class="v">${fmt(sum(items))}</div></div><div class="stat"><div class="l">Tételek</div><div class="v">${items.length}</div></div></div>
      <div class="card">${items.length ? itemTable(items, val, ui.catPage, 'cat') : emptyPeriod('rep')}</div>`;
  } else if (g) {
    const items = list.filter(t => grpOf(t) === g);
    const by = {}; items.forEach(t => { const k = t.category || ''; by[k] = (by[k] || 0) + val(t); });
    const rows = Object.entries(by).sort((a, b) => b[1] - a[1]); const max = Math.max(0, ...rows.map(r => r[1]));
    const tot = sum(items);
    body = `<div class="stats"><div class="stat"><div class="l">${h(g)} összesen</div><div class="v">${fmt(tot)}</div></div></div>
      <div class="card">${rows.length ? '' : emptyPeriod('rep')}<table>${rows.map(([k, v]) => barRow(h(catName(k)), v, max, `<td class="n mute small">${Math.round(v / (tot || 1) * 100)}%</td>`, `data-act="openCat" data-c="${h(k)}"`)).join('')}</table>
      <p class="small mute">Kattints egy sorra a tételekért.</p></div>`;
  } else {
    const by = {}; list.forEach(t => { const k = grpOf(t); by[k] = (by[k] || 0) + val(t); });
    const rows = Object.entries(by).sort((a, b) => b[1] - a[1]); const max = Math.max(0, ...rows.map(r => r[1]));
    const tot = sum(list);
    body = `<div class="stats"><div class="stat"><div class="l">Összesen</div><div class="v">${fmt(tot)}</div></div><div class="stat"><div class="l">Tételek</div><div class="v">${list.length}</div></div></div>
      <div class="card">${rows.length ? `<table>${rows.map(([k, v]) => barRow(h(k), v, max, `<td class="n mute small">${Math.round(v / (tot || 1) * 100)}%</td>`, `data-act="catPath" data-p="${h(k)}"`)).join('')}</table>
      <p class="small mute" style="margin-bottom:0">Kattints egy témára a részletekért.</p>` : emptyPeriod('rep')}</div>`;
  }
  return `<h1>Témák szerint</h1><p class="lead">Mire ment el a pénz: közművek, otthon, étel, extrák…</p>${scopeBar()}${crumb}${body}`;
}

// ---------- PEOPLE ----------
function vPeople() {
  if (!ui.ppl) ui.ppl = S.people.map(p => p.id);
  const sel = ui.ppl.filter(person);
  const list = rtx().filter(t => counted(t) && inRange(t.date, ui.from, ui.to));
  const part = t => sel.reduce((a, p) => a + portion(t, p), 0);
  const items = list.filter(t => part(t) > 0);
  const chips = S.people.map(p => `<span class="chip pchip ${sel.includes(p.id) ? 'on' : ''}" style="--pc:${pcolor(p.id)}" role="button" tabindex="0" aria-pressed="${h(sel.includes(p.id))}" data-act="pplToggle" data-p="${h(p.id)}">${h(p.name)}</span>`).join('')
    + (S.people.length > 2 ? ` <a class="lnk small" data-act="pplAll">${sel.length === S.people.length ? 'Senki' : 'Mindenki'}</a>` : '');
  const head = `<h1>Személyek szerint</h1><p class="lead">Mennyit költött egy vagy több személy, és mire. A saját vásárlás teljes egészében az övé, a közösből a ráeső rész számít.</p>
    <div class="row" style="margin-bottom:14px">${chips}</div>`;
  if (!sel.length) return head + `<div class="card">${empty('Válassz ki legalább egy személyt.', '<div class="small">Több személyt is kijelölhetsz, például egy párt, és együtt látod a költéseiket.</div>')}</div>`;
  // The tiles always describe what is listed below: all categories, or the one opened category.
  const tilesOf = (its, sub) => `<div class="stats">${sel.length > 1 ? `<div class="stat"><div class="l">Együtt${sub}</div><div class="v">${fmt(sum(its, part))}</div></div>` : ''}${sel.map(p => `<div class="stat"><div class="l">${pdot(p)}${h(pname(p))}${sub}</div><div class="v">${fmt(sum(its, t => portion(t, p)))}</div></div>`).join('')}</div>`;
  const tiles = tilesOf(items, '');
  if (!items.length) return head + tiles + `<div class="card">${emptyPeriod('rep')}</div>`;
  if (ui.pplCat !== null) {
    const its = items.filter(t => (t.category || '') === ui.pplCat);
    return head + tilesOf(its, `, ${h(catName(ui.pplCat))}`) + `<p class="small mute" style="margin:-4px 0 12px">Minden kategória együtt: ${fmt(sum(items, part))}, ${items.length} tétel. A számok a választott időszakra vonatkoznak.</p><div class="crumb"><a data-act="pplCat" data-c="">Minden kategória</a> › ${h(catName(ui.pplCat))}</div><div class="card">${itemTable(its, part, ui.pplPage, 'ppl')}</div>`;
  }
  const by = {}; items.forEach(t => { const k = t.category || ''; by[k] = by[k] || { v: 0, per: {} }; by[k].v += part(t); sel.forEach(p => by[k].per[p] = (by[k].per[p] || 0) + portion(t, p)); });
  const rows = Object.entries(by).sort((a, b) => b[1].v - a[1].v); const max = Math.max(0, ...rows.map(r => r[1].v));
  const multi = sel.length > 1;
  return head + tiles + `<div class="card"><table><tr><th>Kategória</th><th></th>${multi ? sel.map(p => `<th class="n">${pdot(p)}${h(pname(p))}</th>`).join('') : ''}<th class="n">Összesen</th></tr>
    ${rows.map(([k, b]) => barRow(h(catName(k)), b.v, max, multi ? sel.map(p => `<td class="n small">${fmt(b.per[p] || 0)}</td>`).join('') : '', `data-act="pplCat" data-c="${h(k)}"`)).join('')}</table>
    <p class="small mute" style="margin-bottom:0">Kattints egy sorra a tételekért.</p></div>
    <div class="card"><h2>Legnagyobb tételek</h2>${archiveNote(items)}${itemTable(expand(items).filter(t => !isSummary(t)).sort((a, b) => part(b) - part(a)).slice(0, 8), part, 0, 'pplTop', true)}</div>`;
}

// ---------- TRANSACTIONS ----------
function txList() {
  const F = ui.txF;
  let list = S.tx.filter(t => !isSummary(t) && !incOff(t) && inRange(t.date, ui.from, ui.to) && (!F.payer || t.payer === F.payer) && (!F.acct || t.accountId === F.acct) && catMatch(t, F.cat));
  const keep = t => ui.keep.has(t.id);
  if (F.status === 'untagged') list = list.filter(t => (t.amount < 0 && !t.category) || keep(t));
  if (F.status === 'shared') list = list.filter(t => (counted(t) && isShared(t)) || keep(t));
  if (F.status === 'personal') list = list.filter(t => (counted(t) && !isShared(t)) || keep(t));
  if (F.status === 'ignored') list = list.filter(t => !counted(t) || keep(t));
  if (F.status === 'transfers') list = list.filter(t => (isInternal(t) && (!F.solo || t.pair === '-')) || keep(t));
  if (F.status === 'norate') list = list.filter(t => noRate(t) || keep(t));
  if (F.q) { const q = F.q.toLowerCase(); list = list.filter(t => (t.desc || '').toLowerCase().includes(q) || (t.note || '').toLowerCase().includes(q)); }
  return list.sort((a, b) => b.date.localeCompare(a.date) || (a.desc || '').localeCompare(b.desc || ''));
}
// Category filter on Tranzakciók: '' all, '-' no category, 'g:<group>' a whole topic, else one category id (IGNORE = Kihagyva).
const catMatch = (t, f) => !f || (f === '-' ? t.amount < 0 && !t.category : f.startsWith('g:') ? t.amount < 0 && t.category && t.category !== IGNORE && grpOf(t) === f.slice(2) : t.category === f);
function txCatOpts(sel) {
  const o = (v, l) => `<option value="${h(v)}" ${v === sel ? 'selected' : ''}>${h(l)}</option>`;
  return o('', 'Minden kategória') + o('-', 'Kategória nélkül') + o(IGNORE, 'Kihagyva')
    + groups().map(g => `<optgroup label="${h(g)}">${o('g:' + g, g + ' (mind)')}${S.categories.filter(c => c.grp === g && c.id !== IGNORE).map(c => o(c.id, c.name)).join('')}</optgroup>`).join('');
}
const txAcctOpts = sel => `<option value="">Minden számla</option>` + [...S.accounts, ...(S.tx.some(t => t.accountId === 'manual') ? [{ id: 'manual', name: 'Készpénz, kézi tételek' }] : [])]
  .map(a => `<option value="${h(a.id)}" ${a.id === sel ? 'selected' : ''}>${h(a.name)}</option>`).join('');
function vTx() {
  const F = ui.txF, list = txList();
  const pages = Math.max(1, Math.ceil(list.length / PAGE)); if (F.page >= pages) F.page = pages - 1;
  const shown = list.slice(F.page * PAGE, (F.page + 1) * PAGE);
  const nUntag = S.tx.filter(t => t.amount < 0 && !t.category && inRange(t.date, ui.from, ui.to) && (!F.payer || t.payer === F.payer)).length;
  const nNoRate = S.tx.filter(noRate).length, nTr = transferCandidates().length, nInt = S.tx.filter(t => isInternal(t) && !isSummary(t) && !incOff(t) && inRange(t.date, ui.from, ui.to)).length;
  const sts = [['all', 'Mind'], ['untagged', `Besorolandó${nUntag ? ' (' + nUntag + ')' : ''}`], ['shared', 'Közösek'], ['personal', 'Sajátok'], ['ignored', 'Kihagyott / bejövő'], ...(nInt || F.status === 'transfers' ? [['transfers', `Belső átutalások (${nInt})`]] : []), ...(nNoRate || F.status === 'norate' ? [['norate', `Árfolyam hiányzik (${nNoRate})`]] : []), ...(nTr || F.status === 'internal' ? [['internal', `Belső átutalás? (${nTr})`]] : [])];
  const emptyMsg = F.q ? empty(`Nincs „${h(F.q)}” szöveget tartalmazó tétel.`, '', '<button class="b small" data-act="clearQ">Keresés törlése</button>')
    : F.status === 'untagged' ? empty('Minden tétel be van sorolva.', '<div class="small">Ebben az időszakban nincs teendő. Szép munka!</div>', '<button class="b small" data-go="overview">Áttekintés</button>')
    : empty('Nincs ilyen tétel ebben az időszakban.', '', `<button class="b small" data-act="preset" data-k="tx" data-p="all">Teljes időszak</button><button class="b small" data-go="import">Importálás</button>`);
  return `<h1>Tranzakciók ${helpQ('split')}</h1><p class="lead">A kezdőbetűkkel jelölöd, kik használják: ha többen, közös lesz, és egyenlően oszlik meg. A leírásra kattintva átírhatod, a sor eleji négyzettel egyszerre többet is módosíthatsz.</p>
  <div class="segs scroll" style="margin-bottom:12px">${sts.map(([k, l]) => `<button class="seg ${F.status === k ? 'on' : ''}" data-act="txStatus" data-v="${h(k)}">${l}</button>`).join('')}</div>
  ${F.status === 'transfers' ? `<div class="row" style="margin:-4px 0 12px"><button class="seg ${F.solo ? '' : 'on'}" data-act="txSolo" data-v="">Mind</button><button class="seg ${F.solo ? 'on' : ''}" data-act="txSolo" data-v="1">Pár nélküliek (${S.tx.filter(t => t.pair === '-' && !isSummary(t) && !incOff(t) && inRange(t.date, ui.from, ui.to)).length})</button><span class="small mute">Pár nélküli: a másik oldala (a másik számlán) nincs a tételek között, vagy nincs hozzákötve.</span></div>` : ''}
  <div class="row txfil" style="margin-bottom:14px">
    <select data-f="payer" aria-label="Ki fizette" class="${F.payer ? 'on' : ''}">${personOpts(F.payer, 'Bárki fizette')}</select>
    <select data-f="cat" aria-label="Kategória" class="${F.cat ? 'on' : ''}">${txCatOpts(F.cat || '')}</select>
    <select data-f="acct" aria-label="Számla" class="${F.acct ? 'on' : ''}">${txAcctOpts(F.acct || '')}</select>
    <input type="search" id="txQ" placeholder="Keresés a leírásban  ( / )" value="${h(F.q)}" style="min-width:220px">
    <span class="mute small">${list.length} tétel</span>${F.payer || F.cat || F.acct || F.q ? '<a class="lnk small" data-act="txClearF">Szűrők törlése</a>' : ''}<span class="spacer"></span>
 <button class="b small" data-act="reapply" title="A szabályok és a banki kategóriák alapján újra besorolja a tételeket. Amit kézzel állítottál be, azt nem írja felül.">Szabályok alkalmazása</button>
  </div>
  ${ui.showManual ? `<div class="card"><h2>Készpénzes vagy kézi tétel</h2><div class="row"><input type="date" id="mDate" value="${h(today())}" aria-label="Dátum"><select id="mPayer" aria-label="Ki fizette">${personOpts((myPerson() || S.people[0] || {}).id)}</select><input type="text" id="mDesc" placeholder="Leírás"><input type="number" id="mAmt" placeholder="Ft" style="width:120px" aria-label="Összeg"><select id="mCat" aria-label="Kategória">${catOpts('')}</select><button class="b p" data-act="addManual">Hozzáadás</button></div></div>` : ''}
  ${nTr && F.status !== 'internal' ? `<p class="note sun small">${nTr} tétel saját számlák közötti átutalásnak tűnik. Ezek nem valódi költések. <button class="b small" data-act="txStatus" data-v="internal">Átnézem</button></p>` : ''}
  ${nNoRate ? `<p class="note sun small">${nNoRate} devizás tételhez még nem sikerült lekérni a napi árfolyamot, ezeket becsült forintértékkel számolom. <button class="b small" data-act="fxRefresh">Újrapróbálom</button> Vagy kattints a tételnél a becsült összegre, és írd be, hány forint volt.</p>` : ''}
  ${ui.keep.size ? `<p class="note small">A most besorolt tételek zölden látszanak, amíg nem váltasz szűrőt vagy oldalt. <a class="lnk" data-act="clearKeep">Elrejtés most</a></p>` : ''}
  ${F.status === 'internal' ? vTransfers() : `${bulkBar(list)}<div class="card" style="padding:6px 12px">${shown.length ? `<table class="txt"><tr><th class="sel"><input type="checkbox" data-act="txSelPage" aria-label="Az oldal összes tételének kijelölése" ${shown.length && shown.every(t => ui.txSel.has(t.id)) ? 'checked' : ''}></th><th>Dátum</th><th>Fizette</th><th>Leírás</th><th class="n">Összeg</th><th>Kategória</th><th>Kik használják</th><th></th></tr>
    ${shown.map(txRow).join('')}</table>` : emptyMsg}
    ${pager(list.length, F.page, 'tx')}</div>`}`;
}
const srcHint = t => t.splitSrc === 'rule' ? '<div class="srch" title="Ezt a szétosztást egy szabály adta. Ha átállítod, a tiéd marad.">szabályból</div>' : t.splitSrc === 'cat' ? `<div class="srch" title="A(z) ${h(catName(t.category))} kategória alapértéke. Ha átállítod, a tiéd marad.">a kategória alapértéke</div>` : t.splitSrc === 'manual' ? '<div class="srch">kézzel állítva</div>' : '';
const icon = n => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
// Bulk actions on the selected rows (ui.txSel). Every change can be undone in one step.
function bulkBar(list) {
  const sel = list.filter(t => ui.txSel.has(t.id)), n = ui.txSel.size;
  if (!n) return '';
  const out = sel.filter(t => t.amount < 0).length;
  return `<div class="bulk" role="region" aria-label="Tömeges művelet"><div class="row"><b>${n} kijelölve</b>${n < list.length ? `<a class="lnk small" data-act="txSelAll">Mind a ${list.length} tétel a szűrőben</a>` : ''}<a class="lnk small" data-act="txSelNone">Kijelölés törlése</a></div>
    <div class="row">${out ? `<select data-act="bulkCat" aria-label="Kategória a kijelölteknek"><option value="">Kategória…</option>${catOpts('').replace('<option value="">– válassz –</option>', '')}</select>
      <span class="small mute">Kik használják:</span>${S.people.map(p => `<button type="button" class="chip" style="--pc:${pcolor(p.id)}" data-act="bulkShareP" data-p="${h(p.id)}" title="${h(p.name)}">${h(initials(p.name))}</button>`).join('')}<button type="button" class="chip all" data-act="bulkShare" data-v="all">Mind</button><button type="button" class="chip payer" data-act="bulkShare" data-v="payer">Aki fizette</button>` : ''}
      <select data-act="bulkPayer" aria-label="Ki fizette"><option value="">Ki fizette…</option>${personOpts('')}</select>
      ${out ? `<button class="b small" data-act="bulkIgnore">Kihagyva</button>` : ''}<button class="b small" data-act="bulkInternal">Belső átutalás</button><button class="b small" data-act="bulkFlip" title="Ha az import rossz irányban olvasta: a kiadásból bejövő pénz lesz, a bejövőből kiadás">Bejövő ↔ kiadás</button>${sel.some(t => t.pair || (t.amount < 0 && t.category === IGNORE)) ? `<button class="b small" data-act="bulkRestore" title="A belső átutalás vagy Kihagyva jelölés megszüntetése">Mégsem belső átutalás / kihagyott</button>` : ''}</div>
    ${bulkPick ? `<div class="row small"><span class="mute">Kik használják:</span> ${bulkPick.map(id => `<span class="chip ro on" style="--pc:${pcolor(id)}">${h(pname(id))}</span>`).join('')}<button class="b small p" data-act="bulkShareGo">Beállítom ${out} tételre</button><a class="lnk small" data-act="bulkShareX">Mégse</a></div>` : ''}</div>`;
}
let bulkPick = null;
const BULK_F = ['category', 'catSrc', 'sharedBy', 'splitSrc', 'payer', 'pair', 'amount'];
async function bulkApply(label, fn) {
  const l = S.tx.filter(t => ui.txSel.has(t.id)), snap = l.map(t => Object.fromEntries([['id', t.id], ...BULK_F.map(k => [k, t[k] ?? (k === 'sharedBy' || k === 'category' ? null : '')])]));
  const ch = []; for (const t of l) { const f = fn(t); if (f) { Object.assign(t, f); ch.push({ id: t.id, ...f }); } }
  if (!ch.length) { toast('A kijelöltek közül egyikre sem vonatkozik.', true); return; }
  await call('updateTxMany', ch);
  toast(`${label}: ${ch.length} tétel.`, { action: { label: 'Visszavonás', fn: async () => { snap.forEach(c => Object.assign(S.tx.find(x => x.id === c.id) || {}, c)); await call('updateTxMany', snap); render(); } } });
  render();
}
async function noteEdit(t) {
  const fromRule = t.note && t.noteSrc === 'rule', canRule = t.amount < 0 && S.canEdit !== false;
  const pr = modal('Saját leírás', `<p class="small">A banki szöveg megmarad, a szabályok és a keresés továbbra is azt is nézik. Mindenhol a te leírásod látszik.</p>
    <p class="small mute" style="word-break:break-word">Bank: ${h(t.desc)}</p><input type="text" value="${h(t.note || '')}" placeholder="pl. 2 gamer PC" style="width:100%">${fromRule ? '<p class="small mute">Ezt a leírást egy szabály adta. Ha itt átírod, a szabály többé nem változtatja meg ennél a tételnél.</p>' : t.note ? '<p class="small mute">Ha üresen hagyod, újra a banki szöveg látszik.</p>' : ''}
    ${canRule ? `<label class="small" style="display:flex;gap:6px;align-items:center;margin-top:12px"><input type="checkbox" id="noteRule"> Minden tétel ezt a leírást kapja, amelynek banki szövegében szerepel:</label><input type="search" id="noteKey" value="${h(suggestKey(t.desc))}" style="width:100%;margin-top:4px" aria-label="A banki szövegben keresett rész">` : ''}`, 'Mentés');
  const st = { rule: false, key: suggestKey(t.desc) };
  const cb = document.getElementById('noteRule'), kk = document.getElementById('noteKey');
  if (cb) cb.onchange = () => { st.rule = cb.checked; }; if (kk) kk.oninput = () => { st.key = kk.value; if (cb && !cb.checked) { cb.checked = true; st.rule = true; } };
  const v = await pr;
  if (v === null || v === undefined || v === true) return;
  const old = { note: t.note || '', noteSrc: t.noteSrc || '' }, nv = String(v).trim();
  if (st.rule && nv && st.key.trim().length >= 3) {
    const k = st.key.trim(), ex = S.rules.find(r => lc(r.match) === lc(k)), s2 = stamp();
    if (ex) { ex.note = nv; ex.updated_by = s2.by; ex.updated_at = s2.at; }
    else S.rules.unshift({ id: uid(), match: k, category: '', shared_by: null, adv: '', note: nv, created_by: s2.by, created_at: s2.at, updated_by: s2.by, updated_at: s2.at });
    await call('saveColl', 'rules', S.rules);
    if (t.noteSrc !== 'rule' || (t.note || '') !== nv) { t.note = ''; t.noteSrc = ''; await call('updateTx', t.id, { note: '', noteSrc: '' }); }
    await runRules(`Szabály mentve: „${k}” → ${nv}.`); render(); return;
  }
  if (nv === old.note && old.noteSrc !== 'rule') return;
  t.note = nv; t.noteSrc = 'manual'; await call('updateTx', t.id, { note: nv, noteSrc: 'manual' });
  toast(nv ? 'Leírás mentve.' : 'Újra a banki leírás látszik.', { action: { label: 'Visszavonás', fn: async () => { Object.assign(t, old); await call('updateTx', t.id, old); render(); } } });
  render();
}
function txRow(t) {
  const inc = t.amount >= 0;
  const s = shareOf(t), shared = isShared(t);
  const chips = S.people.map(p => { const on = s.includes(p.id); return `<span class="chip ${on && !shared ? 'own' : on ? 'on' : ''}" style="--pc:${pcolor(p.id)}" role="button" tabindex="0" aria-pressed="${h(on)}" data-act="share" data-id="${h(t.id)}" data-p="${h(p.id)}" title="${h(p.name)}">${h(initials(p.name))}</span>`; }).join('') + `<span class="chip all" role="button" tabindex="0" data-act="shareAll" data-id="${h(t.id)}" title="Mindenki használja">Mind</span>`;
  const a = acct(t.accountId);
  const cls = (ui.keep.has(t.id) ? 'done' : (!inc && !t.category ? 'untag' : '')) + (t.category === IGNORE ? ' ign' : '');
  return `<tr class="${cls}${ui.txSel.has(t.id) ? ' picked' : ''}"><td class="sel"><input type="checkbox" data-act="txSel" data-id="${h(t.id)}" ${ui.txSel.has(t.id) ? 'checked' : ''} aria-label="Kijelölés"></td><td style="white-space:nowrap">${fdate(t.date)}</td><td style="white-space:nowrap">${pdot(t.payer)}${h(pname(t.payer))}</td><td><button type="button" class="inl desc" data-act="noteEdit" data-id="${h(t.id)}" title="Saját leírás megadása (a banki szöveg megmarad)">${h(dsc(t))}</button>${t.note ? `<div class="sub orig" title="Eredeti banki leírás">bank: ${h(t.desc)}</div>` : ''}<div class="sub">${h(a ? a.name : 'Készpénz / kézi')}${t.bankCat ? ', bank: ' + h(t.bankCat) : ''}</div>${advLine(t)}${internalLine(t)}</td>
    <td class="n ${inc ? 'pos' : ''}">${inc ? '+' : ''}${Math.abs(t.amount).toLocaleString('hu-HU', { maximumFractionDigits: 2 })} ${t.currency && t.currency !== 'HUF' ? h(t.currency) + `<div class="small mute"><a class="${h(t.huf == null ? 'warn' : '')}" data-act="setHuf" data-id="${h(t.id)}" style="cursor:pointer" title="${h(t.huf == null ? 'Még nincs árfolyam ehhez a naphoz. Kattints, és add meg, hány forint volt.' : 'A tétel napjának árfolyamán rögzítve. Kattints, ha a bank más összeget terhelt.')}">≈ ${fmt(hufOf(t))}${t.huf == null ? ' (becsült)' : ''}</a></div>` : 'Ft'}</td>
    <td>${inc ? '<span class="small mute">bejövő</span>' : `<select data-act="cat" data-id="${h(t.id)}" style="max-width:190px" aria-label="Kategória">${catOpts(t.category)}</select>`}</td>
    <td style="white-space:nowrap">${inc ? '' : t.category === IGNORE ? `<span class="small">${t.pair ? 'belső átutalás' : 'nem számít bele a költésekbe'}</span>` : chips + srcHint(t)}</td>
    <td class="acts">${inc ? '' : `<button class="ib" data-act="remember" data-id="${h(t.id)}" title="Megjegyzés szabályként: a hasonló tételek legközelebb maguktól ezt a kategóriát kapják" aria-label="Megjegyzés szabályként">${icon('rule')}</button>`}${inc || t.category === IGNORE || tripOf(t) ? '' : `<button class="ib" data-act="advEdit" data-id="${h(t.id)}" title="Szétosztott számla: kifizetted másoknak is, és visszaadják" aria-label="Szétosztott számla">${icon('advances')}</button>`}${t.pair ? `<button class="ib on" data-act="internalOff" data-id="${h(t.id)}" title="Belső átutalásként jelölve. Kattints, ha mégsem az (a párja is felszabadul)." aria-label="Belső átutalás megszüntetése">${icon('swap')}</button>` : `<button class="ib" data-act="internalEdit" data-id="${h(t.id)}" title="Belső átutalás: pénzmozgás a saját számláitok között, nem költés" aria-label="Belső átutalás">${icon('swap')}</button>`}<button class="ib del" data-act="delTx" data-id="${h(t.id)}" title="Törlés" aria-label="Törlés">${icon('trash')}</button></td></tr>`;
}

// ---------- IMPORT ----------
const myPerson = () => S.people.find(x => x.email && S.me && lc(x.email) === lc(S.me.emailAddress));
function myDefaultAcct() { const me = myPerson(); const a = me && S.accounts.find(x => x.owner === me.id); return a ? a.id : null; }
function vImport() {
  const head = `<h1>Importálás ${helpQ('import')}</h1><p class="lead">Töltsd le a bank appjából vagy netbankjából a számlakivonatot CSV vagy Excel formában, és add meg itt. A fájlt csak ez az oldal olvassa a gépeden. Ha ugyanazt az időszakot kétszer töltöd be, a már meglévő tételeket kihagyja.</p>`;
  if (!myAccounts().length && S.role === 'member') return head + `<div class="card">${empty('Még nincs kártyád felvéve.', '<div class="small">Előbb add meg, melyik kártyáról töltesz be kivonatot.</div>', '<button class="b p" data-go="accts">Kártya felvétele</button>')}</div>`;
  if (!S.accounts.length) return head + `<div class="card">${empty('Előbb vegyél fel egy bankszámlát vagy kártyát.', '<div class="small">Így tudja az app, kié a kivonat, és ki fizette a tételeket.</div>', '<button class="b p" data-go="accts">Számla felvétele</button>')}</div>`;
  const I = ui.imp;
  const accs = S.role === 'admin' ? S.accounts : myAccounts().length ? myAccounts() : S.accounts;
  const selA = I ? I.acct : (accs.find(a => a.id === ui.impAcct) ? ui.impAcct : myDefaultAcct());
  let out = head;
  if (I && I.msg) out += `<div class="note">${I.msg}</div>`;
  if (!I || !I.rows) out += `<div class="card"><div class="row" style="margin-bottom:14px"><label for="impAcct"><b>Melyik számla kivonata?</b></label><select id="impAcct">${accs.map(a => `<option value="${h(a.id)}" ${a.id === selA ? 'selected' : ''}>${h(a.name)} (${h(pname(a.owner))})</option>`).join('')}</select></div>
    <label class="drop" id="dropZone"><b>Húzd ide a kivonatfájlt</b><span class="small mute">vagy kattints a kiválasztáshoz (CSV, XLS, XLSX)</span><input type="file" id="impFile" accept=".csv,.txt,.xls,.xlsx" hidden></label></div>`;
  else out += `<div class="row" style="margin-bottom:12px"><span>Számla: <b>${h(acct(I.acct).name)}</b></span></div>`;
  if (!I || !I.rows) out += lastImportsCard(accs) + importHistory();
  if (I && I.rows) {
    const hdr = I.rows[I.hr] || [];
    const colOpts = sel => `<option value="-1">– nincs –</option>` + hdr.map((c, i) => `<option value="${h(i)}" ${i === sel ? 'selected' : ''}>${h(String(c) || (i + 1) + '. oszlop')}</option>`).join('');
    const M = I.map, prev = buildImport();
    out += `<div class="card"><h2>Oszlopok párosítása <span class="mute small">(${h(I.fileName)})</span></h2>
    <p class="note small ${I.known ? '' : 'sun'}">${I.known ? 'A számlához elmentett oszlopbeállítást használom. Nézd meg az előnézetet, és importálj.' : 'Add meg, melyik oszlop mit jelent. Ezt megjegyzem ehhez a számlához, legközelebb nem kell újra.'}</p>
    <table style="width:auto">
      <tr><td>Fejléc sora</td><td><select id="mHr">${I.rows.slice(0, 25).map((r, i) => `<option value="${h(i)}" ${i === I.hr ? 'selected' : ''}>${i + 1}. sor: ${h(r.slice(0, 4).join(' | ').slice(0, 60))}</option>`).join('')}</select></td></tr>
      <tr><td>Dátum</td><td><select data-m="date">${colOpts(M.date)}</select> ha üres: <select data-m="date2">${colOpts(M.date2 ?? -1)}</select></td></tr>
      <tr><td>Összeg</td><td><button class="seg ${M.mode === 'single' ? 'on' : ''}" data-act="mMode" data-v="single">egy oszlopban</button><button class="seg ${M.mode === 'split' ? 'on' : ''}" data-act="mMode" data-v="split">külön terhelés / jóváírás</button></td></tr>
      ${M.mode === 'single' ? `<tr><td></td><td><select data-m="amount">${colOpts(M.amount)}</select> <label class="small"><input type="checkbox" id="mFlip" ${M.flip ? 'checked' : ''}> a kiadás pozitív számként szerepel</label></td></tr>`
        : `<tr><td>Terhelés (kiadás)</td><td><select data-m="debit">${colOpts(M.debit)}</select></td></tr><tr><td>Jóváírás (bevétel)</td><td><select data-m="credit">${colOpts(M.credit)}</select></td></tr>`}
      <tr><td>Irány</td><td><select data-m="dirCol">${colOpts(M.dirCol ?? -1)}</select> <span class="small mute">(ha külön oszlop mondja meg, hogy bejövő vagy kimenő, pl. Wise: IN / OUT)</span></td></tr>
      <tr><td>Leírás</td><td><select data-m="desc1">${colOpts(M.desc1)}</select> + <select data-m="desc2">${colOpts(M.desc2)}</select></td></tr>
      <tr><td>Bank kategóriája</td><td><select data-m="bankCat">${colOpts(M.bankCat ?? -1)}</select> <span class="small mute">(ha a kivonatban van ilyen oszlop)</span></td></tr>
      <tr><td>Pénznem</td><td><select data-m="curCol">${colOpts(M.curCol)}</select> vagy mindig <select id="mCur">${['HUF', ...Object.keys(rates())].map(c => `<option ${c === M.cur ? 'selected' : ''}>${c}</option>`).join('')}</select></td></tr>
    </table>
    <h2 style="margin-top:16px">Előnézet</h2>
    ${prev.err ? `<p class="note warn">${h(prev.err)}</p>` : `<div class="stats"><div class="stat"><div class="l">Új tétel</div><div class="v">${prev.add.length}</div></div><div class="stat"><div class="l">Új kiadások összesen</div><div class="v">${fmt(sum(prev.add))}</div></div><div class="stat"><div class="l">Már megvolt</div><div class="v">${prev.dup}</div></div><div class="stat"><div class="l">Kihagyva</div><div class="v">${prev.bad + prev.closed}</div></div></div>
    ${dupWarn(prev)}
    ${(S.settings.noIncoming || []).includes(I.acct) && prev.add.some(t => t.amount > 0) ? `<p class="note small">A bejövő tételeket is elmentem, de ennél a számlánál a bejövő pénz ki van kapcsolva, ezért nem jelennek meg. A Számlák oldalon bekapcsolhatod.</p>` : ''}
    ${prev.closed ? `<p class="note sun small">${prev.closed} tétel lezárt évhez tartozik, ezeket nem importálom. Ha mégis kellenek, előbb nyisd újra az évet (Általános oldal).</p>` : ''}
    <p class="small mute">Kihagyva: ${prev.bad} sor, amelyben nincs érvényes dátum vagy összeg, vagy visszavont fizetés.</p>
    ${[...new Set(prev.add.map(t => t.currency))].filter(c => c !== 'HUF').length ? `<p class="note warn small">Nem forintos tételek is vannak (${h([...new Set(prev.add.map(t => t.currency))].filter(c => c !== 'HUF').join(', '))}), ezeket átváltom. Ha a számla valójában forintos, állítsd a pénznemet HUF-ra.</p>` : ''}`}
    <table class="small">${prev.add.slice(0, 8).map(t => `<tr><td>${fdate(t.date)}</td><td>${h(dsc(t))}</td><td class="n">${t.amount.toLocaleString('hu-HU')} ${h(t.currency)}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:12px">${prev.fix && prev.fix.length ? `<p class="note small">${prev.fix.length} korábban importált tétel fordított előjellel van meg (pl. bejövő pénz költésként). Importáláskor kijavítom őket, nem veszem fel újra.</p>` : ''}${prev.unk && prev.unk.length ? `<p class="note warn small">Az Irány oszlopban ismeretlen érték: ${prev.unk.slice(0, 5).map(x => '„' + h(x) + '”').join(', ')}. Ezeknél a sorokat a pipa alapján olvasom. Írd meg, mit jelentenek, és felveszem őket.</p>` : ''}${prev.conv ? `<p class="small mute">${prev.conv} pénzváltás (NEUTRAL) a számlán belül: ezek nem költések, kihagyom.</p>` : ''}<button class="b p" data-act="doImport" ${prev.err || (!prev.add.length && !(prev.fix || []).length) ? 'disabled' : ''}>${prev.add.length ? prev.add.length + ' tétel importálása' : (prev.fix || []).length ? prev.fix.length + ' tétel javítása' : 'Nincs új tétel'}</button><button class="b" data-act="cancelImport">Mégse</button></div></div>`;
  }
  return out;
}
// Earlier imports, so a badly set up one can be taken back as a whole.
function importHistory() {
  const mine = new Set(myAccounts().map(a => a.id));
  const list = (S.settings.imports || []).filter(x => S.role === 'admin' || mine.has(x.acct));
  if (!list.length) return '';
  const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : fdate(Parse.ymd(d)) + ' ' + d.toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' }); };
  return `<div class="card"><h2>Korábbi importok</h2><p class="small mute">Ha egy importnál rosszul álltak az oszlopok, vagy rossz számlára ment, itt egyben törölheted a tételeit, és újra importálhatod a fájlt.</p>
    <table><tr><th>Mikor</th><th>Fájl</th><th>Számla</th><th class="n">Tétel</th><th></th></tr>${list.slice(0, ui.impAll ? 100 : 8).map(x => { const n = S.tx.filter(t => t.imp === x.id).length, a = acct(x.acct); return `<tr><td style="white-space:nowrap">${when(x.at)}</td><td>${h(x.file || '')}</td><td>${a ? pdot(a.owner) + h(a.name) : '<span class="mute">törölt számla</span>'}</td>
      <td class="n">${n}${n !== x.count ? `<div class="small mute">eredetileg ${x.count}</div>` : ''}</td><td class="n">${n ? `<button class="b small d" data-act="delImport" data-id="${h(x.id)}">Import törlése</button>` : '<span class="small mute">törölve</span>'}</td></tr>`; }).join('')}</table>
    ${list.length > 8 && !ui.impAll ? `<p style="margin-bottom:0"><a class="lnk small" data-act="impAll">Mind a ${list.length} import</a></p>` : ''}</div>`;
}
// Warns when the same statement was imported before, or seems to belong to another account.
function dupWarn(prev) {
  const I = ui.imp, out = [];
  const before = (S.settings.imports || []).find(x => x.acct === I.acct && x.file === I.fileName && S.tx.some(t => t.imp === x.id));
  if (!prev.add.length && prev.dup && !(prev.fix || []).length) out.push(`<p class="note warn"><b>Ezt a kivonatot már importáltad.</b> Mind a ${prev.dup} tétele megvan ezen a számlán, ezért nincs mit felvenni.</p>`);
  else if (before) out.push(`<p class="note sun small">Ilyen nevű fájlt már importáltál ide (${fdate(Parse.ymd(new Date(before.at)))}). A már meglévő ${prev.dup} tételt kihagyom, csak az újakat veszem fel.</p>`);
  const [oa, n] = Object.entries(prev.elsewhere || {}).sort((a, b) => b[1] - a[1])[0] || [];
  if (n && n >= Math.max(2, prev.add.length / 2)) out.push(`<p class="note warn"><b>Rossz számlát választottál?</b> ${n} tétel már megvan a(z) „${h((acct(oa) || {}).name || '')}” számlán. Ha ez annak a kivonata, kattints a Mégse gombra, válaszd ki azt a számlát, és töltsd be újra a fájlt.</p>`);
  return out.join('');
}
function buildImport() {
  const I = ui.imp, M = I.map, a = acct(I.acct);
  if (M.date < 0) return { err: 'Válaszd ki a dátum oszlopát.', add: [] };
  if (M.mode === 'single' && M.amount < 0) return { err: 'Válaszd ki az összeg oszlopát.', add: [] };
  if (M.mode === 'split' && M.debit < 0 && M.credit < 0) return { err: 'Válaszd ki a terhelés és/vagy jóváírás oszlopát.', add: [] };
  const key = t => t.date + '|' + t.amount + '|' + t.desc;
  const have = {}; S.tx.filter(t => t.accountId === I.acct).forEach(t => { const k = key(t); have[k] = (have[k] || 0) + 1; });
  const other = {}; S.tx.filter(t => t.accountId !== I.acct && !isSummary(t)).forEach(t => { other[key(t)] = t.accountId; });
  const elsewhere = {};
  const seen = {}, add = [], fix = [], unk = new Set(); let dup = 0, bad = 0, closed = 0, conv = 0;
  const mine = S.tx.filter(t => t.accountId === I.acct && !isSummary(t));
  const stCol = (I.rows[I.hr] || []).findIndex(x => /^(state|állapot|status|státusz)$/i.test(String(x).trim()));
  for (const r of I.rows.slice(I.hr + 1)) {
    if (stCol >= 0 && /revert|declin|fail|pending|cancel|elutas|visszavon|függő|törölv|megszakítv/i.test(String(r[stCol]))) { bad++; continue; }
    const date = Parse.date(r[M.date]) || ((M.date2 ?? -1) >= 0 ? Parse.date(r[M.date2]) : null);
    let amt;
    const dir = (M.dirCol ?? -1) >= 0 ? dirOf(r[M.dirCol]) : '';
    if ((M.dirCol ?? -1) >= 0 && !dir && String(r[M.dirCol] ?? '').trim()) unk.add(String(r[M.dirCol]).trim());
    if (dir === 'neutral') { conv++; continue; }
    if (M.mode === 'single') { amt = Parse.amount(r[M.amount]); if (amt != null && dir) amt = dir === 'in' ? Math.abs(amt) : -Math.abs(amt); else if (amt != null && M.flip) amt = -amt; }
    else { const d = M.debit >= 0 ? Parse.amount(r[M.debit]) : null, c = M.credit >= 0 ? Parse.amount(r[M.credit]) : null; amt = d ? -Math.abs(d) : c ? Math.abs(c) : null; }
    if (!date || amt == null || amt === 0) { bad++; continue; }
    if (archiveOf(date.slice(0, 4))) { closed++; continue; }
    const cur = (M.curCol >= 0 && String(r[M.curCol]).trim()) ? (String(r[M.curCol]).trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || M.cur) : M.cur;
    const desc = [M.desc1, M.desc2].filter(i => i >= 0).map(i => String(r[i] ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
    const t = { id: uid(), imp: I.batch, accountId: I.acct, payer: a.owner, date, amount: Math.round(amt * 100) / 100, currency: cur, desc, category: null, sharedBy: null, bankCat: (M.bankCat ?? -1) >= 0 ? String(r[M.bankCat] ?? '').trim() : '' };
    const k = key(t); seen[k] = (seen[k] || 0) + 1;
    if (seen[k] <= (have[k] || 0)) { dup++; continue; }
    // With a direction column the sign is certain: the same item imported earlier with the wrong sign (e.g. a Wise top-up read
    // as spending) gets its sign fixed instead of being added again. Without one, a refund could look the same, so nothing is touched.
    const kf = key({ ...t, amount: -t.amount }), wrong = dir && mine.find(x => key(x) === kf && !fix.some(f => f.id === x.id));
    if (wrong) { fix.push({ id: wrong.id, amount: t.amount }); continue; }
    // Items imported earlier with the other date column (booking date instead of transaction date) are duplicates too.
    const alt = (M.date2 ?? -1) >= 0 ? Parse.date(r[M.date2]) : null;
    if (alt && alt !== date) { const k2 = key({ ...t, date: alt }); seen['~' + k2] = (seen['~' + k2] || 0) + 1; if (seen['~' + k2] <= (have[k2] || 0)) { dup++; continue; } }
    if (other[k]) elsewhere[other[k]] = (elsewhere[other[k]] || 0) + 1;
    add.push(t);
  }
  return { add, dup, bad, closed, elsewhere, fix, conv, unk: [...unk] };
}
async function onFile(file) {
  const sel = document.getElementById('impAcct'); if (!sel) return;
  const acctId = sel.value; ui.impAcct = acctId;
  if (/\.[a-z0-9]+$/i.test(file.name) && !/\.(csv|txt|xlsx?)$/i.test(file.name)) { toast('Ezt a fájltípust nem tudom beolvasni. CSV vagy Excel (XLS, XLSX) fájlt adj meg.', true); return; }
  try {
    const rows = await Parse.rows(file);
    if (!rows.length) { toast('A fájl üresnek tűnik.', true); return; }
    const a = acct(acctId);
    let hr = Parse.headerRow(rows), map = null, known = false;
    if (a.mapping) { const i = rows.slice(0, 25).findIndex(r => r.join('|') === a.mapping.sig); if (i >= 0) { hr = i; map = { ...a.mapping.map }; known = true; } }
    // Older saved settings used the booking date; switch to the transaction date when the file has one (date2 keeps the booking date as fallback).
    if (known) { const hd = (rows[hr] || []).map(x => lc(x)), ti = hd.findIndex(x => /tranzakció időpont|tranzakció dátum/.test(x)); if (ti >= 0 && /könyvelés/.test(hd[map.date] || '')) { map.date2 = map.date; map.date = ti; } }
    if (!map) map = Parse.guessMap(rows[hr] || []);
    else if (map.bankCat === undefined) map.bankCat = Parse.guessMap(rows[hr] || []).bankCat;
    if (map.dirCol === undefined) map.dirCol = Parse.guessMap(rows[hr] || []).dirCol;
    if (!known && ['Wise', 'Revolut'].includes(a.bank) && map.curCol < 0) map.cur = 'EUR';
    if (map.date2 === undefined) map.date2 = Parse.guessMap(rows[hr] || []).date2;
    // OTP / Erste: the amount is always in the account's currency (HUF); "Devizanem" is only the card's original currency
    if (HUF_BANKS.includes(a.bank) && !map.curManual) { map.curCol = -1; map.cur = 'HUF'; }
    ui.imp = { acct: acctId, rows, hr, map, known, fileName: file.name };
  } catch (e) { toast('Nem sikerült beolvasni a fájlt: ' + e.message, true); }
  render();
}
// Direction words (Wise: IN / OUT / NEUTRAL, or the Hungarian export's words). Prefixes, because \b does not work after ő, á.
const dirOf = v => { const x = lc(String(v ?? '').trim());
  return /^(in$|incoming|be$|bejöv|bejov|beérk|beerk|érkez|erkez|jóváír|joovair|credit)/.test(x) ? 'in' : /^(out$|outgoing|ki$|kimen|kifiz|küld|kuld|terhel|debit)/.test(x) ? 'out' : /^(neutral|semleges|átvált|atvalt|váltás)/.test(x) ? 'neutral' : ''; };
// A sign fix turns spending into incoming money (or back): category and split go too, they meant something else.
async function fixSigns(list) {
  const ch = list.map(f => { const t = S.tx.find(x => x.id === f.id); if (!t) return null; t.amount = f.amount; const c = { id: t.id, amount: t.amount };
    if (t.amount > 0 && t.category && t.catSrc !== 'manual') { t.category = null; t.sharedBy = null; t.splitSrc = ''; t.catSrc = ''; Object.assign(c, { category: null, sharedBy: null, splitSrc: '', catSrc: '' }); } return c; }).filter(Boolean);
  if (ch.length) await call('updateTxMany', ch);
}
async function doImport() {
  const I = ui.imp; I.batch = 'imp' + uid(); const p = buildImport(); if (p.err || (!p.add.length && !p.fix.length)) return;
  if (p.fix.length) await fixSigns(p.fix);
  if (!p.add.length) { const a = acct(I.acct); a.mapping = { sig: (I.rows[I.hr] || []).join('|'), map: { ...I.map } }; await call('saveColl', 'accounts', S.accounts); ui.imp = { acct: I.acct, msg: `<b>${p.fix.length} korábban importált tétel irányát javítottam</b> (bejövő vagy kimenő). Új tétel nem volt a fájlban.` }; render(); return; }
  const n = applyRules(p.add).length; applyNoteRules(p.add);
  await call('addTx', p.add);
  S.tx.push(...p.add);
  const nAdv = await applyAdvRules(p.add);
  const a = acct(I.acct); a.mapping = { sig: (I.rows[I.hr] || []).join('|'), map: { ...I.map } }; delete a.mapping.map.skipIncoming;
  await call('saveColl', 'accounts', S.accounts);
  S.settings.imports = [{ id: I.batch, at: new Date().toISOString(), acct: I.acct, file: I.fileName, count: p.add.length, by: (myPerson() || {}).id || '' }, ...(S.settings.imports || [])].slice(0, 100);
  await call('setSetting', 'imports', S.settings.imports);
  const left = p.add.filter(t => !t.category).length;
  const nPre = advPres().filter(a => preCands(a).length).length;
  const advMsg = (nPre ? ` ${nPre} előre felvitt szétosztott számlához találtam illő banki tételt: <a class="lnk" data-go="advances" data-tab="bills">összekötöm</a>.` : '') + (nAdv ? ` ${nAdv} tételt egy szabály megelőlegezésnek jelölt, ezeket a <a class="lnk" data-go="advances" data-tab="bills">Baráti elszámolások</a> oldalon ellenőrizheted.` : '');
  ui.imp = { acct: I.acct, msg: `<b>${p.add.length} tétel importálva</b> ide: „${h(a.name)}”.${p.fix.length ? ` ${p.fix.length} korábban importált tétel irányát javítottam.` : ''} Ebből ${n} magától kategóriát kapott.${left ? ` ${left} vár besorolásra. <a class="lnk" data-act="reviewUntagged">Átnézem</a>` : ''}${advMsg} Jöhet a következő fájl.` };
  const sure = transferCandidates().filter(x => x.sure).map(x => x.t);
  if (sure.length) { await markInternal(sure); ui.imp.msg += ` ${sure.length} saját számlák közötti átutalást felismertem, ezek nem számítanak költésnek.`; }
  const maybe = transferCandidates().length;
  if (maybe) ui.imp.msg += ` ${maybe} további tétel átutalásnak tűnik: <a class="lnk" data-act="reviewTransfers">átnézem</a>.`;
  toast(`${p.add.length} tétel importálva.`);
  if (p.add.some(t => t.currency !== 'HUF')) updateFx().catch(() => {});
  render();
}

// ---------- SETTINGS ----------
function unitsCard() {
  const us = S.settings.units || [], inU = new Set(us.flatMap(u => u.members || []));
  const alone = S.people.filter(p => !inU.has(p.id));
  return `<div class="card"><h2>Kasszák ${helpQ('units')}</h2>
    <p class="small">Akik együtt gazdálkodnak (például egy házaspár), azok egy kasszát alkotnak. A <b>Ki következik?</b> és a tartozások kasszák között számolódnak, így mindegy, hogy a kasszán belül kinek a kártyájáról ment a fizetés. A személyenkénti kimutatások ettől nem változnak.</p>
    ${us.map(u => { const nm = (u.members || []).filter(person).map(pname).join(' és '); return `<div class="unitrow"><input type="text" data-act="unitName" data-id="${h(u.id)}" value="${h(u.name || '')}" placeholder="${h(nm || 'Kassza neve')}" aria-label="Kassza neve">
      <span class="pills">${S.people.map(p => { const on = (u.members || []).includes(p.id), other = !on && inU.has(p.id); return `<button type="button" class="chip ${on ? 'on' : ''} ${other ? 'dim' : ''}" style="--pc:${pcolor(p.id)}" data-act="unitToggle" data-id="${h(u.id)}" data-p="${h(p.id)}" title="${h(other ? 'Most egy másik kasszában van; kattintásra áttéve ide' : '')}">${h(p.name)}</button>`; }).join('')}</span>
      <button class="x" data-act="unitDel" data-id="${h(u.id)}" title="Kassza törlése" aria-label="Kassza törlése">✕</button></div>`; }).join('')}
    <div class="row" style="margin-top:10px"><button class="b small" data-act="unitAdd">+ Új kassza</button>${alone.length ? `<span class="small mute">Külön kasszán: ${alone.map(p => h(p.name)).join(', ')}</span>` : ''}</div></div>`;
}
async function saveUnits(list) { S.settings.units = list; await call('setSetting', 'units', list); }
function vSetPeople() {
  const used = id => S.tx.some(t => t.payer === id || (t.sharedBy || []).includes(id)) || S.accounts.some(a => a.owner === id);
  const canShare = !S.demo && S.canShare !== false;
  const invite = canShare ? `<div class="card"><h2>Meghívás</h2>
    <p class="small mute">Add meg a Google-fiókja e-mail-címét, és válaszd ki, melyik személy ő a háztartásban.</p>
    <div class="row"><input type="email" id="invEmail" placeholder="pelda@gmail.com" style="flex:1;min-width:200px">
      <select id="invPerson"><option value="">– nem tagja (csak megtekintő) –</option>${S.people.filter(x => !x.email).map(x => `<option value="${h(x.id)}">${h(x.name)}</option>`).join('')}</select>
      <label class="small"><input type="checkbox" id="invAdmin"> admin</label>
      <button class="b p" data-act="invite">Meghívás</button></div>
    <p class="small mute" style="margin:8px 0 0">Aki egy személyhez van kötve, az <b>tag</b>: importálhat a saját kártyáira, besorolhat, szabályt menthet. Akit nem kötsz személyhez, az <b>megtekintő</b>: csak a kimutatásokat látja. Az <b>admin</b> mindent kezelhet. A tagok és adminok Google-szerkesztők, így a táblázatot a Google Táblázatokban közvetlenül is módosíthatnák.</p></div>` : '';
  return `<h1>Személyek és meghívás ${helpQ('roles')}</h1><p class="lead">Kik élnek a háztartásban, és ki melyik Google-fiókkal fér hozzá.</p>
  ${invite}
  <div class="card"><h2>Tagok és hozzáférések</h2>${memberTable(used)}
    <div class="row" style="margin-top:12px"><button class="b" data-act="addPerson">+ Személy</button></div></div>
  ${unitsCard()}
  ${S.demo ? '<p class="small mute">Próba módban nincs meghívás: az adatok csak ebben a böngészőben vannak.</p>' : ''}`;
}
// One list: every person of the household with their Google account, plus accounts that are not a person (viewers).
function memberTable(used) {
  const canShare = !S.demo && S.canShare !== false;
  if (canShare && !accessCache) DB.listAccess().then(a => { accessCache = a; if (ui.page === 'setPeople') render(); }).catch(e => { accessCache = { err: e.message }; if (ui.page === 'setPeople') render(); });
  const acc = canShare && Array.isArray(accessCache) ? accessCache : null;
  const admins = (S.settings.admins || []).map(lc);
  const permOf = email => acc && email && acc.find(p => lc(p.emailAddress) === lc(email));
  const roleTxt = p => !p ? '' : p.role === 'owner' ? 'tulajdonos, admin' : admins.includes(lc(p.emailAddress)) ? 'admin' : p.role === 'writer' ? 'tag' : 'megtekintő';
  const adminBox = p => !p ? '' : p.role === 'owner' ? '✓' : `<input type="checkbox" data-act="toggleAdmin" data-id="${h(p.id)}" ${admins.includes(lc(p.emailAddress)) ? 'checked' : ''} aria-label="Admin">`;
  const unshareBtn = p => p && p.role !== 'owner' ? `<button class="x" data-act="unshare" data-id="${h(p.id)}" title="Hozzáférés megszüntetése" aria-label="Hozzáférés megszüntetése">✕</button>` : '';
  const free = acc ? acc.filter(p => !S.people.some(x => lc(x.email) === lc(p.emailAddress))) : [];
  const rows = S.people.map(x => {
    const p = permOf(x.email);
    const acctCell = acc ? `<select data-act="personAcct" data-id="${h(x.id)}" aria-label="Google-fiók"><option value="">– nincs –</option>${[...(p ? [p] : []), ...free].map(q => `<option value="${h(q.id)}" ${p && p.id === q.id ? 'selected' : ''}>${h(q.emailAddress || q.displayName || '')}</option>`).join('')}</select>`
      : `<span class="small mute">${h(x.email || (S.demo ? '' : 'Betöltés…'))}</span>`;
    return `<tr><td style="white-space:nowrap">${pdot(x.id)}<input type="text" data-act="pname" data-id="${h(x.id)}" value="${h(x.name)}" style="width:150px" aria-label="Név"></td><td>${acctCell}</td>
      <td>${adminBox(p)}</td><td class="small">${p ? roleTxt(p) : x.email ? 'meghívás nélkül' : '<span class="mute">nincs fiókja</span>'}</td>
      <td style="width:40px;white-space:nowrap">${unshareBtn(p)}${used(x.id) || p ? '' : `<button class="x" data-act="delPerson" data-id="${h(x.id)}" title="Személy törlése" aria-label="Személy törlése">✕</button>`}</td></tr>`;
  }).join('');
  const viewers = free.map(p => `<tr><td class="mute small">nincs személyhez kötve</td><td>${h(p.displayName || '')}<div class="small mute">${h(p.emailAddress || '')}</div></td><td>${adminBox(p)}</td><td class="small">${roleTxt(p)}</td><td>${unshareBtn(p)}</td></tr>`).join('');
  return `${accessCache && accessCache.err ? `<p class="note warn small">A hozzáféréseket nem sikerült lekérni: ${h(accessCache.err)}</p>` : ''}
    <table><tr><th>Személy</th><th>Google-fiók</th><th>Admin</th><th>Szerep</th><th></th></tr>${rows}${viewers}</table>`;
}
function vSetCats() {
  const tab = ui.catTab || 'cats';
  const tabs = `<div class="segs" style="margin-bottom:16px">${[['cats', 'Kategóriák'], ['rules', `Szabályok (${S.rules.length})`], ['transfer', 'Belső átutalás']].map(([k, l]) => `<button class="seg ${tab === k ? 'on' : ''}" data-act="catTab" data-v="${h(k)}">${l}</button>`).join('')}</div>`;
  if (tab === 'transfer') {
    const C = trCfg();
    return `<h1>Kategóriák és szabályok ${helpQ('transfer')}</h1>${tabs}
  <div class="card"><h2>Belső átutalások felismerése</h2><p class="small mute">Ezek alapján keresi az app a saját számlák közötti átutalásokat (például OTP-ről Revolutra), hogy ne számítsanak költésnek.</p>
    <h3>1. Párosítás (biztos, magától jelöli)</h3><p class="small">Egy kiadás és egy ugyanakkora bejövő tétel a háztartás egy másik számláján.</p>
    <div class="fields"><label>Legfeljebb ennyi nap eltérés<input type="number" min="0" max="30" step="1" data-act="trSet" data-id="days" value="${h(C.days)}" style="width:110px"></label>
      <label>Eltérés azonos pénznemnél (%)<input type="number" min="0" max="20" step="0.1" data-act="trSet" data-id="same" value="${h(C.same)}" style="width:110px"></label>
      <label>Eltérés eltérő pénznemnél (%)<input type="number" min="0" max="20" step="0.1" data-act="trSet" data-id="cross" value="${h(C.cross)}" style="width:110px"></label></div>
    <h3 style="margin-top:20px">2. Banknév a leírásban (csak felajánlja)</h3>
    <label class="small"><input type="checkbox" data-act="trSet" data-id="banks" ${C.banks ? 'checked' : ''}> Gyanús, ha a leírásban egy olyan bank neve szerepel, amelynél van számlátok (a tétel saját bankját kivéve)</label>
    <h3 style="margin-top:20px">3. Kulcsszavak (csak felajánlja)</h3><p class="small">Gyanús, ha a leírás tartalmazza valamelyiket. Soronként egy; a kis- és nagybetű mindegy.</p>
    <textarea data-act="trSet" data-id="words" rows="10" style="width:100%;max-width:420px;font:inherit;padding:8px 10px;border:1px solid #cfd5d1;border-radius:8px">${h(C.words.join('\n'))}</textarea>
    <div class="row" style="margin-top:14px"><button class="b small" data-act="trReset">Alapbeállítás visszaállítása</button><button class="b small" data-act="reviewTransfers">Gyanús tételek megnézése (${transferCandidates().length})</button></div></div>`;
  }
  if (tab === 'cats') return `<h1>Kategóriák és szabályok ${helpQ('cats')}</h1>${tabs}${vCatGroups()}
  <div class="card sys"><h2>⊘ Kihagyva <span class="small mute" style="font-weight:400">rendszer-kategória, nem módosítható</span></h2>
    <p class="small" style="margin:0">Ami ide kerül, az <b>semmilyen kimutatásba és egyenlegbe nem számít bele</b>: se a költésekbe, se a „Ki következik?” számításba. Ide valók a nem valódi költések: saját számlák közötti átutalás, megtakarításba tett pénz, készpénzfelvétel, amit később tételesen rögzítesz. A Tranzakciók oldalon ezek áthúzva, halványan látszanak, és a „Kihagyott / bejövő” szűrővel találod meg őket.</p></div>`;
  return `<h1>Kategóriák és szabályok ${helpQ('rules')}</h1>${tabs}${vRules()}`;
}
const catPills = (u, none = 'nincs alapérték') => !u || !u.length ? `<span class="small mute nodef">${none}</span>` : usePills(useToShared(u));
function catUseCell(c) {
  const u = c.use && c.use.length ? c.use : null, specific = u && u[0] !== 'payer' && !isAll(u) ? u : [];
  if (!(ui.cInl === c.id)) return `<button type="button" class="inl" data-act="cUseOpen" data-id="${h(c.id)}" title="Kattints: ki használja alapból">${catPills(u)}</button>`;
  const a = `data-act="cUse" data-id="${h(c.id)}"`;
  return `<span class="pills inlpick"><button type="button" class="chip ${!u ? 'on' : ''}" ${a} data-p="none">Nincs</button><button type="button" class="chip payer ${u && u[0] === 'payer' ? 'on' : ''}" ${a} data-p="payer">Aki fizette</button><button type="button" class="chip all ${u && isAll(u) ? 'on' : ''}" ${a} data-p="all">Mindenki</button><span class="pillsep"></span>${S.people.map(p => `<button type="button" class="chip ${specific.includes(p.id) ? 'on' : ''}" style="--pc:${pcolor(p.id)}" ${a} data-p="${h(p.id)}">${h(p.name)}</button>`).join('')}<button type="button" class="b small" data-act="cUseDone" style="margin-left:6px">Kész</button></span>`;
}
const nextCatUse = (u, p) => { if (p === 'none') return null; if (p === 'payer') return ['payer']; if (p === 'all') return S.people.map(x => x.id); let x = !u || u[0] === 'payer' || isAll(u) ? [] : u; x = x.includes(p) ? x.filter(y => y !== p) : [...x, p]; return x.length ? x : null; };
async function setCatUse(id, u) {
  const c = cat(id); if (!c) return;
  const oldUse = c.use || null, affected = S.tx.filter(t => t.category === id && t.amount < 0 && !isSummary(t));
  const before = affected.map(t => ({ id: t.id, sharedBy: t.sharedBy || null, splitSrc: t.splitSrc || '' }));
  c.use = u; await call('saveColl', 'categories', S.categories);
  const ch = affected.filter(t => catDefault(t)).map(t => ({ id: t.id, sharedBy: t.sharedBy, splitSrc: t.splitSrc || '' }));
  if (ch.length) await call('updateTxMany', ch);
  const kept = affected.filter(t => !canAuto(t)).length;
  toast(`${c.name}: alapérték mentve.${ch.length ? ` ${ch.length} tétel frissült.` : ''}${kept ? ` ${kept} tételt nem írtam felül (kézzel vagy szabállyal állított).` : ''}`, { action: { label: 'Visszavonás', fn: async () => {
    c.use = oldUse; await call('saveColl', 'categories', S.categories);
    const back = before.filter(b => ch.some(x => x.id === b.id)); back.forEach(b => Object.assign(S.tx.find(t => t.id === b.id), b));
    if (back.length) await call('updateTxMany', back); render();
  } } });
}
function vCatGroups() {
  const gs = allGroups(), n = id => S.tx.filter(t => t.category === id && !isSummary(t)).length;
  const card = (g, k) => { const cs = S.categories.filter(c => c.grp === g && c.id !== IGNORE); return `<details class="card catgrp" open data-g="${h(g)}"><summary><span class="grip" data-drag="grp" data-g="${h(g)}" title="Húzd a csoport áthelyezéséhez" aria-hidden="true">⠿</span><span class="gname">${h(g)}</span> <span class="small mute">${cs.length} kategória</span><span class="spacer"></span>
      <span class="gact"><button class="b small" data-act="grpRename" data-g="${h(g)}">Átnevezés</button><button class="x" data-act="grpDel" data-g="${h(g)}" title="Csoport törlése" aria-label="Csoport törlése">✕</button></span></summary>
    ${cs.length ? `<table><tr><th>Kategória</th><th>Ki használja (alapérték)</th><th class="n">Tételek</th><th></th></tr>${cs.map(c => `<tr data-cat="${h(c.id)}"><td><div class="cn"><span class="grip" data-drag="cat" data-id="${h(c.id)}" title="Húzd a kategória áthelyezéséhez (másik csoportba is)" aria-hidden="true">⠿</span><input type="text" data-act="cname" data-id="${h(c.id)}" value="${h(c.name)}" style="width:100%;max-width:300px" aria-label="Kategória neve"></div></td><td class="rinl">${catUseCell(c)}</td><td class="n small mute">${n(c.id) || ''}</td><td class="n"><button class="x" data-act="delCat" data-id="${h(c.id)}" title="Kategória törlése" aria-label="Törlés">✕</button></td></tr>`).join('')}</table>` : '<p class="small mute">Még üres. Adj hozzá kategóriát, vagy húzz ide egy meglévőt.</p>'}
    <div class="row" style="margin-top:8px"><input type="text" class="ncName" data-g="${h(g)}" placeholder="Új kategória ebbe a csoportba" style="flex:1;max-width:300px"><button class="b small" data-act="addCat" data-g="${h(g)}">Hozzáadás</button></div></details>`; };
  return `<p class="lead" style="margin-top:0">A kategóriák csoportokba rendeződnek. A kimutatásokban a csoportok összesítve is látszanak (például minden „Otthon” csoportú költés együtt), és a kategóriaválasztóban is csoportonként jelennek meg. A sorrendet és azt, hogy melyik kategória melyik csoportba tartozik, a ⠿ fogantyúnál fogva húzással állíthatod (telefonon is).</p>
  <p class="small mute">A <b>Ki használja</b> alapérték azt adja meg, hogyan oszlik meg egy ilyen kategóriájú tétel, ha más nem dönt róla. A sorrend: a tételnél kézzel beállított szétosztás nyer, utána a szabály, aztán a kategória alapértéke, végül az, hogy annak a kiadása, aki fizette. Vegyes kategóriáknál (például Élelmiszer) hagyd „nincs alapérték”-en.</p>
  ${gs.map(card).join('')}
  <div class="row" style="margin-bottom:16px"><button class="b" data-act="grpAdd">+ Új csoport</button></div>`;
}
// ---------- RULES ----------
// Who made or changed a rule: the linked person's id, otherwise the Google email; 'default' for the starter rules.
const meTag = () => (myPerson() || {}).id || (S.me && S.me.emailAddress) || '';
const stamp = () => ({ by: meTag(), at: today() });
const whoName = x => !x ? 'ismeretlen' : x === 'default' ? 'alapbeállítás' : person(x) ? pname(x) : x;
function ruleMeta(r) {
  const c = `Létrehozta: ${h(whoName(r.created_by))}${r.created_at ? ', ' + fdate(r.created_at) : ''}`;
  const u = r.updated_by && (r.updated_by !== r.created_by || r.updated_at !== r.created_at) ? `; módosította: ${h(whoName(r.updated_by))}${r.updated_at ? ', ' + fdate(r.updated_at) : ''}` : '';
  return `<div class="sub">${c}${u}</div>`;
}
// For the filters on Szabályok: same text twice (duplicates), how many items a rule fits, and how many it actually decides
// (when several rules fit, the one higher in the list wins).
function ruleStats() {
  const seen = new Map(), dup = new Set(), hits = new Map(), wins = new Map();
  S.rules.forEach(r => { const k = lc((r.match || '').trim()); if (!k) return; if (seen.has(k)) { dup.add(r.id); dup.add(seen.get(k)); } else seen.set(k, r.id); hits.set(r.id, 0); wins.set(r.id, 0); });
  const live = S.rules.filter(r => r.match && r.category).map(r => [r, lc(r.match)]);
  for (const t of S.tx) { if (!(t.amount < 0) || isSummary(t)) continue; const d = lc(t.desc); let first = true;
    for (const [r, m] of live) if (d.includes(m)) { hits.set(r.id, hits.get(r.id) + 1); if (first) { wins.set(r.id, wins.get(r.id) + 1); first = false; } } }
  return { dup, hits, wins };
}
const ruleHits = m => m ? S.tx.filter(t => t.amount < 0 && !isSummary(t) && lc(t.desc).includes(lc(m))) : [];
const ruleOf = t => S.rules.find(r => r.match && r.category && lc(t.desc).includes(lc(r.match)));
const isAll = sb => !!sb && sb.length === S.people.length && S.people.every(p => sb.includes(p.id));
// "Who uses it" as pills: Aki fizette (personal), Mindenki, or the chosen people in their own colours.
const usePills = sb => `<span class="pills">${!sb || !sb.length ? '<span class="chip ro payer">Aki fizette</span>' : isAll(sb) ? '<span class="chip ro all on">Mindenki</span>' : sb.map(id => `<span class="chip ro on" style="--pc:${pcolor(id)}">${h(pname(id))}</span>`).join('')}</span>`;
const sharedTxt = sb => !sb || !sb.length ? '' : sb.length === S.people.length ? 'közös, mindenki használja' : `közös: ${sb.map(pname).map(h).join(', ')}`;
function ruleSentence(r) {
  return `Ha a leírásban szerepel: <b class="kw">${h(r.match || '…')}</b> <span class="arrow">→</span> ${r.category ? `<b>${h(catName(r.category))}</b> ${catPills(r.shared_by, 'szétosztás: a kategória szerint')}` : r.note ? '' : '<b><span class="warn">nincs kategória</span></b>'}${r.note ? ` <span class="chip ro notechip">leírás: ${h(r.note)}</span>` : ''}`;
}
// The same sentence, but every part can be clicked and changed in place.
function ruleSentenceInl(r) {
  const f = ui.rInl && ui.rInl.id === r.id ? ui.rInl.f : null;
  const kw = f === 'match' ? `<input type="text" id="rInlMatch" data-id="${h(r.id)}" value="${h(r.match)}" class="inlin" aria-label="A leírásban keresett szöveg">`
    : `<button type="button" class="inl kw" data-act="rInl" data-f="match" data-id="${h(r.id)}" title="Kattints a szöveg módosításához">${h(r.match || '…')}</button>`;
  const ct = f === 'cat' ? `<select id="rInlCat" data-id="${h(r.id)}" class="inlin" aria-label="Kategória">${catOpts(r.category)}</select>`
    : `<button type="button" class="inl" data-act="rInl" data-f="cat" data-id="${h(r.id)}" title="Kattints a kategória módosításához"><b>${r.category ? h(catName(r.category)) : '<span class="warn">nincs kategória</span>'}</b></button>`;
  const sb = r.shared_by, allOn = isAll(sb);
  const use = f === 'use' ? `<span class="pills inlpick">${useChips(sb, `data-act="rUse" data-id="${h(r.id)}"`)}<button type="button" class="b small" data-act="rInlDone" style="margin-left:6px">Kész</button></span>`
    : `<button type="button" class="inl" data-act="rInl" data-f="use" data-id="${h(r.id)}" title="Kattints: ki használja">${catPills(sb, 'a kategória szerint')}</button>`;
  const nt = f === 'note' ? `<input type="text" id="rInlNote" data-id="${h(r.id)}" value="${h(r.note || '')}" class="inlin" placeholder="saját leírás" aria-label="Saját leírás">`
    : r.note ? `<button type="button" class="inl" data-act="rInl" data-f="note" data-id="${h(r.id)}" title="Kattints a leírás módosításához"><span class="chip ro notechip">leírás: ${h(r.note)}</span></button>` : '';
  const advG = r.adv && r.adv !== 'ask' ? fgroups().find(g => g.id === r.adv) : null;
  const adv = f === 'adv' ? `<select id="rInlAdv" data-id="${h(r.id)}" class="inlin" aria-label="Megelőlegezés">${advOpts(r.adv)}</select>`
    : r.adv ? `<button type="button" class="inl" data-act="rInl" data-f="adv" data-id="${h(r.id)}" title="Kattints a módosításhoz"><span class="chip ro advchip">👥 Megelőlegezés${advG ? ': ' + h(advG.name) : ''}</span></button>` : '';
  const catPart = !r.category && r.note && f !== 'cat' ? `<button type="button" class="inl" data-act="rInl" data-f="cat" data-id="${h(r.id)}" title="Kategóriát is adhatsz"><span class="mute small">kategória nélkül</span></button>` : `${ct} ${use}`;
  return `<span class="rinl">Ha a leírásban szerepel: ${kw} <span class="arrow">→</span> ${catPart} ${nt} ${adv}</span>`;
}
const advOpts = v => `<option value="" ${!v ? 'selected' : ''}>Nem megelőlegezés</option><option value="ask" ${v === 'ask' ? 'selected' : ''}>Megelőlegezés, a neveket később adom meg</option>${fgroups().map(g => `<option value="${h(g.id)}" ${v === g.id ? 'selected' : ''}>Megelőlegezés: ${h(g.name)} (${g.members.length} fő, egyenlő részek)</option>`).join('')}`;
const useChips = (sb, attrs) => `<button type="button" class="chip ${!sb || !sb.length ? 'on' : ''}" ${attrs} data-p="none" title="A szabály csak a kategóriát adja meg, a szétosztást a kategória alapértéke dönti el">Nincs</button><button type="button" class="chip payer ${sb && sb[0] === 'payer' ? 'on' : ''}" ${attrs} data-p="payer">Aki fizette</button><button type="button" class="chip all ${isAll(sb) ? 'on' : ''}" ${attrs} data-p="all">Mindenki</button><span class="pillsep"></span>${S.people.map(p => { const on = !isAll(sb) && (sb || []).includes(p.id) && sb[0] !== 'payer'; return `<button type="button" class="chip ${on ? 'on' : ''}" style="--pc:${pcolor(p.id)}" ${attrs} data-p="${h(p.id)}" aria-pressed="${h(on)}">${h(p.name)}</button>`; }).join('')}`;
const nextUse = (sb, p) => nextCatUse(sb, p);
const nextUseOld = (sb, p) => { if (p === 'payer') return null; if (p === 'all') return S.people.map(x => x.id); let x = isAll(sb) ? [] : (sb || []); x = x.includes(p) ? x.filter(y => y !== p) : [...x, p]; return x.length ? x : null; };
async function ruleUpdate(id, patch) {
  const old = S.rules.map(r => ({ ...r })), st = stamp();
  S.rules = S.rules.map(r => r.id !== id ? r : { ...r, ...patch, updated_by: st.by, updated_at: st.at });
  await call('saveColl', 'rules', S.rules);
  toast('Szabály mentve.', { action: { label: 'Visszavonás', fn: async () => { S.rules = old; await call('saveColl', 'rules', S.rules); render(); } } });
}
function rulePreview() {
  const E = ui.ruleEd, hits = ruleHits(E.match.trim());
  if (!E.match.trim()) return '<p class="small mute">Írj be egy szövegrészt, és megmutatom, mely meglévő tételekre illik.</p>';
  if (!hits.length) return '<p class="note sun small">Egyik meglévő tételre sem illik. Nézd meg, hogyan szerepel a bolt neve a kivonatban (például „SPAR” vagy „SPAR MO”).</p>';
  const pos = S.rules.findIndex(r => r.id === E.id), before = pos < 0 ? [] : S.rules.slice(0, pos).filter(r => r.match && r.category);
  const other = hits.filter(t => before.some(r => lc(t.desc).includes(lc(r.match))));
  return `<p class="small"><b>${hits.length} meglévő tételre illik.</b>${other.length ? ` <span class="warn">${other.length} tételre egy másik, előrébb álló szabály is illik, azoknál az nyer.</span>` : ''}</p>
    <table class="small">${hits.slice(0, 8).map(t => `<tr><td style="white-space:nowrap">${fdate(t.date)}</td><td>${h(t.desc)}</td><td class="n">${fmt(hufOf(t))}</td><td class="mute">${t.category ? h(catName(t.category)) : 'besorolatlan'}</td></tr>`).join('')}</table>${hits.length > 8 ? `<p class="small mute">…és még ${hits.length - 8}.</p>` : ''}`;
}
function vRules() {
  const E = ui.ruleEd, q = lc(ui.ruleQ || '');
  const by = ui.ruleBy || '', creators = [...new Set(S.rules.map(r => r.created_by || ''))];
  const st = ruleStats(), kind = ui.ruleKind || '';
  const kindOk = r => !kind || (kind === 'dup' ? st.dup.has(r.id) : kind === 'none' ? !st.hits.get(r.id) : kind === 'lost' ? st.hits.get(r.id) > 0 && !st.wins.get(r.id) : true);
  const rules = S.rules.filter(r => (!q || lc(r.match).includes(q) || lc(catName(r.category)).includes(q)) && (!by || (by === '-' ? !r.created_by : r.created_by === by)) && kindOk(r));
  const editor = E ? `<div class="card ruleed"><h2>${E.id && S.rules.some(r => r.id === E.id) ? 'Szabály szerkesztése' : 'Új szabály'}</h2>${S.rules.some(r => r.id === E.id) ? ruleMeta(E).replace('class="sub"', 'class="small mute" style="margin:-6px 0 10px"') : ''}
    <div class="rsent"><label>Ha a leírásban szerepel<input type="text" id="reMatch" value="${h(E.match)}" placeholder="pl. SPAR" autocomplete="off"></label>
      <label>akkor a kategória<select id="reCat">${catOpts(E.category)}</select></label></div>
    <div style="margin:12px 0 4px" class="small">Ki használja? <span class="mute">„Nincs”: a szabály csak a kategóriát adja meg, a szétosztást a kategória alapértéke dönti el. „Aki fizette”: annak a saját kiadása, akinek a kártyájáról ment. „Mindenki”: közös, egyenlően elosztva. Vagy jelöld ki, kik használják.</span></div>
    <div class="pills">${useChips(E.shared_by, 'data-act="reShare"')}</div>
    <div style="margin:14px 0 4px" class="small">Saját leírás <span class="mute">(nem kötelező; ez látszik majd a banki szöveg helyett, például „Futár”; amit kézzel írtál be, azt nem írja felül)</span>:</div>
    <input type="text" id="reNote" value="${h(E.note || '')}" placeholder="pl. Futár" autocomplete="off" style="width:100%;max-width:420px">
    <div style="margin:14px 0 4px" class="small">Megelőlegezés <span class="mute">(ha az ilyen tételeket általában másoknak is fizeted, például közös rendelés a barátokkal)</span>:</div>
    <select id="reAdv" style="max-width:100%">${advOpts(E.adv || '')}</select>
    <h3 style="margin:16px 0 6px">Próba a meglévő tételeken</h3><div id="rePrev">${rulePreview()}</div>
    <div class="row end" style="margin-top:14px"><button class="b" data-act="reCancel">Mégse</button><button class="b p" data-act="reSave">Mentés</button></div></div>` : '';
  return `<div class="card"><h2 style="margin-top:0">Hogyan működnek a szabályok?</h2>
    <p class="small" style="margin:0">Amikor új tételek jönnek egy importból, az app a leírásuk alapján magától besorolja őket. Egy szabály egy mondat: <i>ha a leírásban szerepel ez a szöveg, akkor ez legyen a kategória</i>, és ha megadod, kik használják közösen. A kis- és nagybetű nem számít.</p>
    <p class="small mute" style="margin:8px 0 0">Ha több szabály is illik, a listában előrébb álló nyer. Ha egy sem illik, a bank saját kategóriája dönt (Számlák oldal). A szabályok felülírják a bank kategóriáját és a korábbi automatikus besorolást, de amit kézzel beállítottál, azt soha. A Tranzakciók oldalon a <b>Megjegyez</b> gomb is szabályt készít.</p>
    <p class="small" style="margin:8px 0 0">A listában egy szabály bármelyik részére (szöveg, kategória, ki használja) kattintva ott helyben módosíthatod. A <b>Részletek</b> gomb megmutatja, mely tételekre illik, és ott állíthatod be azt is, hogy a szabály megelőlegezésnek jelölje a tételt.</p></div>
  ${editor}
  <div class="card"><div class="row" style="margin-bottom:8px"><input type="search" id="ruleQ" placeholder="Keresés (szöveg vagy kategória)…" value="${h(ui.ruleQ || '')}" style="flex:1"><select id="ruleKind" aria-label="Szűrés" class="${kind ? 'on' : ''}"><option value="">Minden szabály (${S.rules.length})</option><option value="dup" ${kind === 'dup' ? 'selected' : ''}>Duplikátumok (${st.dup.size})</option><option value="none" ${kind === 'none' ? 'selected' : ''}>Nincs illő tétel (${S.rules.filter(r => !st.hits.get(r.id)).length})</option><option value="lost" ${kind === 'lost' ? 'selected' : ''}>Mindig egy előrébb álló nyer (${S.rules.filter(r => st.hits.get(r.id) > 0 && !st.wins.get(r.id)).length})</option></select>${creators.length > 0 ? `<select id="ruleBy" aria-label="Ki hozta létre"><option value="">Bárki hozta létre</option>${creators.map(c => `<option value="${h(c || '-')}" ${by === (c || '-') ? 'selected' : ''}>${h(whoName(c))} (${S.rules.filter(r => (r.created_by || '') === c).length})</option>`).join('')}</select>` : ''}${E ? '' : '<button class="b p" data-act="addRule">+ Új szabály</button>'}</div>
    ${rules.length ? `<table class="rules">${rules.map(r => { const n = ruleHits(r.match).length; return `<tr class="${h(E && E.id === r.id ? 'sel' : '')}"><td>${ruleSentenceInl(r)}${ruleMeta(r)}</td><td class="n small mute" style="white-space:nowrap">${n ? n + ' tételre illik' : 'még semmire'}${st.dup.has(r.id) ? '<div class="warn">duplikátum</div>' : ''}${n && st.hits.get(r.id) > 0 && !st.wins.get(r.id) ? '<div class="warn" title="Minden tételénél egy előrébb álló szabály is illik, és az nyer">mindig más nyer</div>' : ''}</td><td class="n" style="white-space:nowrap"><button class="b small" data-act="ruleEdit" data-id="${h(r.id)}" title="Megnyitja a szerkesztőt: látod, mely tételekre illik, és itt állíthatod be a megelőlegezést is">Részletek</button> <button class="x" data-act="delRule" data-id="${h(r.id)}" title="Törlés" aria-label="Törlés">✕</button></td></tr>`; }).join('')}</table>`
      : `<p class="small mute">${S.rules.length ? 'Nincs találat.' : 'Még nincs szabály.'}</p>`}
    ${S.rules.length ? '<div class="row" style="margin-top:12px"><button class="b small" data-act="reapply">Szabályok alkalmazása most</button></div>' : ''}</div>`;
}
// Drag and drop on the Kategóriák tab, with pointer events so it works with mouse and touch alike.
let drag = null;
function dragStart(e, grip) {
  e.preventDefault();
  const kind = grip.dataset.drag, src = kind === 'grp' ? grip.closest('details.catgrp') : grip.closest('tr[data-cat]');
  const label = kind === 'grp' ? grip.dataset.g : (cat(grip.dataset.id) || {}).name;
  const ghost = document.createElement('div'); ghost.className = 'dragghost'; ghost.textContent = (kind === 'grp' ? '▤ ' : '') + label; document.body.appendChild(ghost);
  drag = { kind, g: grip.dataset.g, id: grip.dataset.id, src, ghost, target: null, pos: null };
  src.classList.add('dragging'); document.body.classList.add('isdragging');
  dragMove(e);
  window.addEventListener('pointermove', dragMove); window.addEventListener('pointerup', dragEnd); window.addEventListener('pointercancel', dragEnd);
}
function dragMark(el, cls) {
  document.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach(x => x.classList.remove('drop-before', 'drop-after', 'drop-into'));
  if (el) el.classList.add(cls);
}
function dragMove(e) {
  if (!drag) return;
  drag.ghost.style.left = e.clientX + 12 + 'px'; drag.ghost.style.top = e.clientY + 8 + 'px';
  if (e.clientY < 60) window.scrollBy(0, -14); else if (e.clientY > innerHeight - 60) window.scrollBy(0, 14);
  const under = document.elementFromPoint(e.clientX, e.clientY); drag.target = null;
  if (!under) return dragMark(null);
  if (drag.kind === 'grp') {
    const d = under.closest('details.catgrp');
    if (!d || d === drag.src) return dragMark(null);
    const r = d.getBoundingClientRect(); drag.pos = e.clientY < r.top + r.height / 2 ? 'before' : 'after'; drag.target = d.dataset.g;
    return dragMark(d, 'drop-' + drag.pos);
  }
  const row = under.closest('tr[data-cat]');
  if (row && row !== drag.src) { const r = row.getBoundingClientRect(); drag.pos = e.clientY < r.top + r.height / 2 ? 'before' : 'after'; drag.target = row.dataset.cat; return dragMark(row, 'drop-' + drag.pos); }
  const d = under.closest('details.catgrp');
  if (d && !row) { drag.pos = 'into'; drag.target = d.dataset.g; return dragMark(d, 'drop-into'); }
  dragMark(null);
}
async function dragEnd() {
  const D = drag; if (!D) return; drag = null;
  window.removeEventListener('pointermove', dragMove); window.removeEventListener('pointerup', dragEnd); window.removeEventListener('pointercancel', dragEnd);
  D.ghost.remove(); D.src.classList.remove('dragging'); document.body.classList.remove('isdragging'); dragMark(null);
  if (!D.target) return;
  if (D.kind === 'grp') {
    const o = allGroups().filter(x => x !== D.g); o.splice(o.indexOf(D.target) + (D.pos === 'after' ? 1 : 0), 0, D.g);
    await saveCatGroups(o); render(); return;
  }
  const c = cat(D.id); if (!c) return;
  const from = c.grp, list = S.categories.filter(x => x !== c);
  if (D.pos === 'into') {
    c.grp = D.target; const last = list.map(x => x.grp).lastIndexOf(D.target);
    list.splice(last < 0 ? list.length : last + 1, 0, c);
  } else {
    const t = cat(D.target); c.grp = t.grp; list.splice(list.indexOf(t) + (D.pos === 'after' ? 1 : 0), 0, c);
  }
  S.categories = list; await call('saveColl', 'categories', S.categories);
  if (from !== c.grp) toast(`${c.name} → ${c.grp}`);
  render();
}
async function saveCatGroups(order) { S.settings.catGroups = order; await call('setSetting', 'catGroups', order); }

// ---------- ACCOUNTS (own cards for Tags, all for admins) ----------
const myAccounts = () => S.role === 'admin' ? S.accounts : S.accounts.filter(a => myPerson() && a.owner === myPerson().id);
const canEditAcct = a => a && (S.role === 'admin' || (myPerson() && a.owner === myPerson().id));
function vAccts() {
  const me = myPerson(), list = myAccounts();
  const title = S.role === 'admin' ? 'Számlák' : 'Számláim';
  if (S.role !== 'admin' && !me) return `<h1>${title}</h1><div class="card">A Google-fiókod még nincs egy személyhez kötve ebben a háztartásban. Kérd meg az admint, hogy kössön össze vele (Személyek és meghívás oldal).</div>`;
  if (!list.find(a => a.id === ui.accSel)) ui.accSel = (list[0] || {}).id;
  const a = acct(ui.accSel);
  const newForm = `<div class="card"><h2>Új számla vagy kártya</h2><p class="small mute">Új bank vagy új kivonatfajta esetén is ide vedd fel. Az első importnál megadod, melyik oszlop mit jelent, és ezt megjegyzi.</p>
    <div class="fields"><label>Név<input type="text" id="naName" placeholder="pl. ${h(me ? me.name : 'Saját')} OTP kártya"></label><label>Bank<select id="naBank">${['OTP', 'Erste', 'Wise', 'Revolut', 'Egyéb'].map(b => `<option>${b}</option>`).join('')}</select></label>
    ${S.role === 'admin' ? `<label>Kié<select id="naOwner">${personOpts(me ? me.id : '')}</select></label>` : ''}<div class="act"><button class="b p" data-act="addAcct">Hozzáadás</button>${a ? '<button class="b" data-act="accNewOff">Mégse</button>' : ''}</div></div></div>`;
  const tabs = `<div class="segs" style="margin-bottom:16px">${list.map(x => `<button class="seg ${x.id === a.id && !ui.accNew ? 'on' : ''}" data-act="accSel" data-id="${h(x.id)}">${S.role === 'admin' ? pdot(x.owner) : ''}${h(x.name)}</button>`).join('')}<button class="seg ${ui.accNew ? 'on' : ''}" data-act="accNew">+ Új számla</button></div>`;
  if (a && ui.accNew) return `<h1>${title}</h1>${tabs}${newForm}`;
  if (!a) return `<h1>${title}</h1><p class="lead">Itt veheted fel a bankszámlákat és kártyákat. Minden kártyának van gazdája: az ő kiadásaként számít, amit róla fizettek.</p>${newForm}`;
  const cats = [...new Set([...Object.keys(catMapOf(a)), ...S.tx.filter(t => t.accountId === a.id).map(t => t.bankCat).filter(Boolean)])].sort((x, y) => x.localeCompare(y, 'hu'));
  const cnt = b => S.tx.filter(t => t.accountId === a.id && t.bankCat === b).length;
  const catRow = b => `<tr><td>${h(b)}</td><td class="n">${cnt(b) || ''}</td><td><select data-act="catmap" data-id="${h(b)}" aria-label="Kategória az appban">${catOpts(catMapOf(a)[b] || '')}</select></td></tr>`;
  const used = cats.filter(b => cnt(b)), unused = cats.filter(b => !cnt(b));
  return `<h1>${title} ${helpQ('bankcat')}</h1><p class="lead">${S.role === 'admin' ? 'Minden számla és kártya, a saját banki kategória-párosításukkal.' : 'A saját kártyáid és a hozzájuk tartozó banki kategória-párosítás.'}</p>
  ${tabs}
  <div class="card"><h2>A számla adatai</h2><div class="fields">
    <label>Név<input type="text" data-act="aname" data-id="${h(a.id)}" value="${h(a.name)}"></label>
    <div><span class="fl">Bank</span><b>${h(a.bank)}</b></div>
    ${S.role === 'admin' ? `<label>Kié<select data-act="aowner" data-id="${h(a.id)}">${personOpts(a.owner)}</select></label>` : `<div><span class="fl">Kié</span><b>${h(pname(a.owner))}</b></div>`}
    <div><span class="fl">Tételek</span><b>${S.tx.filter(t => t.accountId === a.id).length}</b></div>
    <label class="chkrow"><input type="checkbox" data-act="aincoming" data-id="${h(a.id)}" ${(S.settings.noIncoming || []).includes(a.id) ? '' : 'checked'} ${canEditAcct(a) ? '' : 'disabled'} style="margin-top:3px"><span><b>Bejövő pénz használata</b><br><span class="small mute">A bejövő tételeket (fizetés, visszautalás, feltöltés) importáláskor mindig elmentem. Ha ez be van kapcsolva, látszanak a tranzakciók között, és felhasználom őket a megelőlegezések visszafizetéséhez és a saját számlák közötti átvezetések felismeréséhez. Kikapcsolva rejtve maradnak. Költésként sosem számítanak.</span></span></label>
    <label class="chkrow"><input type="checkbox" data-act="aremind" data-id="${h(a.id)}" ${(S.settings.noRemind || []).includes(a.id) ? '' : 'checked'} ${canEditAcct(a) ? '' : 'disabled'} style="margin-top:3px"><span><b>Figyelmeztetés hiányos időszakra</b><br><span class="small mute">Az Áttekintésen szólok, ha a választott időszak végéig nincs betöltve ennek a számlának a kivonata. Kapcsold ki, ha a számlát már nem használjátok.</span></span></label>
    ${a.mapping && a.mapping.map && a.mapping.map.skipIncoming && !S.tx.some(t => t.accountId === a.id && t.amount > 0) ? `<p class="note sun small" style="flex-basis:100%;margin:0">Korábban ennél a számlánál a bejövő tételek kimaradtak az importból. Ha kellenek, importáld újra a kivonatokat: a már meglévő tételeket nem duplázom, csak a hiányzókat veszem fel.</p>` : ''}
    <div class="act">${a.mapping ? `<button class="b small" data-act="forgetMap" data-id="${h(a.id)}" title="Az oszlopok párosítását a következő importnál újra megkérdezi">Oszlopbeállítás törlése</button>` : ''}<button class="b small d" data-act="delAcct" data-id="${h(a.id)}">Számla törlése</button></div></div></div>
  <div class="card"><h2>Banki kategóriák párosítása</h2>
    <p class="small" style="margin-top:0">Néhány bank (például az OTP) a kivonatban minden tételhez saját kategóriát ír, például „Bevásárlás” vagy „Vendéglátás”. Itt adhatod meg, hogy ezek melyik kategóriának feleljenek meg az appban. Ha egy tételre nincs szabály, ez alapján kap kategóriát. Ha üresen hagyod, a tétel átnézésre vár.</p>
    <p class="small mute">A lista magától bővül: ha egy importban új banki kategória jön, itt megjelenik.</p>
    ${used.length ? `<table><tr><th>A bank kategóriája</th><th class="n">Tételek</th><th>Kategória az appban</th></tr>${used.map(catRow).join('')}</table>`
      : '<p class="note sun small">Ennek a kártyának még nincs olyan tétele, amelyben banki kategória lett volna. Importálj egy kivonatot, és ha van benne kategória oszlop, az értékei itt megjelennek.</p>'}
    ${unused.length ? `<details style="margin-top:10px"><summary class="lnk small" style="cursor:pointer">Továbbiak: ${unused.length} előre beállított párosítás, amely még nem fordult elő</summary><table style="margin-top:6px">${unused.map(catRow).join('')}</table></details>` : ''}
    <div class="row" style="margin-top:12px"><button class="b small" data-act="reapply">Szabályok és banki párosítás alkalmazása most</button></div></div>
`;
}
let accessCache = null;
const roleOpts = sel => [['member', 'Tag'], ['admin', 'Admin'], ['viewer', 'Megtekintő']].map(([k, l]) => `<option value="${h(k)}" ${k === sel ? 'selected' : ''}>${l}</option>`).join('');
async function setAdmin(email, on) {
  const a = (S.settings.admins || []).filter(x => lc(x) !== lc(email));
  if (on) a.push(email);
  S.settings.admins = a; await call('setSetting', 'admins', a);
}
function vSetData() {
  const link = new URL('../', location.href).href;
  return `<h1>Általános ${helpQ('archive')}</h1><p class="lead">A háztartás táblázata, a szereped, a lezárt évek és a többi általános beállítás.</p>
  ${S.demo ? `<div class="card"><h2>Próba mód</h2><p>Most bejelentkezés nélkül próbálod az appot: az adatok csak ebben a böngészőben vannak, és senki más nem látja őket.</p><button class="b p" data-act="exitDemo">Kilépés a próba módból</button></div>` : `
  <div class="card"><h2>${h(S.title)}</h2><p>Minden adat ebben a Google-táblázatban van. A Google minden módosítást megőriz (a táblázatban: Fájl → Verzióelőzmények), így bármikor vissza lehet állni egy korábbi állapotra. Kézzel ne rendezd át a sorokat.</p>
    <div class="row"><a class="b" href="${h(S.url)}" target="_blank" rel="noopener">Megnyitás a Google Táblázatokban</a><button class="b" data-act="switchHh">Másik háztartás</button><button class="b" data-act="signOut">Kijelentkezés</button></div></div>
`}
  ${S.role === 'admin' ? `<div class="card"><h2>Bevezető</h2><p class="small">A négy lépéses bevezető végigvezet a személyeken, a kártyákon és az első importon. Új háztartásnál magától indul.</p><button class="b" data-act="wizReopen">Bevezető megnyitása</button></div>` : ''}
  <div class="card"><h2>A szereped: ${{ admin: 'admin', member: 'tag', viewer: 'megtekintő' }[S.role]}</h2><p class="small" style="margin-bottom:${S.role === 'admin' && !S.demo ? '12px' : '0'}">${{
    admin: 'Mindent kezelhetsz: személyeket, meghívást, kategóriákat, szabályokat és a beállításokat.',
    member: 'Importálhatsz a saját kártyáidra, besorolhatsz és szabályt menthetsz. A beállításokat az admin kezeli.',
    viewer: 'Ebben a háztartásban csak a kimutatásokat látod. Ha szerkesztenéd, kérd meg az admint, hogy kössön össze egy személlyel.' }[S.role]}</p>
    ${S.role === 'admin' && !S.demo ? '<button class="b" data-go="setPeople">Családtagok meghívása</button>' : ''}</div>
  <div class="card"><h2>Barátoknak</h2><p class="small">Az app linkjét bárkinek elküldheted. Ők a saját háztartásukat hozzák létre a saját Google Drive-jukban, a te adataidat nem látják.</p><button class="b" data-act="copyLink">App linkjének másolása</button></div>

  ${S.role === 'admin' ? vArchive() : ''}
  <div class="card edit-only admin-only"><h2>Minden adat törlése</h2><p class="small mute">${S.demo ? '' : 'A Google verzióelőzményeiből visszaállítható.'}</p><button class="b d" data-act="reset">Minden adat törlése</button></div>`;
}

// ---------- EXCHANGE RATES ----------
const FX_URL = 'https://api.frankfurter.dev/v1/';
const usedCurrencies = () => [...new Set(S.tx.filter(t => !isSummary(t) && t.currency && t.currency !== 'HUF').map(t => t.currency))].sort();
let fxBusy = false;
// Fetches daily ECB rates for the currencies in use and stores monthly averages. Sends only currency codes and dates.
async function updateFx(force) {
  if (fxBusy || !S || !fxAuto() || S.role === 'viewer') return;
  const fx = S.settings.fx || {}, curs = usedCurrencies();
  const thisM = today().slice(0, 7);
  const unfixed = c => S.tx.filter(t => t.currency === c && !isSummary(t) && t.huf == null);
  const need = curs.filter(c => force || fx.checked !== today() || !(fx.monthly || {})[c] || unfixed(c).length);
  if (!need.length) { if (force) toast('Nincs olyan devizás tétel, amelynek hiányzik a forintértéke.'); return; }
  fxBusy = true;
  const monthly = { ...(fx.monthly || {}) }, failed = [], fixes = [];
  try {
    for (const c of need) {
      const have = monthly[c] || {}, open = unfixed(c);
      // from the oldest item without a fixed value (a week earlier, for weekends and holidays), or else the first missing month
      let from = (S.tx.filter(t => t.currency === c).map(t => t.date).sort()[0] || today()).slice(0, 7);
      while (have[from] && from < thisM) { const [y, m] = from.split('-').map(Number); from = Parse.ymd(new Date(y, m, 1)).slice(0, 7); }
      from += '-01';
      if (open.length) { const o = open.map(t => t.date).sort()[0], d = new Date(o); d.setDate(d.getDate() - 7); if (Parse.ymd(d) < from) from = Parse.ymd(d); }
      try {
        const r = await fetch(`${FX_URL}${from}..?base=${encodeURIComponent(c)}&symbols=HUF`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!r.ok) throw new Error(r.status);
        const j = await r.json(), daily = {}, acc = {};
        Object.entries(j.rates || {}).forEach(([d, v]) => { if (v && v.HUF) { daily[d] = v.HUF; (acc[d.slice(0, 7)] = acc[d.slice(0, 7)] || []).push(v.HUF); } });
        const days = Object.keys(daily).sort();
        if (!days.length) throw new Error('nincs adat');
        monthly[c] = { ...have };
        Object.entries(acc).forEach(([k, l]) => { monthly[c][k] = Math.round(l.reduce((a, b) => a + b, 0) / l.length * 100) / 100; });
        // the ECB rate of the item's own day; on weekends and holidays the last working day before it
        for (const t of open) {
          const before = days.filter(d => d <= t.date), d = before.length ? before[before.length - 1] : (t.date < days[0] ? null : days[0]);
          if (!d || t.date > today()) continue;
          t.huf = Math.round(Math.abs(t.amount) * daily[d] * 100) / 100;
          fixes.push({ id: t.id, huf: t.huf });
        }
      } catch (e) { failed.push(c); }
    }
    if (failed.length === need.length) { if (force) toast('Nem sikerült lekérni az árfolyamokat. Később újra próbálom, vagy add meg a forintösszeget a tételnél.', true); return; }
    if (fixes.length && S.role !== 'viewer') await call('updateTxMany', fixes);
    S.settings.fx = { monthly, checked: today() };
    await call('setSetting', 'fx', S.settings.fx);
    const left = S.tx.filter(noRate).length;
    if (force) toast((fixes.length ? `${fixes.length} tétel forintértékét rögzítettem.` : 'Nem volt új rögzíthető tétel.') + (left ? ` ${left} tételhez még nincs árfolyam.` : ''), left ? { err: true } : undefined);
    render();
  } catch (e) { /* call() already reported */ } finally { fxBusy = false; }
}

// ---------- INTERNAL TRANSFERS (money moved between the household's own accounts) ----------
const TRANSFER_DEFAULTS = { words: ['átvezetés', 'saját számla', 'saját számlák', 'top-up', 'topup', 'top up', 'feltöltés revolut', 'own account', 'exchanged to', 'átváltás', 'savings vault', 'megtakarítás'], days: 3, same: 0.5, cross: 3, banks: true };
const trCfg = () => ({ ...TRANSFER_DEFAULTS, ...(S.settings.transfer || {}) });
// Expenses that look like moving money to another own account, with the reason. Pairs (the other side was imported as incoming) are sure.
// A currency exchange inside one account (Revolut, Wise) is a pair too: the same account, another currency, about the same forint value.
function transferCandidates() {
  const no = new Set(S.settings.notInternal || []), C = trCfg();
  const banks = [...new Set(S.accounts.map(a => a.bank).filter(b => b && b !== 'Egyéb'))];
  const incoming = S.tx.filter(t => t.amount > 0 && !isSummary(t) && !incOff(t) && !t.pair && !usedRepay(t.id));
  const out = [];
  for (const t of S.tx) {
    if (!counted(t) || isSummary(t) || no.has(t.id) || t.accountId === 'manual') continue;
    const own = acct(t.accountId), d = lc(t.desc);
    const pair = incoming.find(u => (u.accountId !== t.accountId || u.currency !== t.currency) && acct(u.accountId) && Math.abs(new Date(u.date) - new Date(t.date)) <= C.days * 864e5
      && (u.currency === t.currency ? Math.abs(u.amount + t.amount) <= Math.max(1, Math.abs(t.amount) * C.same / 100) : Math.abs(hufOf(u) - hufOf(t)) <= hufOf(t) * C.cross / 100));
    if (pair) { out.push({ t, sure: true, pair, why: `párja: ${acct(pair.accountId).name}, ${fdate(pair.date)}, +${Math.abs(pair.amount).toLocaleString('hu-HU')} ${pair.currency === 'HUF' ? 'Ft' : h(pair.currency)}` }); continue; }
    const bank = C.banks && banks.find(b => (!own || own.bank !== b) && new RegExp('(^|[^a-z])' + lc(b) + '([^a-z]|$)').test(d));
    const word = C.words.map(lc).find(w => w && d.includes(w));
    if (bank) out.push({ t, sure: false, why: `a leírásban szerepel: ${bank} (van ilyen számlátok)` });
    else if (word) out.push({ t, sure: false, why: `a leírásban szerepel: „${word}”` });
  }
  return out;
}
// t.pair marks a manual internal transfer: the id of the other side, or '-' when it has none in the app.
async function markInternal(list, pairs = {}) {
  const ch = [];
  for (const t of list) {
    const o = pairs[t.id] && S.tx.find(x => x.id === pairs[t.id]);
    if (t.amount < 0) { t.category = IGNORE; t.catSrc = 'manual'; t.sharedBy = null; }
    t.pair = o ? o.id : (t.pair || '-');
    ch.push(t.amount < 0 ? { id: t.id, category: IGNORE, catSrc: 'manual', sharedBy: null, pair: t.pair } : { id: t.id, pair: t.pair });
    if (o) { o.pair = t.id; if (o.amount < 0) { o.category = IGNORE; o.catSrc = 'manual'; o.sharedBy = null; } ch.push(o.amount < 0 ? { id: o.id, category: IGNORE, catSrc: 'manual', sharedBy: null, pair: t.id } : { id: o.id, pair: t.id }); }
  }
  await call('updateTxMany', ch);
}
// Undo for a manual mark: restores the fields of every item it touched.
const snapTx = l => l.filter(Boolean).map(t => ({ id: t.id, category: t.category ?? null, catSrc: t.catSrc || '', sharedBy: t.sharedBy || null, pair: t.pair || '' }));
async function restoreTx(snap) { snap.forEach(c => Object.assign(S.tx.find(x => x.id === c.id) || {}, c)); await call('updateTxMany', snap); render(); }
// Other side of a transfer: opposite sign, another of the household's accounts, within 7 days, similar amount first.
function pairCands(t) {
  return S.tx.filter(u => u.id !== t.id && !u.deleted && !isSummary(u) && (u.amount > 0) !== (t.amount > 0) && (u.accountId !== t.accountId || u.currency !== t.currency) && acct(u.accountId) && (!u.pair || u.pair === t.id)
    && !usedRepay(u.id) && Math.abs(new Date(u.date) - new Date(t.date)) <= 7 * 864e5)
    .map(u => ({ u, d: Math.abs(hufOf(u) - hufOf(t)) / Math.max(1, hufOf(t)) })).filter(x => x.d <= 0.2).sort((x, y) => x.d - y.d).slice(0, 8);
}
async function internalEdit(t) {
  const c = pairCands(t), cur = t.pair && t.pair !== '-' ? t.pair : (c[0] && c[0].d <= 0.01 ? c[0].u.id : '');
  const opt = (id, label) => `<label class="chkrow" style="margin:6px 0"><input type="radio" name="ipair" value="${h(id)}" ${id === cur ? 'checked' : ''}><span>${label}</span></label>`;
  let sel = cur;
  const p = modal('Belső átutalás', `<p class="small">${h(dsc(t))}, ${fdate(t.date)}: <b>${t.amount > 0 ? '+' : ''}${fmt(hufOf(t))}</b></p>
    <p class="small mute">Pénzmozgás a háztartás saját számlái között (például OTP-ről Revolutra, vagy egymásnak). Nem költés, ezért nem számít bele a kimutatásokba, és visszafizetésként sem ajánlom fel.</p>
    <div class="small"><b>A másik oldala</b> ${t.amount > 0 ? '(a kimenő tétel)' : '(a bejövő tétel)'}:</div>
    ${c.map(x => opt(x.u.id, `${fdate(x.u.date)}, ${h(acct(x.u.accountId).name)}: ${x.u.amount > 0 ? '+' : ''}${fmt(hufOf(x.u))} <span class="mute">${h(dsc(x.u).slice(0, 40))}</span>`)).join('')}
    ${opt('', c.length ? 'Egyik sem / nincs importálva' : 'Nem találtam hasonló tételt a többi számlán (±7 nap). Így is megjelölhetem.')}`, t.pair ? 'Mentés' : 'Belső átutalás');
  document.querySelectorAll('#modal input[name=ipair]').forEach(r => r.onchange = () => { sel = r.value; });
  if (!(await p)) return;
  const old = t.pair && t.pair !== '-' ? S.tx.find(x => x.id === t.pair) : null, o = sel ? S.tx.find(x => x.id === sel) : null;
  const snap = snapTx([t, old, o]);
  if (old && old !== o) { old.pair = ''; if (old.amount < 0 && old.category === IGNORE) { old.category = null; old.catSrc = ''; } await call('updateTx', old.id, { pair: '', category: old.category, catSrc: old.catSrc }); }
  if (!o) t.pair = '-';
  await markInternal([t], o ? { [t.id]: o.id } : {});
  toast(o ? 'Belső átutalás, a párjával együtt. Nem számít bele a költésekbe.' : 'Belső átutalásnak jelölve, nem számít bele a költésekbe.', { action: { label: 'Visszavonás', fn: () => restoreTx(snap) } });
  render();
}
async function internalOff(t) {
  const o = t.pair && t.pair !== '-' ? S.tx.find(x => x.id === t.pair) : null, snap = snapTx([t, o]);
  const ch = [t, o].filter(Boolean).map(x => { x.pair = ''; const f = { id: x.id, pair: '' }; if (x.amount < 0 && x.category === IGNORE) { x.category = null; x.catSrc = ''; f.category = null; f.catSrc = ''; } return f; });
  await call('updateTxMany', ch);
  // so that the suggestion list does not offer it again straight away
  S.settings.notInternal = [...new Set([...(S.settings.notInternal || []), ...[t, o].filter(x => x && x.amount < 0).map(x => x.id)])].slice(-500); await call('setSetting', 'notInternal', S.settings.notInternal);
  toast(`Már nem belső átutalás.${t.amount < 0 ? ' Sorold be újra, ha költés.' : ''}`, { action: { label: 'Visszavonás', fn: () => restoreTx(snap) } });
  render();
}
const isInternal = t => !!t.pair;
function internalLine(t) {
  if (!t.pair) return '';
  const o = t.pair !== '-' && S.tx.find(x => x.id === t.pair), a = o && acct(o.accountId);
  return `<div class="sub intrl"><span class="chip ro intr">⇄ Belső átutalás</span> ${o ? `<a class="lnk" data-act="internalEdit" data-id="${h(t.id)}" title="A párja módosítása">párja: ${h(a ? a.name : '')}, ${fdate(o.date)}</a>` : `<a class="lnk" data-act="internalEdit" data-id="${h(t.id)}">párja nincs megadva</a>`}, <a class="lnk" data-act="internalOff" data-id="${h(t.id)}">megszüntetés</a></div>`;
}

function vTransfers() {
  const c = transferCandidates();
  if (!c.length) return `<div class="card">${empty('Nincs több gyanús átutalás.', '<div class="small">Amit belső átutalásnak jelöltél, a „Kihagyott / bejövő” szűrőben találod.</div>')}</div>`;
  return `<div class="card"><h2>Lehetséges belső átutalások</h2><p class="small mute">Ezek a tételek úgy néznek ki, mintha pénzt tettél volna át a saját másik számládra (például OTP-ről Revolutra). Ha az, jelöld belső átutalásnak: így nem számít bele a költésekbe, és a másik oldalon sem lesz kétszer.</p>
    <table><tr><th>Dátum</th><th>Leírás</th><th class="n">Összeg</th><th>Miért gyanús</th><th></th></tr>${c.map(x => `<tr><td style="white-space:nowrap">${fdate(x.t.date)}</td><td>${h(dsc(x.t))}<div class="sub">${pdot(x.t.payer)}${h((acct(x.t.accountId) || {}).name || '')}</div></td><td class="n">${fmt(hufOf(x.t))}</td><td class="small">${x.sure ? '<b class="pos">biztos</b>, ' : ''}${x.why}</td>
      <td class="n" style="white-space:nowrap"><button class="b small p" data-act="internalYes" data-id="${h(x.t.id)}">Belső átutalás</button> <button class="b small" data-act="internalNo" data-id="${h(x.t.id)}">Nem az</button></td></tr>`).join('')}</table>
    ${c.length > 1 ? `<div class="row" style="margin-top:10px"><button class="b small" data-act="internalAll">Mind a ${c.length} belső átutalás</button></div>` : ''}</div>`;
}

// ---------- REGULAR COSTS: utilities trend and recurring items ----------
const utilCat = () => cat('util') ? 'util' : (S.categories.find(c => /közm|rezsi/i.test(c.name)) || {}).id;
// Months shown: those of the period (at least 12, ending with the period's last month). Six earlier months are counted too, as the spike baseline.
function utilMonths(from = '', to = '') {
  const cid = utilCat(), now = new Date(), ms = [];
  const firstTx = S.tx.reduce((m, t) => !m || t.date < m ? t.date : m, '');
  const end = to && to < Parse.ymd(now) ? new Date(+to.slice(0, 4), +to.slice(5, 7) - 1, 1) : new Date(now.getFullYear(), now.getMonth(), 1);
  const start = from || firstTx ? new Date(+(from || firstTx).slice(0, 4), +(from || firstTx).slice(5, 7) - 1, 1) : end;
  const n = Math.min(60, Math.max(12, (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth() + 1));
  for (let i = n + 5; i >= 0; i--) { const x = new Date(end.getFullYear(), end.getMonth() - i, 1); ms.push({ y: x.getFullYear(), m: x.getMonth(), key: Parse.ymd(x).slice(0, 7), v: 0 }); }
  if (cid) S.tx.forEach(t => { if (counted(t) && t.category === cid) { const m = ms.find(m => m.key === t.date.slice(0, 7)); if (m) m.v += val(t); } });
  // a month is a spike when it is 30% (and at least 5000 Ft) above the average of the previous 6 months that had any utility cost
  ms.forEach((m, i) => { const prev = ms.slice(Math.max(0, i - 6), i).filter(x => x.v > 0); m.avg = prev.length >= 3 ? sum(prev, x => x.v) / prev.length : 0; m.spike = m.avg && m.v > m.avg * 1.3 && m.v - m.avg > 5000; m.inP = (!from || m.key >= from.slice(0, 7)) && (!to || m.key <= to.slice(0, 7)); });
  return ms.slice(6);
}
// Recurring items are recognised from the 400 days before the period's end (or today), whatever period is chosen.
function recurring(to = '') {
  const endD = to && to < today() ? new Date(to) : new Date(), since = Parse.ymd(new Date(endD - 400 * 864e5)), until = Parse.ymd(endD), by = {};
  S.tx.filter(t => counted(t) && !isSummary(t) && t.date >= since && t.date <= until).forEach(t => { const k = suggestKey(t.desc); if (k.length > 2) (by[k] = by[k] || []).push(t); });
  const out = [];
  for (const [k, l] of Object.entries(by)) {
    l.sort((a, b) => a.date.localeCompare(b.date));
    const months = new Set(l.map(t => t.date.slice(0, 7)));
    if (l.length < 2 || l.length > months.size * 1.5) continue;           // several a month: shopping, not a bill
    const vals = l.map(val), avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - avg) ** 2, 0) / vals.length);
    if (avg <= 0 || sd / avg > 0.35) continue;                              // amount jumps around: not a regular cost
    const gaps = l.slice(1).map((t, i) => (new Date(t.date) - new Date(l[i].date)) / 864e5).sort((a, b) => a - b), gap = gaps[Math.floor(gaps.length / 2)];
    const freq = gap >= 24 && gap <= 38 ? ['havonta', 1] : gap >= 50 && gap <= 70 ? ['kéthavonta', 2] : gap >= 80 && gap <= 100 ? ['negyedévente', 3] : gap >= 170 && gap <= 200 ? ['félévente', 6] : gap >= 340 && gap <= 390 ? ['évente', 12] : null;
    if (!freq || (freq[1] === 1 && l.length < 3)) continue;
    const last = l[l.length - 1], late = (endD - new Date(last.date)) / 864e5 > gap * 1.6;
    const inP = S.tx.filter(t => counted(t) && !isSummary(t) && suggestKey(t.desc) === k && inRange(t.date, ui.from, ui.to));
    out.push({ key: k, t: last, n: l.length, freq: freq[0], avg, monthly: avg / freq[1], late, pSum: sum(inP, val), pN: inP.length });
  }
  return out.sort((a, b) => (a.late - b.late) || b.monthly - a.monthly);
}
function vRegular() {
  const ms = utilMonths(ui.from, ui.to), max = Math.max(1, ...ms.map(m => m.v)), short = v => v >= 1e6 ? (v / 1e6).toLocaleString('hu-HU', { maximumFractionDigits: 1 }) + ' M' : v >= 1000 ? Math.round(v / 1000) + ' e' : Math.round(v) + '';
  const spikes = ms.filter(m => m.spike && m.inP), rec = recurring(ui.to), active = rec.filter(r => !r.late);
  const cid = utilCat(), pl = periodLabel(ui.from, ui.to), uSum = sum(S.tx.filter(t => counted(t) && t.category === cid && inRange(t.date, ui.from, ui.to)));
  return `<h1>Rendszeres kiadások ${helpQ('regular')}</h1><p class="lead">A rezsi alakulása és az előfizetéseitek. Az app javaslatot is tesz: ami rendszeresen ismétlődik, arról megkérdezi, előfizetés-e.</p>
  <div class="card"><h2>Közművek havonta</h2>
    ${cid ? `<p class="small" style="margin-top:0">${h(pl)}: <b>${fmt(uSum)}</b> közműre.</p>` : ''}
    ${spikes.length ? spikes.map(m => `<p class="note warn small">${m.y}. ${MONTHS[m.m]}: ${fmt(m.v)}, ez ${Math.round((m.v / m.avg - 1) * 100)}%-kal több az előző hónapok átlagánál (${fmt(m.avg)}). <a class="lnk" data-act="utilMonth" data-y="${h(m.y)}" data-m="${h(m.m)}">Mi volt benne?</a></p>`).join('') : ''}
    ${cid && ms.some(m => m.v) ? `<div class="months">${ms.map(m => `<div class="m ${m.spike ? 'sel' : ''} ${m.inP ? '' : 'outp'}" data-act="utilMonth" data-y="${h(m.y)}" data-m="${h(m.m)}" title="${m.y}. ${MONTHS[m.m]}: ${fmt(m.v)}"><span class="tip">${short(m.v)}</span><div class="col" style="height:${m.v / max * 100}%;${m.spike ? 'background:var(--plum)' : ''}"></div><div class="ml">${MSHORT[m.m]}</div></div>`).join('')}</div>
      <p class="small mute" style="margin:10px 0 0">A piros hónap szokatlanul magas: legalább 30%-kal több, mint az előző hónapok átlaga (ehhez a választott időszak előtti hónapokat is figyelembe veszem). A halvány hónapok a választott időszakon kívül esnek. Kattints egy hónapra a tételekért.</p>`
    : empty('Még nincs közmű kiadás az elmúlt 12 hónapban.', '<div class="small">A „Közművek” kategóriájú tételek jelennek meg itt.</div>')}</div>
  ${subsCard(rec)}`;
}

// ---------- SUBSCRIPTIONS: items of the Előfizetések category; recurring items are offered as suggestions ----------
const subsCat = () => cat('subs') ? 'subs' : (S.categories.find(c => /előfizet/i.test(c.name)) || {}).id;
const keyTx = k => S.tx.filter(t => counted(t) && !isSummary(t) && suggestKey(t.desc) === k);
async function subsYes(k) {
  let cid = subsCat();
  if (!cid) { S.categories.push({ id: 'subs', name: 'Előfizetések', grp: (cat('gift') || {}).grp || 'Extrák', use: null }); await call('saveColl', 'categories', S.categories); cid = 'subs'; }
  const l = keyTx(k), snap = snapTx(l), sample = (l[l.length - 1] || {}).desc || '';
  const word = k.split(' ').sort((a, b) => b.length - a.length)[0];
  const match = lc(sample).includes(k) ? k : word;
  l.forEach(t => { t.category = cid; t.catSrc = 'manual'; });
  await call('updateTxMany', l.map(t => ({ id: t.id, category: cid, catSrc: 'manual' })));
  let rule = null;
  if (match && match.length >= 3 && !S.rules.some(r => lc(r.match) === lc(match) && r.category === cid)) { const st = stamp(); rule = { id: uid(), match, category: cid, shared_by: null, created_by: st.by, created_at: st.at, updated_by: st.by, updated_at: st.at }; S.rules.unshift(rule); await call('saveColl', 'rules', S.rules); }
  toast(`Előfizetés: ${l.length} tétel átkerült az Előfizetések kategóriába${rule ? `, és a „${match}” szabály a jövőbelieket is oda sorolja` : ''}.`, { action: { label: 'Visszavonás', fn: async () => { if (rule) { S.rules = S.rules.filter(r => r !== rule); await call('saveColl', 'rules', S.rules); } await restoreTx(snap); } } });
}
async function subsNo(k, on) {
  S.settings.subsNo = on ? [...new Set([...(S.settings.subsNo || []), k])] : (S.settings.subsNo || []).filter(x => x !== k);
  await call('setSetting', 'subsNo', S.settings.subsNo);
}
function subsCard(rec) {
  const cid = subsCat(), no = new Set(S.settings.subsNo || []), util = utilCat();
  const subs = rec.filter(r => cid && r.t.category === cid);
  // Előfizetések items that are not (yet) recognised as recurring, e.g. a yearly one paid once so far
  const since = Parse.ymd(new Date(Date.now() - 400 * 864e5)), seen = new Set(subs.map(r => r.key)), extra = new Map();
  if (cid) S.tx.filter(t => counted(t) && !isSummary(t) && t.category === cid && t.date >= since).forEach(t => { const k = suggestKey(t.desc); if (!seen.has(k) && (!extra.has(k) || extra.get(k).t.date < t.date)) extra.set(k, { key: k, t, n: (extra.get(k) || { n: 0 }).n + 1 }); });
  const sugg = rec.filter(r => r.t.category !== cid && r.t.category !== util && !no.has(r.key));
  const active = subs.filter(r => !r.late), pl = periodLabel(ui.from, ui.to);
  const rowMeta = r => `${pdot(r.t.payer)}${h(pname(r.t.payer))}${isShared(r.t) ? ', közös' : ''}`;
  const click = r => S.canEdit === false ? '' : `class="click" data-act="findTx" data-q="${h(r.key)}"`;
  const pSumOf = k => { const l = keyTx(k).filter(t => inRange(t.date, ui.from, ui.to)); return [sum(l, val), l.length]; };
  return `<div class="card"><h2>Előfizetések</h2>
    ${subs.length || extra.size ? `<div class="stats"><div class="stat"><div class="l">Havonta összesen</div><div class="v">${fmt(sum(active, r => r.monthly))}</div></div><div class="stat"><div class="l">Évente összesen</div><div class="v">${fmt(sum(active, r => r.monthly) * 12)}</div></div><div class="stat"><div class="l">${h(pl)}</div><div class="v">${fmt(sum([...subs, ...extra.values()], r => pSumOf(r.key)[0]))}</div></div></div>
      <table><tr><th>Mi</th><th>Milyen gyakran</th><th class="n">Szokásos összeg</th><th class="n">Havonta</th><th class="n">Az időszakban</th><th>Utoljára</th></tr>
      ${subs.map(r => { const [ps, pn] = pSumOf(r.key); return `<tr ${click(r)} style="${h(r.late ? 'opacity:.6' : '')}"><td>${h(dsc(r.t))}<div class="sub">${rowMeta(r)}</div></td><td>${r.freq}<div class="sub">${r.n} alkalom</div></td><td class="n">${fmt(r.avg)}</td><td class="n">${r.late ? '<span class="small mute">megszűnt?</span>' : fmt(r.monthly)}</td><td class="n">${pn ? `${fmt(ps)}<div class="sub">${pn}×</div>` : '<span class="small mute">–</span>'}</td><td style="white-space:nowrap">${fdate(r.t.date)}</td></tr>`; }).join('')}
      ${[...extra.values()].map(r => { const [ps, pn] = pSumOf(r.key); return `<tr ${click(r)}><td>${h(dsc(r.t))}<div class="sub">${rowMeta(r)}</div></td><td><span class="small mute">még nem ismétlődött</span><div class="sub">${r.n} alkalom</div></td><td class="n">${fmt(hufOf(r.t))}</td><td class="n"><span class="small mute">–</span></td><td class="n">${pn ? fmt(ps) : '<span class="small mute">–</span>'}</td><td style="white-space:nowrap">${fdate(r.t.date)}</td></tr>`; }).join('')}</table>
      <p class="small mute" style="margin-bottom:0">Az Előfizetések kategóriájú tételek. A halvány sorok egy ideje nem jöttek: lehet, hogy lemondtátok őket. Kattints egy sorra a tételekért.</p>`
    : empty('Még nincs előfizetés.', `<div class="small">${sugg.length ? 'Nézd át lent a javaslatokat, vagy sorold' : 'Sorold'} a tételeket az Előfizetések kategóriába a Tranzakciók oldalon.</div>`)}</div>
  ${sugg.length ? `<div class="card"><h2>Ezek előfizetések? (${sugg.length})</h2><p class="small mute" style="margin-top:0">Ezek a tételek rendszeresen, hasonló összeggel ismétlődnek. Ha előfizetés, a ✓ az összeset az Előfizetések kategóriába teszi, és szabályt is készít a következőkre. Ha nem (például banki díj), a ✕ eltünteti a listából.</p>
    <table>${sugg.map(r => `<tr><td>${h(dsc(r.t))}<div class="sub">${rowMeta(r)}, ${h(catName(r.t.category))}</div></td><td>${r.freq}<div class="sub">${r.n} alkalom</div></td><td class="n">${fmt(r.avg)}</td>
      <td class="n edit-only" style="white-space:nowrap"><button class="b small p" data-act="subsYes" data-k="${h(r.key)}">✓ Előfizetés</button> <button class="x" data-act="subsNo" data-k="${h(r.key)}" title="Nem előfizetés, ne ajánld többé" aria-label="Nem előfizetés">✕</button></td></tr>`).join('')}</table></div>` : ''}
  ${no.size ? `<p class="small mute"><a class="lnk edit-only" data-act="subsReset">Elrejtett javaslatok visszahozása (${no.size})</a></p>` : ''}`;
}
// ---------- ADVANCES (Megelőlegezések) ----------
const norm = x => lc(x).normalize('NFD').replace(/[̀-ͯ]/g, '');
const nameHit = (desc, name) => { const d = norm(desc), w = norm(name).split(/\s+/).filter(x => x.length >= 3); return w.length > 0 && w.every(x => d.includes(x)); };
const ADV_DAYS = 60;
const advDate = a => { const t = a.tx && S.tx.find(x => x.id === a.tx); return t ? t.date : a.pre ? a.pre.date : null; };
const inWindow = (a, d) => { const d0 = advDate(a); return !!d0 && d >= d0 && (new Date(d) - new Date(d0)) / 864e5 <= ADV_DAYS; };
// Split bills recorded before the bank statement is in (a.pre = { desc, date, amount, payer }, a.tx empty until linked).
const advPres = () => (S.settings.advances || []).filter(a => !a.tx && a.pre);
// Own expenses that may be the bank item of a pre-recorded bill: close amount (within 3%), from 3 days before to 10 days after.
function preCands(a) {
  const p = a.pre, d0 = new Date(p.date), tol = Math.max(1, p.amount * 0.03), taken = advMap().byTx;
  return S.tx.filter(t => t.amount < 0 && !isSummary(t) && !t.pair && t.category !== IGNORE && !taken.has(t.id) && !tripOf(t) && !tripMap().used.has(t.id))
    .map(t => ({ t, dd: (new Date(t.date) - d0) / 864e5, da: Math.abs(hufOf(t) - p.amount) }))
    .filter(c => c.dd >= -3 && c.dd <= 10 && c.da <= tol)
    .sort((x, y) => (x.da > 1) - (y.da > 1) || (x.t.payer !== p.payer) - (y.t.payer !== p.payer) || Math.abs(x.dd) - Math.abs(y.dd));
}
async function preLink(advId, txId) {
  const before = S.settings.advances || [], a = before.find(x => x.id === advId), t = S.tx.find(x => x.id === txId); if (!a || !t) return;
  const old = { note: t.note || '', noteSrc: t.noteSrc || '' };
  S.settings.advances = before.map(x => x.id === advId ? { id: x.id, tx: txId, items: x.items, desc0: x.pre.desc } : x);
  await call('setSetting', 'advances', S.settings.advances);
  const setNote = a.pre.desc && !(t.note && t.noteSrc !== 'rule');
  if (setNote) { t.note = a.pre.desc; t.noteSrc = 'manual'; await call('updateTx', t.id, { note: t.note, noteSrc: 'manual' }); }
  toast(`Összekötve: ${fdate(t.date)}, ${fmt(hufOf(t))}.`, { action: { label: 'Visszavonás', fn: async () => { S.settings.advances = before; await call('setSetting', 'advances', before); if (setNote) { Object.assign(t, old); await call('updateTx', t.id, old); } render(); } } });
}
// Incoming items that might be this person's repayment: name in the description and/or the same amount, within 60 days.
function repayCands(a, i) {
  return S.tx.filter(u => u.amount > 0 && !u.pair && !isSummary(u) && !incOff(u) && !usedRepay(u.id) && inWindow(a, u.date))
    .map(u => ({ u, name: friendHit(u.desc, i.name), amt: Math.abs(hufOf(u) - i.amount) <= 1 }))
    .filter(c => c.name || c.amt).sort((x, y) => (y.name + y.amt) - (x.name + x.amt) || x.u.date.localeCompare(y.u.date));
}
// Friends remembered from earlier advances, most used first. Hidden names (settings.friendsHidden) are not offered.
function friends() {
  const hid = new Set((S.settings.friendsHidden || []).map(norm)), m = new Map();
  for (const a of S.settings.advances || []) { const t = S.tx.find(x => x.id === a.tx); for (const i of a.items) { const k = norm(i.name); if (hid.has(k)) continue; const f = m.get(k) || { name: i.name, n: 0, last: '' }; f.n++; if (t && t.date >= f.last) { f.last = t.date; f.name = i.name; } m.set(k, f); } }
  for (const g of S.settings.friendGroups || []) for (const n of g.members) { const k = norm(n); if (!hid.has(k) && !m.has(k)) m.set(k, { name: n, n: 0, last: '' }); }
  for (const tr of S.settings.trips || []) for (const n of tr.friends) { const k = norm(n); if (hid.has(k)) continue; const f = m.get(k) || { name: n, n: 0, last: '' }; f.n++; m.set(k, f); }
  return [...m.values()].sort((x, y) => y.n - x.n || y.last.localeCompare(x.last));
}
const fgroups = () => S.settings.friendGroups || [];
async function saveGroups(list) { S.settings.friendGroups = list; await call('setSetting', 'friendGroups', list); }
// The names of the latest advance, offered as one "same as last time" pick.
function lastCrew(skipTx) {
  const l = (S.settings.advances || []).filter(a => a.tx !== skipTx).map(a => ({ a, t: S.tx.find(x => x.id === a.tx) })).filter(x => x.t).sort((x, y) => y.t.date.localeCompare(x.t.date))[0];
  return l && l.a.items.length > 1 ? l.a.items.map(i => i.name) : null;
}
function advLine(t) {
  const tu = tripMap().used.get(t.id); if (tu) return `<div class="sub"><a class="lnk" data-act="tripOpen" data-id="${h(tu.tr.id)}">Közös program elszámolása: ${h(tu.tr.name)}</a></div>`;
  const tt = tripOf(t); if (tt) return `<div class="sub"><a class="lnk" data-act="tripOpen" data-id="${h(tt.id)}">Közös program: ${h(tt.name)}</a>, a tiétek ebből ${fmt(val(t))}</div>`;
  if (t.amount >= 0) { const r = advMap().repaid.get(t.id); return r ? `<div class="sub pos">visszafizetés: ${h(r.i.name)}</div>` : ''; }
  const a = advOf(t); if (!a) return '';
  if (a.auto) return `<div class="sub"><a class="lnk warn" data-act="advEdit" data-id="${h(t.id)}">Szabály szerint megelőlegezés${a.items.length ? ` (${a.items.length} fő)` : ''}, ellenőrizd</a></div>`;
  const open = advOpen(a);
  return `<div class="sub"><a class="lnk" data-act="advEdit" data-id="${h(t.id)}">Megelőlegezve ${a.items.length} főnek, ${fmt(advTotal(a))}</a>: ${open.length ? `<span class="warn">még ${open.length} tartozik</span>` : '<span class="pos">rendezve ✓</span>'}</div>`;
}
// Opens the split-bill editor for a bill that is not in the bank statement yet (new when a is empty).
// A full page (not a popup), so it is easy to fill in on a phone. State lives in ui.preEd until saved.
function advPreEdit(a) {
  const me = (myPerson() || S.people[0] || {}).id, p = a ? a.pre : { desc: '', date: today(), amount: '', payer: me };
  ui.preEd = { id: a ? a.id : null, desc: p.desc || '', date: p.date || today(), amount: p.amount ? String(p.amount) : '', payer: p.payer || me,
    items: a ? a.items.map(i => ({ ...i, amount: String(i.amount) })) : [{ id: uid(), name: '', amount: '', paid: null }] };
  go('advPre');
}
const preTotal = () => Math.abs(Parse.amount(ui.preEd.amount || '') || 0);
const preSumTxt = () => { const tot = ui.preEd.items.reduce((x, i) => x + (+i.amount || 0), 0); return `Másoké: ${fmt(tot)}, a tiétek: ${fmt(Math.max(0, preTotal() - tot))}`; };
function vAdvPre() {
  const E = ui.preEd; if (!E) { ui.page = 'advances'; return vAdvances(); }
  const fr = friends(), has = n => E.items.some(i => norm(i.name) === norm(n)), chips = fr.filter(f => !has(f.name)).slice(0, 14);
  return `<a class="back" data-act="preBack">Baráti elszámolások</a>
  <h1>${E.id ? 'Előre felvitt számla' : 'Szétosztott számla előre'}</h1>
  <p class="lead">Ha még nincs bent a kivonat: írd be most, ki mennyivel tartozik. Import után a dátum és az összeg alapján felajánlom a hozzá illő banki tételt, és egy kattintással összekötöd. A visszafizetéseket addig is követheted.</p>
  <div class="card preform">
    <label class="ql">Mi volt?<input type="text" id="peDesc" value="${h(E.desc)}" placeholder="pl. pizza a foci után" autocomplete="off"></label>
    <div class="pegrid"><label class="ql">Összesen<span class="peamt"><input type="text" id="peAmt" inputmode="decimal" value="${h(E.amount)}" placeholder="0" autocomplete="off"><span>Ft</span></span></label>
      <label class="ql">Mikor<input type="date" id="peDate" value="${h(E.date)}"></label>
      <label class="ql">Ki fizette<select id="pePayer">${personOpts(E.payer)}</select></label></div>
  </div>
  <h2 class="secth">Kik tartoznak?</h2>
  <div class="card preform">
    ${fgroups().length ? `<div class="small mute" style="margin-bottom:6px">Csoport betöltése (utána ✕-szel kiveheted, aki most nem volt ott):</div><div class="pills" style="margin-bottom:10px">${fgroups().map(g => `<button type="button" class="chip on" data-act="peGroup" data-id="${h(g.id)}" title="${h(g.members.join(', '))}">👥 ${h(g.name)} (${g.members.length})</button>`).join('')}</div>` : ''}
    ${chips.length ? `<div class="small mute" style="margin-bottom:6px">${fgroups().length ? 'Vagy egyenként:' : 'Gyakori nevek:'}</div><div class="pills" style="margin-bottom:12px">${chips.map(f => `<button type="button" class="chip" data-act="peFriend" data-name="${h(f.name)}">+ ${h(f.name)}</button>`).join('')}</div>` : ''}
    <datalist id="peFriends">${fr.map(f => `<option value="${h(f.name)}">`).join('')}</datalist>
    <div class="perows">${E.items.map((i, k) => `<div class="perow"><input type="text" list="peFriends" data-pe="${h(k)}" data-pef="name" value="${h(i.name)}" placeholder="Név" aria-label="Név"><span class="peamt"><input type="text" inputmode="decimal" data-pe="${h(k)}" data-pef="amount" value="${h(i.amount)}" placeholder="0" aria-label="Összeg"><span>Ft</span></span>${i.paid ? '<span class="pos" title="Már rendezte">✓</span>' : `<button type="button" class="ib del" data-act="peDel" data-k="${h(k)}" title="Sor törlése" aria-label="Sor törlése">${icon('trash')}</button>`}</div>`).join('')}</div>
    <div class="row" style="margin-top:10px"><button type="button" class="b small" data-act="peAdd">+ Még valaki</button><button type="button" class="b small" data-act="peEven">Egyenlő részek</button></div>
    <p class="small" id="peSum" style="margin:10px 0 0">${preSumTxt()}</p>
  </div>
  <div class="row pebar">${E.id ? `<button class="b d" data-act="peRemove">Törlés</button>` : ''}<span class="spacer"></span><button class="b" data-act="preBack">Mégse</button><button class="b p" data-act="peSave">Mentés</button></div>`;
}
async function preSave() {
  const E = ui.preEd, tot = Math.round(preTotal());
  const clean = E.items.map(i => ({ ...i, amount: Math.round(Math.abs(Parse.amount(String(i.amount)) || 0)) })).filter(i => i.name.trim() && i.amount > 0).map(i => ({ id: i.id || uid(), name: i.name.trim(), amount: i.amount, paid: i.paid || null }));
  if (!tot) { toast('Írd be, mennyi volt összesen.', true); document.getElementById('peAmt').focus(); return; }
  if (!clean.length) { toast('Adj meg legalább egy nevet és összeget.', true); return; }
  if (advTotal({ items: clean }) > tot + 1) { toast('A többiek része nem lehet több, mint a teljes összeg.', true); return; }
  const id = E.id || uid(), rec = { id, tx: '', pre: { desc: E.desc.trim(), date: E.date || today(), amount: tot, payer: E.payer }, items: clean };
  const l = S.settings.advances || [];
  S.settings.advances = l.some(a => a.id === id) ? l.map(a => a.id === id ? rec : a) : [...l, rec];
  await call('setSetting', 'advances', S.settings.advances);
  ui.preEd = null; ui.advTab = 'bills'; go('advances');
  toast('Mentve. Import után itt összekötheted a banki tétellel.');
}
async function preRemove(id) {
  const before = S.settings.advances || [], a = before.find(x => x.id === id); if (!a) return;
  S.settings.advances = before.filter(x => x.id !== id); await call('setSetting', 'advances', S.settings.advances);
  toast(`Törölve: ${a.pre && a.pre.desc ? a.pre.desc : 'előre felvitt számla'}.`, { action: { label: 'Visszavonás', fn: async () => { S.settings.advances = before; await call('setSetting', 'advances', before); render(); } } });
}
async function advEdit(t) {
  const pre = t._pre, a = pre ? (pre === true ? null : pre) : advOf(t);
  const pm = !pre && !a ? advPres().find(x => preCands(x).some(c => c.t.id === t.id)) : null;
  const items = a ? a.items.map(i => ({ ...i })) : [{ id: uid(), name: '', amount: '', paid: null }];
  const el = document.getElementById('modal'), fr = friends(), crew0 = lastCrew(t.id);
  const has = n => items.some(i => norm(i.name) === norm(n));
  const chips = () => fr.filter(f => !has(f.name)).slice(0, 12);
  const addName = n => { if (has(n)) return; const e = items.find(i => !i.name.trim()); if (e) e.name = n; else items.push({ id: uid(), name: n, amount: '', paid: null }); };
  let crew;
  const draw = () => {
    const same = (x, y) => x.length === y.length && x.every(n => y.some(m => norm(m) === norm(n)));
    crew = crew0 && crew0.some(n => !has(n)) && !fgroups().some(g => same(g.members, crew0)) ? crew0 : null;
    el.innerHTML = `<div class="mbox" role="dialog" aria-modal="true"><h3>${pre ? 'Szétosztott számla előre' : 'Megelőlegezett költés'}</h3>
      ${pre ? `<p class="small">Ha még nincs bent a kivonat: írd be most, és import után összekötheted a banki tétellel. A visszafizetéseket addig is követheted.</p>
      <label class="ql">Mi volt?<input type="text" id="preDesc" value="${h(t.desc)}" placeholder="pl. pizza a fociról"></label>
      <div class="qrow"><label class="ql">Összesen (Ft)<input type="text" id="preAmt" inputmode="decimal" value="${h(hufOf(t) || '')}" placeholder="0"></label><label class="ql">Mikor<input type="date" id="preDate" value="${h(t.date)}"></label><label class="ql">Ki fizette<select id="prePayer">${personOpts(t.payer)}</select></label></div>`
      : `<p class="small">${h(dsc(t))}, ${fdate(t.date)}: <b>${fmt(hufOf(t))}</b>. Írd be, ki mennyivel tartozik. A kimutatásokban csak a fennmaradó rész számít a ti költésetekként.</p>`}
      ${pm ? `<div class="note sun small" style="margin:8px 0">Ezt előre felvitted? <b>${h(pm.pre.desc || 'Szétosztott számla')}</b>, ${fdate(pm.pre.date)}, ${fmt(pm.pre.amount)} (${h(pm.items.map(i => i.name).join(', '))}) <button class="b small p" id="advLinkPre">Összekötöm vele</button></div>` : ''}
      <datalist id="advFriends">${fr.map(f => `<option value="${h(f.name)}">`).join('')}</datalist>
      ${fgroups().length ? `<div class="small mute" style="margin:6px 0 4px">Csoport betöltése (utána ✕-szel kiveheted, aki most nem volt ott):</div><div>${fgroups().map(g => `<button type="button" class="chip on" data-group="${h(g.id)}" title="${h(g.members.join(', '))}">👥 ${h(g.name)} (${g.members.length})</button>`).join('')}</div>` : ''}
      ${chips().length || crew ? `<div class="small mute" style="margin:6px 0 4px">${fgroups().length ? 'Vagy egyenként:' : 'Gyakori nevek, egy kattintással hozzáadhatod:'}</div><div>${crew ? `<button type="button" class="chip all" id="advCrew" title="${h(crew.join(', '))}">Mint legutóbb (${crew.length} fő)</button>` : ''}${chips().map(f => `<button type="button" class="chip" data-friend="${h(f.name)}">+ ${h(f.name)}</button>`).join('')}</div>` : ''}
      <div style="height:10px"></div>
      <table>${items.map((i, k) => `<tr><td><input type="text" list="advFriends" data-k="${h(k)}" data-f="name" value="${h(i.name)}" placeholder="Név (ahogy az utalásban szerepel)" style="width:100%"></td><td style="width:130px"><input type="number" data-k="${h(k)}" data-f="amount" value="${h(i.amount)}" placeholder="Ft" style="width:120px"></td><td style="width:30px">${i.paid ? '<span class="pos" title="Már rendezte">✓</span>' : `<button class="x" data-del="${h(k)}" aria-label="Törlés">✕</button>`}</td></tr>`).join('')}</table>
      <div class="row" style="margin-top:8px"><button class="b small" id="advAdd">+ Még valaki</button><button class="b small" id="advEven">Egyenlő részek</button><span class="small mute" id="advSum"></span></div>
      <div class="row" style="margin-top:8px"><input type="text" id="fgName" list="fgList" placeholder="Csoport neve, pl. Foci után" style="flex:1;min-width:140px"><datalist id="fgList">${fgroups().map(g => `<option value="${h(g.name)}">`).join('')}</datalist><button class="b small" id="grpSave" title="A fenti nevek elmentése, hogy legközelebb egyben betölthesd">Mentés csoportként</button></div>
      <div class="row end" style="margin-top:16px">${a ? `<button class="b d" id="advDel">${pre ? 'Törlés' : 'Nem megelőlegezett'}</button><span class="spacer"></span>` : ''}<button class="b" id="mNo">Mégse</button><button class="b p" id="mYes">Mentés</button></div></div>`;
    const upd = () => { const tot = items.reduce((x, i) => x + (+i.amount || 0), 0); document.getElementById('advSum').textContent = `Másoké: ${fmt(tot)}, a tiétek: ${fmt(Math.max(0, hufOf(t) - tot))}`; };
    el.querySelectorAll('input[data-k]').forEach(inp => inp.oninput = () => { items[+inp.dataset.k][inp.dataset.f] = inp.value; upd(); });
    if (pre) {
      const pd = document.getElementById('preDesc'), pa = document.getElementById('preAmt'), pt = document.getElementById('preDate'), pp = document.getElementById('prePayer');
      pd.oninput = () => { t.desc = pd.value; }; pt.onchange = () => { t.date = pt.value || today(); }; pp.onchange = () => { t.payer = pp.value; };
      pa.oninput = () => { t.amount = -Math.abs(Parse.amount(pa.value) || 0); upd(); };
    }
    el.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { items.splice(+b.dataset.del, 1); if (!items.length) items.push({ id: uid(), name: '', amount: '', paid: null }); draw(); });
    document.getElementById('advAdd').onclick = () => { items.push({ id: uid(), name: '', amount: '', paid: null }); draw(); el.querySelector(`input[data-k="${h(items.length - 1)}"]`).focus(); };
    el.querySelectorAll('[data-group]').forEach(c => c.onclick = () => { const g = fgroups().find(x => x.id === c.dataset.group); if (g) g.members.forEach(addName); draw(); });
    document.getElementById('grpSave').onclick = async () => {
      const gn = document.getElementById('fgName').value.trim(), mem = [...new Set(items.map(i => i.name.trim()).filter(Boolean))];
      if (!gn) { toast('Adj nevet a csoportnak.', true); document.getElementById('fgName').focus(); return; }
      if (mem.length < 2) { toast('Egy csoportban legalább 2 név legyen.', true); return; }
      const ex = fgroups().find(g => norm(g.name) === norm(gn));
      await saveGroups(ex ? fgroups().map(g => g === ex ? { ...g, name: gn, members: mem } : g) : [...fgroups(), { id: uid(), name: gn, members: mem }]);
      toast(ex ? `${gn}: csoport frissítve (${mem.length} fő).` : `${gn}: csoport elmentve (${mem.length} fő).`); draw();
    };
    el.querySelectorAll('[data-friend]').forEach(c => c.onclick = () => { addName(c.dataset.friend); draw(); });
    const cr = document.getElementById('advCrew'); if (cr) cr.onclick = () => { crew.forEach(addName); draw(); };
    document.getElementById('advEven').onclick = () => { const n = items.length + 1; items.forEach(i => { if (!i.paid) i.amount = Math.round(hufOf(t) / n); }); draw(); };
    upd();
  };
  draw(); el.hidden = false;
  const first = el.querySelector(pre ? '#preDesc' : 'input'); if (first && !first.value) first.focus();
  const res = await new Promise(res => { el.onclick = e => { const id = e.target.id; if (id === 'mNo' || e.target === el) res(null); if (id === 'mYes') res('save'); if (id === 'advDel') res('del'); if (id === 'advLinkPre') res('link'); }; });
  el.hidden = true; el.innerHTML = ''; el.onclick = null;
  if (!res) return;
  if (res === 'link') { await preLink(pm.id, t.id); render(); return; }
  const before = S.settings.advances || [];
  let list = before.filter(x => pre ? !(a && x.id === a.id) : x.tx !== t.id);
  if (res === 'save') {
    const clean = items.filter(i => i.name.trim() && +i.amount > 0).map(i => ({ id: i.id || uid(), name: i.name.trim(), amount: Math.round(+i.amount), paid: i.paid || null }));
    if (pre && !hufOf(t)) { toast('Írd be, mennyi volt összesen.', true); return; }
    if (!clean.length) { toast('Adj meg legalább egy nevet és összeget.', true); return; }
    if (advTotal({ items: clean }) > hufOf(t) + 1) { toast('A többiek része nem lehet több, mint a teljes összeg.', true); return; }
    list = [...list, pre ? { id: a ? a.id : t.id.slice(4), tx: '', pre: { desc: (t.desc || '').trim(), date: t.date, amount: Math.round(hufOf(t)), payer: t.payer }, items: clean } : { id: a ? a.id : uid(), tx: t.id, items: clean }];
  }
  if (pre) {
    S.settings.advances = list; await call('setSetting', 'advances', list);
    toast(res === 'del' ? 'Törölve.' : 'Mentve. Import után a Baráti elszámolások oldalon összekötheted a banki tétellel.', res === 'del' ? { action: { label: 'Visszavonás', fn: async () => { S.settings.advances = before; await call('setSetting', 'advances', before); render(); } } } : undefined);
    render(); return;
  }
  S.settings.advances = list; await call('setSetting', 'advances', list);
  await advNoSet(t.id, res === 'del');
  toast(res === 'del' ? 'Már nem megelőlegezett, a teljes összeg a tiétek.' : 'Mentve. A visszafizetéseket a Baráti elszámolások oldalon követheted.', res === 'del' ? undefined : { action: { label: 'Megnyitás', fn: () => go('advances') } });
  render();
}
async function advSet(advId, itemId, paid) {
  S.settings.advances = (S.settings.advances || []).map(a => a.id !== advId ? a : { ...a, items: a.items.map(i => i.id !== itemId ? i : { ...i, paid }) });
  await call('setSetting', 'advances', S.settings.advances);
}
function vAdvances() {
  const all0 = (S.settings.advances || []).map(a => ({ a, t: S.tx.find(x => x.id === a.tx) })).filter(x => x.t).sort((x, y) => y.t.date.localeCompare(x.t.date));
  const pres = advPres().sort((x, y) => y.pre.date.localeCompare(x.pre.date));
  const pend = all0.filter(x => x.a.auto), allP = all0.filter(x => !x.a.auto), all = allP.filter(x => inRange(x.t.date, ui.from, ui.to));
  const outside = allP.filter(x => !inRange(x.t.date, ui.from, ui.to) && advOpen(x.a).length).length;
  const open = all.filter(x => advOpen(x.a).length), done = all.filter(x => !advOpen(x.a).length);
  const owed = sum(open, x => advOpen(x.a).reduce((s, i) => s + i.amount, 0));
  const person = (a, i) => {
    if (i.paid) { const u = i.paid.tx && S.tx.find(x => x.id === i.paid.tx); return `<tr><td>${h(i.name)}</td><td class="n">${fmt(i.amount)}</td><td><span class="pos">✓ ${u ? `megjött ${fdate(u.date)}` : `készpénzben, ${fdate(i.paid.cash)}`}</span></td><td class="n"><button class="x" data-act="advUnpay" data-a="${h(a.id)}" data-i="${h(i.id)}" title="Mégsem rendezte" aria-label="Visszavonás">↺</button></td></tr>`; }
    const c = repayCands(a, i), best = c[0];
    return `<tr><td>${h(i.name)}</td><td class="n">${fmt(i.amount)}</td><td>${best ? `<span class="small">Ez lehet az: <b>${fdate(best.u.date)}</b> ${h(dsc(best.u))}, +${fmt(hufOf(best.u))}${best.name && best.amt ? '' : best.name ? ' <span class="mute">(név egyezik)</span>' : ' <span class="mute">(összeg egyezik)</span>'}</span>` : '<span class="small mute">még nem jött meg</span>'}</td>
      <td class="n" style="white-space:nowrap">${best ? `<button class="b small p" data-act="advMatch" data-a="${h(a.id)}" data-i="${h(i.id)}" data-u="${h(best.u.id)}">Ez az</button> ` : ''}${c.length > 1 ? `<select data-act="advPick" data-a="${h(a.id)}" data-i="${h(i.id)}" aria-label="Másik bejövő tétel" style="max-width:150px"><option value="">Másik…</option>${c.slice(1, 12).map(x => `<option value="${h(x.u.id)}">${fdate(x.u.date)} +${fmt(hufOf(x.u))} ${h(dsc(x.u).slice(0, 30))}</option>`).join('')}</select> ` : ''}<button class="b small" data-act="advCash" data-a="${h(a.id)}" data-i="${h(i.id)}">Készpénzben megkaptam</button></td></tr>`;
  };
  const event = x => `<div class="card"><div class="row"><h2 style="margin:0">${h(dsc(x.t))}</h2><span class="spacer"></span>${advOpen(x.a).length ? `<span class="warn small"><b>még ${advOpen(x.a).length} tartozik</b></span>` : '<span class="pos"><b>Rendezve ✓</b></span>'}</div>
    <p class="small mute">${fdate(x.t.date)}, ${pdot(x.t.payer)}${h(pname(x.t.payer))} fizette: ${fmt(hufOf(x.t))}. A tiétek ebből ${fmt(val(x.t))}. <a class="lnk" data-act="advEdit" data-id="${h(x.t.id)}">Szerkesztés</a></p>
    <table>${x.a.items.map(i => person(x.a, i)).join('')}</table></div>`;
  const tab = advTab(), nBills = (S.settings.advances || []).filter(a => a.auto || advOpen(a).length || (a.pre && !a.tx && preCands(a).length)).length, nTrips = trips().filter(tr => tripStatus(tr).open.length).length;
  const tabs = `<div class="segs" role="tablist" style="margin-bottom:16px">${[['sum', 'Összesítés', 0], ['bills', 'Szétosztott számlák', nBills], ['trips', 'Közös programok', nTrips]].map(([k, l, n]) => `<button class="seg ${tab === k ? 'on' : ''}" role="tab" aria-selected="${h(tab === k)}" data-act="advTab" data-v="${h(k)}">${l}${n ? ` <span class="segn">${n}</span>` : ''}</button>`).join('')}</div>`;
  const head = `<h1>Baráti elszámolások ${helpQ('advances')}</h1><p class="lead">Amikor barátokkal együtt költötök. A kimutatásokban mindig csak a ti részetek számít.</p>${tabs}`;
  if (tab === 'sum') return head + advSummary(pend.length, pres.filter(a => preCands(a).length).length);
  if (tab === 'trips') return head + tripsCard();
  return head + `<p class="small mute" style="margin-top:0"><b>Szétosztott számla</b>: egyedül fizettetek ki valamit másoknak is (például egy közös ebédet), és visszaadják. A Tranzakciók oldalon a 👥 gombbal jelölheted, vagy előre is felviheted.</p>
  ${all.length ? `<div class="stats"><div class="stat ${open.length ? 'attn' : ''}"><div class="l">Még tartoznak nektek</div><div class="v">${fmt(owed)}</div></div><div class="stat"><div class="l">Nyitott</div><div class="v">${open.length}</div></div><div class="stat"><div class="l">Rendezve</div><div class="v">${done.length}</div></div></div>` : ''}
  <div class="row" style="margin:-4px 0 12px"><button class="b small" data-act="advPreNew" title="Ha még nincs bent a kivonat: most felviszed, import után összekötöd a banki tétellel">+ Előre felviszem</button><span class="small mute">ha még nincs bent a kivonat</span></div>
  ${pres.length ? `<div class="card"><h2>Banki tételre vár (${pres.length})</h2><p class="small mute" style="margin-top:0">Ezeket előre vitted fel. Import után a dátum és az összeg alapján felajánlom a hozzá illő saját kiadást. Amíg nincs összekötve, a kimutatásokban nem szerepel.</p>
    ${pres.map(a => { const c = preCands(a), best = c[0]; return `<div class="prerow"><div class="row"><b>${h(a.pre.desc || 'Szétosztott számla')}</b><span class="small mute">${fdate(a.pre.date)}, ${pdot(a.pre.payer)}${h(pname(a.pre.payer))}: ${fmt(a.pre.amount)}</span><span class="spacer"></span><span class="chip ro waitchip">Banki tételre vár</span></div>
      <div class="small" style="margin:6px 0">${best ? `Ez lehet az: <b>${fdate(best.t.date)}</b> ${h(dsc(best.t))}, ${fmt(hufOf(best.t))} <span class="mute">(${h(pname(best.t.payer))})</span> <button class="b small p" data-act="preLink" data-a="${h(a.id)}" data-u="${h(best.t.id)}">Ez az</button>${c.length > 1 ? ` <select data-act="prePick" data-a="${h(a.id)}" aria-label="Másik banki tétel" style="max-width:180px"><option value="">Másik…</option>${c.slice(1, 10).map(x => `<option value="${h(x.t.id)}">${fdate(x.t.date)} ${fmt(hufOf(x.t))} ${h(dsc(x.t).slice(0, 30))}</option>`).join('')}</select>` : ''}` : '<span class="mute">Még nincs hozzá illő banki tétel. Importáld a kivonatot, vagy a Tranzakciók oldalon a 👥 gombbal is megadhatod.</span>'}
        <a class="lnk" data-act="advPreEdit" data-a="${h(a.id)}" style="margin-left:8px">Szerkesztés</a> <button type="button" class="ib del" data-act="preDel" data-a="${h(a.id)}" title="Előre felvitt számla törlése" aria-label="Törlés" style="vertical-align:middle">${icon('trash')}</button></div>
      <table>${a.items.map(i => person(a, i)).join('')}</table></div>`; }).join('')}</div>` : ''}
  ${pend.length ? `<div class="card attn-card"><h2>Ellenőrizd: szabály szerint megelőlegezés (${pend.length})</h2><p class="small mute" style="margin-top:0">Ezeket egy szabály jelölte meg. Ha rendben van, hagyd jóvá, ha kell, írd át a neveket és összegeket, vagy jelöld, hogy nem az. Amit itt elutasítasz, azt a szabály nem jelöli meg újra.</p>
    <table>${pend.map(x => `<tr><td style="white-space:nowrap">${fdate(x.t.date)}</td><td>${h(dsc(x.t))}<div class="sub">${x.a.items.length ? x.a.items.map(i => `${h(i.name)} ${fmt(i.amount)}`).join(', ') : 'még nincs megadva, kinek'}</div></td><td class="n">${fmt(hufOf(x.t))}</td>
      <td class="n" style="white-space:nowrap">${x.a.items.length ? `<button class="b small p" data-act="advOk" data-id="${h(x.t.id)}">Rendben</button> ` : ''}<button class="b small ${x.a.items.length ? '' : 'p'}" data-act="advEdit" data-id="${h(x.t.id)}">${x.a.items.length ? 'Módosítás' : 'Megadom'}</button> <button class="b small" data-act="advNotOne" data-id="${h(x.t.id)}">Nem az</button></td></tr>`).join('')}</table></div>` : ''}
  ${outside ? `<p class="note sun small">${outside} nyitott számla a választott időszakon kívül esik. <button class="b small" data-act="preset" data-p="all">Teljes időszak</button></p>` : ''}
  ${open.map(event).join('') || (all.length ? `<div class="card">${empty('Minden rendezve ✓', '<div class="small">Senki nem tartozik.</div>')}</div>` : `<div class="card">${empty(allP.length ? 'Ebben az időszakban nincs szétosztott számla.' : 'Még nincs szétosztott számla.', '<div class="small">A Tranzakciók oldalon egy kiadás sorában a 👥 gombbal adhatod meg, ki mennyivel tartozik.</div>', '<button class="b" data-go="tx">Tranzakciók</button>')}</div>`)}
  ${done.length ? `<details><summary class="lnk" style="cursor:pointer;margin:6px 0 12px">Rendezett számlák (${done.length})</summary>${done.map(event).join('')}</details>` : ''}
  <p class="small mute">Az összeg vagy a név alapján ajánlom fel a bejövő utalásokat, a költés utáni ${ADV_DAYS} napból. Csak azoknál a számláknál keresek, ahol a bejövő pénz használata be van kapcsolva (Számlák oldal).</p>`;
}

const advTab = () => ['sum', 'bills', 'trips'].includes(ui.advTab) ? ui.advTab : 'sum';
// Who owes how much, per friend, from every open split bill and programme (all time, not just the chosen period).
function owedByFriend() {
  const m = new Map(), get = n => { const k = norm(n); if (!m.has(k)) m.set(k, { name: n, bills: 0, billL: [], trip: 0, tripL: [] }); return m.get(k); };
  for (const a of S.settings.advances || []) {
    if (a.auto) continue;
    const t = a.tx && S.tx.find(x => x.id === a.tx); if (!t && !a.pre) continue;
    const d = t ? dsc(t) : (a.pre.desc || 'Szétosztott számla');
    for (const i of advOpen(a)) { const f = get(i.name); f.bills += i.amount; f.billL.push(d); }
  }
  for (const tr of trips()) for (const x of tripStatus(tr).open) {
    const f = get(tripPName(x.from === 'hh' ? x.to : x.from)), v = x.to === 'hh' ? x.v : -x.v;
    f.trip += v; f.tripL.push({ tr, v });
  }
  return [...m.values()].map(f => ({ ...f, tot: f.bills + f.trip })).filter(f => Math.round(f.tot) || f.billL.length || f.tripL.length).sort((a, b) => b.tot - a.tot || a.name.localeCompare(b.name, 'hu'));
}
function advSummary(nPend, nPre) {
  const l = owedByFriend(), them = sum(l.filter(f => f.tot > 0), f => f.tot), us = -sum(l.filter(f => f.tot < 0), f => f.tot);
  const sub = f => [f.billL.length ? `${f.billL.length} számla${f.billL.length <= 3 ? ': ' + f.billL.map(h).join(', ') : ''}` : '', ...f.tripL.map(x => `<a class="lnk" data-act="tripOpen" data-id="${h(x.tr.id)}">${h(x.tr.name)}</a>`)].filter(Boolean).join(' · ');
  const cell = v => !v ? '<span class="mute">–</span>' : v > 0 ? fmt(v) : `<span class="neg">−${fmt(-v)}</span>`;
  return `${nPend || nPre ? `<p class="note sun small">${nPre ? `${nPre} előre felvitt számlához van illő banki tétel. ` : ''}${nPend ? `${nPend} tételt egy szabály jelölt meg, ellenőrizd. ` : ''}<button class="b small" data-act="advTab" data-v="bills">Szétosztott számlák</button></p>` : ''}
  <div class="stats"><div class="stat ${them ? 'attn' : ''}"><div class="l">Tartoznak nektek</div><div class="v">${fmt(them)}</div></div>${us ? `<div class="stat"><div class="l">Ti tartoztok</div><div class="v neg">${fmt(us)}</div></div>` : ''}<div class="stat"><div class="l">Barátok nyitott tétellel</div><div class="v">${l.filter(f => Math.round(f.tot)).length}</div></div></div>
  <div class="card">${l.length ? `<table class="owe"><thead><tr><th>Név</th><th class="n">Szétosztott számlák</th><th class="n">Közös programok</th><th class="n">Összesen</th></tr></thead><tbody>${l.map(f => `<tr><td><b>${h(f.name)}</b><div class="sub">${sub(f)}</div></td><td class="n">${cell(f.bills)}</td><td class="n">${cell(f.trip)}</td><td class="n"><b>${f.tot > 0 ? `<span class="warn">${fmt(f.tot)} tartozik</span>` : f.tot < 0 ? `<span class="neg">${fmt(-f.tot)} jár neki</span>` : '<span class="pos">rendben ✓</span>'}</b></td></tr>`).join('')}</tbody></table>
    <p class="small mute" style="margin-bottom:0">Minden nyitott tétel, a választott időszaktól függetlenül. A pozitív összeg nektek jár, a negatívat ti utaljátok.</p>`
    : empty('Senki nem tartozik ✓', '<div class="small">Itt látod majd, ki mennyivel tartozik a szétosztott számlákból és a közös programokból.</div>')}</div>
  ${friendsCard()}`;
}
function friendsCard() {
  const fr = friends(), hid = S.settings.friendsHidden || [], gs = fgroups();
  if (!fr.length && !hid.length && !gs.length) return '';
  return `<details class="card"><summary style="cursor:pointer"><b>Ismerősök és csoportok</b> <span class="small mute">${gs.length} csoport, ${fr.length} név</span></summary>
    ${gs.length ? `<h3 style="margin:12px 0 4px">Csoportok</h3><table>${gs.map(g => `<tr><td><b>${h(g.name)}</b><div class="sub">${h(g.members.join(', '))}</div></td><td class="n" style="white-space:nowrap"><button class="b small" data-act="groupRename" data-id="${h(g.id)}">Átnevezés</button> <button class="x" data-act="groupDel" data-id="${h(g.id)}" title="Csoport törlése" aria-label="Törlés">✕</button></td></tr>`).join('')}</table>
    <p class="small mute">A tagokat a 👥 ablakban módosíthatod: töltsd be a csoportot, javítsd a neveket, majd mentsd el ugyanazzal a csoportnévvel.</p>` : `<p class="small mute">Csoportot a 👥 ablakban menthetsz: írd be a neveket, adj nevet a csoportnak, és nyomd meg a „Mentés csoportként” gombot.</p>`}
    <h3 style="margin:12px 0 4px">Nevek</h3>
    <table style="margin-top:10px">${fr.map(f => `<tr><td>${h(f.name)}<div class="pills" style="margin-top:4px">${aliasesOf(f.name).map(a => `<span class="chip ro alias" title="Más néven">${h(a)}<button type="button" class="aliasx" data-act="aliasDel" data-name="${h(f.name)}" data-a="${h(a)}" aria-label="Más név törlése">✕</button></span>`).join('')}<button type="button" class="lnk small" data-act="aliasAdd" data-name="${h(f.name)}" style="background:none;border:0;cursor:pointer">+ más név</button></div></td><td class="small mute">${f.n} alkalom</td><td class="n" style="white-space:nowrap"><button class="b small" data-act="friendRename" data-name="${h(f.name)}">Átnevezés</button> <button class="x" data-act="friendHide" data-name="${h(f.name)}" title="Ne ajánlja fel többé" aria-label="Eltávolítás">✕</button></td></tr>`).join('')}</table>
    ${hid.length ? `<p class="small mute">Nem ajánlom fel: ${hid.map(n => `${h(n)} <a class="lnk" data-act="friendShow" data-name="${h(n)}">visszaállítás</a>`).join(', ')}</p>` : ''}
    <p class="small mute" style="margin-bottom:0">Az átnevezés minden korábbi megelőlegezésben is javítja a nevet. Ha valakit kétféleképp írtál be, nevezd át az egyiket a másikra, és összevonom őket. Ha a bank máshogy írja ki valakinek a nevét, adj hozzá <b>más nevet</b>: a visszafizetések keresésénél azt is figyelem.</p></details>`;
}
async function groupRename(id) {
  const g = fgroups().find(x => x.id === id); if (!g) return;
  const v = await modal('Csoport átnevezése', `<input type="text" value="${h(g.name)}" style="width:100%">`, 'Átnevezés');
  const nn = (v || '').trim(); if (!nn || nn === g.name) return;
  await saveGroups(fgroups().map(x => x.id === id ? { ...x, name: nn } : x)); toast(`Átnevezve: ${nn}`); render();
}
async function groupDel(id) {
  const before = fgroups(), g = before.find(x => x.id === id); if (!g) return;
  await saveGroups(before.filter(x => x.id !== id));
  toast(`${g.name}: csoport törölve.`, { action: { label: 'Visszavonás', fn: () => saveGroups(before).then(render) } }); render();
}
// Aliases: other spellings of a friend's name as different banks show it (settings.friendAliases, keyed by the normalised name).
const aliasesOf = name => (S.settings.friendAliases || {})[norm(name)] || [];
const friendHit = (desc, name) => nameHit(desc, name) || aliasesOf(name).some(a => nameHit(desc, a));
async function saveAliases(name, list) {
  const m = { ...(S.settings.friendAliases || {}) }, k = norm(name);
  const clean = [...new Map(list.map(x => x.trim()).filter(x => x && norm(x) !== k).map(x => [norm(x), x])).values()];
  if (clean.length) m[k] = clean; else delete m[k];
  S.settings.friendAliases = m; await call('setSetting', 'friendAliases', m);
}
// The name part of a bank line: the text before the first " · ", without "Transfer from" style prefixes.
const bankName = desc => String(desc || '').split(' · ')[0].replace(/^(transfer (from|to)|payment from|from|átutalás|utalás|jóváírás)\s*:?\s*/i, '').trim().slice(0, 60);
async function aliasAdd(name, suggest) {
  const v = await modal(`Más név: ${h(name)}`, `<p class="small">Ha a bank máshogy írja ki a nevét (például „KOLLÁTH MÁTÉ” vagy „Máté K”), add meg itt. A visszafizetések keresésénél ezt is figyelem, a kis- és nagybetű, illetve az ékezet nem számít.</p><input type="text" value="${h(suggest || '')}" placeholder="ahogy a kivonatban szerepel" style="width:100%">`, 'Mentés');
  const a = (v || '').trim(); if (!a) return;
  if (nameHit(a, name) && nameHit(name, a)) { toast('Ezt a nevet már így is felismerem.'); return; }
  await saveAliases(name, [...aliasesOf(name), a]); toast(`${name}: „${a}” is felismerem mostantól.`); render();
}
// After a match is confirmed: if the bank line did not contain the friend's name, offer to remember it.
function offerAlias(advId, itemId, txId) {
  const a = (S.settings.advances || []).find(x => x.id === advId), i = a && a.items.find(x => x.id === itemId);
  offerAliasName(i && i.name, S.tx.find(x => x.id === txId));
}
function offerAliasName(name, u) {
  if (!name || !u || friendHit(u.desc, name)) { toast('Párosítva.'); return; }
  const sug = bankName(u.desc);
  toast(`Párosítva. A banki tételben nem „${name}” szerepel.`, { action: { label: `Megjegyzem: ${sug.slice(0, 24)}`, fn: () => aliasAdd(name, sug) } });
}
// ---------- TRIPS (Közös utazások): several expenses with friends, paid by you or by them, settled at the end ----------
// S.settings.trips = [{ id, name, from, to, hh: [person ids], friends: [names],
//   items: [{ id, tx } | { id, by: friend name, desc, amount, date }, each with split: null (equal among everyone) | { who: [keys] } | { amt: { key: Ft } }],
//   paid: { normName: { tx } | { cash: date }, with amount } }]
// Participant keys: 'p:<person id>' for the household, 'f:<name>' for friends. The household settles as one party ('hh').
const trips = () => S.settings.trips || [];
const tripById = id => trips().find(x => x.id === id);
async function saveTrips(l) { S.settings.trips = l; await call('setSetting', 'trips', l); }
async function tripUpd(id, fn) { await saveTrips(trips().map(x => x.id === id ? fn(JSON.parse(JSON.stringify(x))) : x)); }
let tripCache = null, tripSrc = null, tripLen = -1;
function tripMap() {
  const l = trips();
  if (tripSrc !== l || tripLen !== S.tx.length) {
    tripSrc = l; tripLen = S.tx.length; tripCache = { byTx: new Map(), used: new Map(), calc: new Map() };
    l.forEach(tr => { tr.items.forEach(it => { if (it.tx) tripCache.byTx.set(it.tx, tr); }); Object.entries(tr.paid || {}).forEach(([k, p]) => { if (p.tx) tripCache.used.set(p.tx, { tr, k }); }); });
  }
  return tripCache;
}
const tripOf = t => tripMap().byTx.get(t.id);
const usedRepay = id => advMap().repaid.has(id) || tripMap().used.has(id);
const tripParts = tr => [...tr.hh.map(id => ({ key: 'p:' + id, name: pname(id), hh: true })), ...tr.friends.map(n => ({ key: 'f:' + n, name: n }))];
const tripItemAmt = it => it.tx ? (S.tx.find(x => x.id === it.tx) ? hufOf(S.tx.find(x => x.id === it.tx)) : 0) : (+it.amount || 0);
function tripShares(tr, it) {
  const amt = tripItemAmt(it), keys = tripParts(tr).map(p => p.key), out = {};
  if (it.split && it.split.amt) { for (const [k, v] of Object.entries(it.split.amt)) if (keys.includes(k)) out[k] = +v || 0; return out; }
  const who = (it.split && it.split.who || keys).filter(k => keys.includes(k));
  who.forEach(k => { out[k] = amt / (who.length || 1); });
  return out;
}
const partyKey = k => k.startsWith('p:') ? 'hh' : k;
function tripCalc(tr) {
  const C = tripMap().calc; if (C.has(tr.id)) return C.get(tr.id);
  const paid = { hh: 0 }, share = { hh: 0 }; tr.friends.forEach(n => { paid['f:' + n] = 0; share['f:' + n] = 0; });
  let total = 0, unsplit = 0;
  for (const it of tr.items) {
    const a = tripItemAmt(it); total += a;
    const pk = it.tx ? 'hh' : 'f:' + it.by; if (paid[pk] != null) paid[pk] += a;
    const sh = tripShares(tr, it); let s = 0;
    for (const [k, v] of Object.entries(sh)) { const q = partyKey(k); if (share[q] != null) share[q] += v; s += v; }
    unsplit += Math.max(0, a - s);
  }
  const net = {}; Object.keys(paid).forEach(k => { net[k] = paid[k] - share[k]; });
  const deb = Object.keys(net).filter(k => net[k] < -0.5).map(k => ({ k, v: -net[k] })).sort((a, b) => b.v - a.v);
  const cre = Object.keys(net).filter(k => net[k] > 0.5).map(k => ({ k, v: net[k] })).sort((a, b) => b.v - a.v);
  const tr2 = []; let i = 0, j = 0;
  while (i < deb.length && j < cre.length) { const x = Math.min(deb[i].v, cre[j].v); tr2.push({ from: deb[i].k, to: cre[j].k, v: Math.round(x) }); deb[i].v -= x; cre[j].v -= x; if (deb[i].v < 0.5) i++; if (cre[j].v < 0.5) j++; }
  const r = { paid, share, net, total, unsplit, transfers: tr2.filter(x => x.v > 0) };
  C.set(tr.id, r); return r;
}
// In the reports a trip costs the household exactly its own share, item by item:
// - an item you paid counts as your part of it (the rest is the friends' part; an unsplit rest stays yours),
// - an item a friend paid shows up as a separate report item with your part of it (tripVirtual), in its own category,
// - a transfer to friends linked on the trip page counts 0, and money they send you is not spending, so nothing counts twice.
const hhPart = sh => Object.entries(sh).reduce((a, [k, v]) => a + (k.startsWith('p:') ? v : 0), 0);
function tripVal(t) {
  const tr = tripOf(t), it = tr.items.find(i => i.tx === t.id), sh = tripShares(tr, it), all = Object.values(sh).reduce((a, b) => a + b, 0);
  return Math.max(0, hufOf(t) - (all - hhPart(sh)));
}
const tripCat = it => it.cat && cat(it.cat) ? it.cat : cat('travel') ? 'travel' : null;
function tripVirtual() {
  const M = tripMap(); if (M.virt) return M.virt;
  M.virt = [];
  for (const tr of trips()) for (const it of tr.items) {
    if (it.tx) continue;
    const sh = tripShares(tr, it), v = hhPart(sh); if (v < 0.5) continue;
    const who = Object.entries(sh).filter(([k, x]) => k.startsWith('p:') && x > 0).map(([k]) => k.slice(2)).filter(person);
    if (!who.length) continue;
    M.virt.push({ id: 'trip:' + tr.id + ':' + it.id, date: it.date || tripStart(tr), payer: who[0], virtBy: it.by, accountId: 'trip', desc: it.desc || 'Kiadás', amount: -v, currency: 'HUF',
      category: tripCat(it), sharedBy: who, trip: tr, full: +it.amount || 0 });
  }
  return M.virt;
}
// Items the reports count: the bank items plus your part of what friends paid on trips.
const rtx = () => tripVirtual().length ? S.tx.concat(tripVirtual()) : S.tx;
const tripEnd = tr => tr.to || tr.from || tr.items.map(it => it.tx ? (S.tx.find(x => x.id === it.tx) || {}).date : it.date).filter(Boolean).sort().pop() || today();
const tripStart = tr => tr.from || tr.items.map(it => it.tx ? (S.tx.find(x => x.id === it.tx) || {}).date : it.date).filter(Boolean).sort()[0] || today();
// Bank items that might settle a transfer with a friend: incoming when they owe you, outgoing when you owe them.
function tripCands(tr, name, amount, incoming) {
  const from = tripStart(tr), until = Parse.ymd(new Date(new Date(tripEnd(tr)).getTime() + ADV_DAYS * 864e5));
  return S.tx.filter(u => (incoming ? u.amount > 0 && !incOff(u) : u.amount < 0 && !tripOf(u) && !advOf(u)) && !u.pair && !isSummary(u) && !usedRepay(u.id) && u.date >= from && u.date <= until)
    .map(u => ({ u, name: friendHit(u.desc, name), amt: Math.abs(hufOf(u) - amount) <= 1 }))
    .filter(c => c.name || c.amt).sort((x, y) => (y.name + y.amt) - (x.name + x.amt) || x.u.date.localeCompare(y.u.date));
}
const tripPName = k => k === 'hh' ? 'Ti' : k.slice(2);
function tripStatus(tr) {
  const c = tripCalc(tr), mine = c.transfers.filter(x => x.from === 'hh' || x.to === 'hh');
  const open = mine.filter(x => { const p = (tr.paid || {})[norm(tripPName(x.from === 'hh' ? x.to : x.from))]; return !p || Math.abs((p.amount || 0) - x.v) > 1; });
  return { c, mine, open };
}
function tripCandidates(tr) {
  const f = tr.from ? Parse.ymd(new Date(new Date(tr.from).getTime() - 3 * 864e5)) : Parse.ymd(new Date(Date.now() - 60 * 864e5));
  const to = tr.to || tr.from ? Parse.ymd(new Date(new Date(tr.to || tr.from).getTime() + 3 * 864e5)) : today();
  return S.tx.filter(t => counted(t) && !isSummary(t) && !tripOf(t) && !advOf(t) && t.date >= f && t.date <= to).sort((a, b) => a.date.localeCompare(b.date));
}
function tripsCard() {
  const inP = tr => (!ui.to || tripStart(tr) <= ui.to) && (!ui.from || tripEnd(tr) >= ui.from);
  const l = [...trips()].filter(inP).sort((a, b) => tripStart(b).localeCompare(tripStart(a))), hid = trips().filter(tr => !inP(tr)), hidOpen = hid.filter(tr => tripStatus(tr).open.length).length;
  return `<div class="row" style="margin:0 0 12px"><span class="spacer"></span><button class="b small p" data-act="tripNew">+ Új program</button></div><div class="card">
    <p class="small mute" style="margin-top:0">Utazás, szilveszter, hétvégi kirándulás: ha ti is és a barátok is fizettek (szállás, éttermek, benzin, belépők), és a végén számoltok el. A ti kiadásaitokat a kivonatból rendeled hozzá, a barátokét kézzel írod be, a végén pedig megmutatom, ki kinek mennyit utaljon.</p>
    ${l.length ? `<table>${l.map(tr => { const s = tripStatus(tr), n = s.c.net.hh; return `<tr class="click" data-act="tripOpen" data-id="${h(tr.id)}"><td><b>${h(tr.name)}</b><div class="sub">${tr.from ? (!tr.to || tr.to === tr.from ? fdate(tr.from) : `${fdate(tr.from)} – ${fdate(tr.to)}`) + ', ' : ''}${tr.friends.length + tr.hh.length} fő, ${tr.items.length} tétel</div></td><td class="n">${fmt(s.c.total)}</td><td class="n">${!s.mine.length ? '<span class="small mute">nincs teendő</span>' : !s.open.length ? '<span class="pos"><b>Elszámolva ✓</b></span>' : n > 0 ? `<span class="warn small"><b>${fmt(n)} jár nektek</b></span>` : `<span class="neg small"><b>${fmt(-n)}-tal tartoztok</b></span>`}</td></tr>`; }).join('')}</table>` : ''}
    ${hid.length ? `<p class="small mute" style="margin-bottom:0">${hid.length} program a választott időszakon kívül${hidOpen ? `, ebből <b class="warn">${hidOpen} még nincs elszámolva</b>` : ''}. <a class="lnk" data-act="preset" data-p="all">Mind mutatása</a></p>` : ''}</div>`;
}
function vTrip() {
  const tr = tripById(ui.trip); if (!tr) { ui.page = 'advances'; return vAdvances(); }
  const parts = tripParts(tr), c = tripCalc(tr), fr = friends().filter(f => !tr.friends.some(n => norm(n) === norm(f.name)));
  const keyName = k => k.startsWith('p:') ? pname(k.slice(2)) : k.slice(2);
  const splitTxt = it => { if (it.split && it.split.amt) return 'tételesen'; const who = it.split && it.split.who; return !who || who.length === parts.length ? `egyenlően, ${parts.length} fő` : `egyenlően: ${who.map(keyName).join(', ')}`; };
  const rows = tr.items.map(it => { const t = it.tx && S.tx.find(x => x.id === it.tx); const date = t ? t.date : it.date, desc = t ? dsc(t) : it.desc;
    return { it, date: date || '', html: `<tr><td style="white-space:nowrap">${fdate(date)}</td><td>${h(desc || '')}<div class="sub">${t ? `${pdot(t.payer)}${h(pname(t.payer))} fizette (kivonatból)` : `<b>${h(it.by)}</b> fizette <select class="small edit-only" data-act="tripItemCat" data-t="${h(tr.id)}" data-i="${h(it.id)}" aria-label="Kategória a kimutatásban">${catOpts(tripCat(it) || '')}</select>`}</div></td><td class="n">${fmt(tripItemAmt(it))}</td>
      <td><button class="b small" data-act="tripSplit" data-t="${h(tr.id)}" data-i="${h(it.id)}" title="Kik között oszlik meg">${h(splitTxt(it))}</button></td><td class="n" style="width:30px"><button class="x" data-act="tripItemDel" data-t="${h(tr.id)}" data-i="${h(it.id)}" title="Kivétel az utazásból" aria-label="Kivétel">✕</button></td></tr>` }; }).sort((a, b) => a.date.localeCompare(b.date));
  const cand = ui.tripAdd ? tripCandidates(tr) : [];
  const n = c.net.hh;
  const xfer = x => {
    const mine = x.from === 'hh' || x.to === 'hh', other = tripPName(x.from === 'hh' ? x.to : x.from), inc = x.to === 'hh';
    if (!mine) return `<tr class="mute"><td>${h(tripPName(x.from))} → ${h(tripPName(x.to))}</td><td class="n">${fmt(x.v)}</td><td colspan="2" class="small">egymás között rendezik</td></tr>`;
    const p = (tr.paid || {})[norm(other)], lbl = inc ? `<b>${h(other)}</b> utal nektek` : `<b>Ti</b> utaltok <b>${h(other)}</b> részére`;
    if (p) { const u = p.tx && S.tx.find(y => y.id === p.tx), diff = Math.round(x.v - (p.amount || 0));
      return `<tr><td>${lbl}</td><td class="n">${fmt(x.v)}</td><td><span class="pos">✓ ${u ? `${inc ? 'megjött' : 'elküldve'} ${fdate(u.date)}` : `készpénzben, ${fdate(p.cash)}`}</span>${Math.abs(diff) > 1 ? `<div class="sub warn">azóta változott: még ${fmt(Math.abs(diff))} ${diff > 0 ? (inc ? 'jár nektek' : 'kell utalni') : 'túlfizetés'}</div>` : ''}</td><td class="n"><button class="x" data-act="tripUnpay" data-t="${h(tr.id)}" data-n="${h(other)}" title="Mégsem rendezett" aria-label="Visszavonás">↺</button></td></tr>`; }
    const cs = tripCands(tr, other, x.v, inc), best = cs[0];
    return `<tr><td>${lbl}</td><td class="n">${fmt(x.v)}</td><td>${best ? `<span class="small">Ez lehet az: <b>${fdate(best.u.date)}</b> ${h(dsc(best.u))}, ${inc ? '+' : '−'}${fmt(hufOf(best.u))}${best.name && best.amt ? '' : best.name ? ' <span class="mute">(név egyezik)</span>' : ' <span class="mute">(összeg egyezik)</span>'}</span>` : `<span class="small mute">${inc ? 'még nem jött meg' : 'még nem utaltátok el'}</span>`}</td>
      <td class="n" style="white-space:nowrap">${best ? `<button class="b small p" data-act="tripMatch" data-t="${h(tr.id)}" data-n="${h(other)}" data-v="${h(x.v)}" data-u="${h(best.u.id)}">Ez az</button> ` : ''}${cs.length > 1 ? `<select data-act="tripPick" data-t="${h(tr.id)}" data-n="${h(other)}" data-v="${h(x.v)}" aria-label="Másik tétel" style="max-width:150px"><option value="">Másik…</option>${cs.slice(1, 12).map(y => `<option value="${h(y.u.id)}">${fdate(y.u.date)} ${fmt(hufOf(y.u))} ${h(dsc(y.u).slice(0, 30))}</option>`).join('')}</select> ` : ''}<button class="b small" data-act="tripCash" data-t="${h(tr.id)}" data-n="${h(other)}" data-v="${h(x.v)}">Készpénzben</button></td></tr>`;
  };
  return `<a class="back" data-go="advances">Baráti elszámolások</a>
  <h1>${h(tr.name)} <button class="b small" data-act="tripRename" data-t="${h(tr.id)}">Átnevezés</button> ${helpQ('trips')}</h1>
  <div class="row" style="margin-bottom:14px"><label class="small">Kezdete <input type="date" data-trip="${h(tr.id)}" data-w="from" value="${h(tr.from || '')}"></label><label class="small">Vége <input type="date" data-trip="${h(tr.id)}" data-w="to" value="${h(tr.to || '')}"></label><span class="small mute">Egynapos programnál elég a kezdete.</span></div>
  <div class="stats"><div class="stat"><div class="l">Összes költés</div><div class="v">${fmt(c.total)}</div></div><div class="stat"><div class="l">Ti fizettetek</div><div class="v">${fmt(c.paid.hh)}</div></div><div class="stat"><div class="l">A ti részetek</div><div class="v">${fmt(c.share.hh)}</div></div>
    <div class="stat ${Math.abs(n) > 0.5 ? 'attn' : ''}"><div class="l">${n > 0.5 ? 'Jár nektek' : n < -0.5 ? 'Tartoztok' : 'Egyenleg'}</div><div class="v">${fmt(Math.abs(n))}</div></div></div>
  <div class="card"><h2>Résztvevők</h2>
    <div class="small mute" style="margin-bottom:4px">A háztartásból (a ti részeteket egy összegként számolom el a barátokkal):</div>
    <div>${S.people.map(p => `<button type="button" class="chip ${tr.hh.includes(p.id) ? 'on' : ''}" style="--pc:${pcolor(p.id)}" data-act="tripHh" data-t="${h(tr.id)}" data-p="${h(p.id)}" aria-pressed="${h(tr.hh.includes(p.id))}">${h(p.name)}</button>`).join('')}</div>
    <div class="small mute" style="margin:10px 0 4px">Barátok:</div>
    <div class="pills">${tr.friends.map(f => `<span class="chip ro">${h(f)}<button type="button" class="aliasx" data-act="tripFriendDel" data-t="${h(tr.id)}" data-n="${h(f)}" aria-label="Eltávolítás">✕</button></span>`).join('') || '<span class="small mute">még senki</span>'}</div>
    <div class="row" style="margin-top:8px"><input type="text" id="tripFriend" list="tripFr" placeholder="Név" style="min-width:160px"><datalist id="tripFr">${fr.map(f => `<option value="${h(f.name)}">`).join('')}</datalist><button class="b small" data-act="tripFriendAdd" data-t="${h(tr.id)}">Hozzáadás</button>
      ${fgroups().map(g => `<button type="button" class="chip on" data-act="tripGroup" data-t="${h(tr.id)}" data-g="${h(g.id)}" title="${h(g.members.join(', '))}">👥 ${h(g.name)}</button>`).join('')}</div></div>
  <div class="card"><div class="row"><h2 style="margin:0">Kiadások</h2><span class="spacer"></span><button class="b small ${ui.tripAdd ? 'on' : ''}" data-act="tripAddOpen">+ Saját kiadás a kivonatból</button><button class="b small" data-act="tripAddFriend" data-t="${h(tr.id)}" ${tr.friends.length ? '' : 'disabled title="Előbb add meg a barátokat"'}>+ Barát fizette</button></div>
    ${ui.tripAdd ? `<div class="note small" style="margin-top:10px">${cand.length ? `A ti kiadásaitok ${tr.from ? 'a program idején (±3 nap)' : 'az elmúlt 60 napból (add meg a program dátumát a pontosabb listához)'}. Kattints a + jelre, ami az utazáshoz tartozik.
      <table style="margin-top:6px">${cand.map(t => `<tr><td style="white-space:nowrap">${fdate(t.date)}</td><td>${h(dsc(t))}<div class="sub">${pdot(t.payer)}${h(pname(t.payer))}, ${h(catName(t.category))}</div></td><td class="n">${fmt(hufOf(t))}</td><td class="n"><button class="b small p" data-act="tripAddTx" data-t="${h(tr.id)}" data-id="${h(t.id)}">+</button></td></tr>`).join('')}</table>` : 'Nincs több saját kiadás ebben az időszakban.'}</div>` : ''}
    ${rows.length ? `<table style="margin-top:10px">${rows.map(r => r.html).join('')}</table>` : `<p class="small mute">Még nincs tétel. Add hozzá a saját kiadásaitokat a kivonatból, és írd be, mit fizettek a barátok.</p>`}
    ${c.unsplit > 1 ? `<p class="note warn small">${fmt(c.unsplit)} még nincs szétosztva (tételes elosztásnál a részek összege kevesebb, mint a tétel).</p>` : ''}</div>
  <div class="card"><h2>Elszámolás</h2>${c.transfers.length ? `<p class="small mute" style="margin-top:0">A lehető legkevesebb utalással. A visszautalásokat ugyanúgy keresem a kivonatban, mint a megelőlegezéseknél (név, más név vagy összeg alapján).</p><table>${c.transfers.map(xfer).join('')}</table>` : `<p class="small mute">${tr.items.length ? 'Mindenki annyit fizetett, amennyi a része. Nincs teendő.' : 'Ha már vannak tételek, itt látod, ki kinek mennyit utaljon.'}</p>`}
    <p class="small mute" style="margin-bottom:0">A kimutatásokban csak a ti részetek számít: ha nektek jár pénz, a saját tételeitek arányosan kisebb összeggel szerepelnek, ha ti tartoztok, a barátoknak küldött utalás számít költésnek.</p></div>
  <p><button class="b d small" data-act="tripDel" data-t="${h(tr.id)}">Utazás törlése</button></p>`;
}
async function tripSplit(tr, it) {
  const parts = tripParts(tr), amt = tripItemAmt(it), cur = tripShares(tr, it), item = !!(it.split && it.split.amt);
  const el = document.getElementById('modal'); let mode = item ? 'item' : 'eq', who = new Set(it.split && it.split.who ? it.split.who : parts.map(p => p.key)), amts = { ...(item ? it.split.amt : {}) };
  const draw = () => {
    const tot = Object.values(amts).reduce((a, b) => a + (+b || 0), 0);
    el.innerHTML = `<div class="mbox" role="dialog" aria-modal="true"><h3>Elosztás</h3><p class="small">${fmt(amt)} összesen.</p>
      <div class="segs" style="margin-bottom:10px"><button class="seg ${mode === 'eq' ? 'on' : ''}" data-m="eq">Egyenlően</button><button class="seg ${mode === 'item' ? 'on' : ''}" data-m="item">Tételesen</button></div>
      ${mode === 'eq' ? `<div class="small mute" style="margin-bottom:4px">Kik között (kattints, aki nem kért belőle):</div><div>${parts.map(p => `<button type="button" class="chip ${who.has(p.key) ? 'on' : ''}" data-k="${h(p.key)}">${h(p.name)}</button>`).join('')}</div><p class="small">${who.size ? `${fmt(amt / who.size)} / fő` : 'Válassz legalább egy embert.'}</p>`
      : `<table>${parts.map(p => `<tr><td>${h(p.name)}</td><td style="width:140px"><input type="number" data-a="${h(p.key)}" value="${h(amts[p.key] ?? '')}" placeholder="Ft" style="width:120px"></td></tr>`).join('')}</table><p class="small" id="tsRem">${Math.abs(amt - tot) <= 1 ? '<span class="pos">Pont kijön ✓</span>' : `Még ${fmt(amt - tot)} nincs szétosztva.`}</p>`}
      <div class="row end" style="margin-top:16px"><button class="b" id="mNo">Mégse</button><button class="b p" id="mYes">Mentés</button></div></div>`;
    el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; if (mode === 'item' && !Object.keys(amts).length) Object.entries(cur).forEach(([k, v]) => { amts[k] = Math.round(v); }); draw(); });
    el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { who.has(b.dataset.k) ? who.delete(b.dataset.k) : who.add(b.dataset.k); draw(); });
    el.querySelectorAll('[data-a]').forEach(i => i.oninput = () => { amts[i.dataset.a] = i.value; const t2 = Object.values(amts).reduce((a, b) => a + (+b || 0), 0); document.getElementById('tsRem').innerHTML = Math.abs(amt - t2) <= 1 ? '<span class="pos">Pont kijön ✓</span>' : `Még ${fmt(amt - t2)} nincs szétosztva.`; });
  };
  draw(); el.hidden = false;
  const ok = await new Promise(res => { el.onclick = e => { if (e.target.id === 'mNo' || e.target === el) res(false); if (e.target.id === 'mYes') res(true); }; });
  el.hidden = true; el.innerHTML = ''; el.onclick = null; if (!ok) return;
  let split = null;
  if (mode === 'eq') { if (!who.size) { toast('Válassz legalább egy embert.', true); return; } split = who.size === parts.length ? null : { who: [...who] }; }
  else { const a = {}; Object.entries(amts).forEach(([k, v]) => { if (+v > 0) a[k] = Math.round(+v); }); if (Object.values(a).reduce((x, y) => x + y, 0) > amt + 1) { toast('A részek összege több, mint a tétel.', true); return; } split = { amt: a }; }
  await tripUpd(tr.id, x => { x.items = x.items.map(i => i.id === it.id ? { ...i, split } : i); return x; });
}
async function tripAddFriend(tr) {
  const p = modal('Barát fizette', `<div class="fields"><label>Ki fizette<select id="tfBy">${tr.friends.map(f => `<option>${h(f)}</option>`).join('')}</select></label><label>Mire<input type="text" id="tfDesc" placeholder="pl. szállás, vacsora"></label><label>Kategória<select id="tfCat">${catOpts(tripCat({}) || '')}</select></label><label>Összeg (Ft)<input type="number" id="tfAmt"></label><label>Dátum<input type="date" id="tfDate" value="${h(tr.from || today())}"></label></div><p class="small mute">Alapból mindenki között egyenlően oszlik meg, ezt utána a tételnél átállíthatod.</p>`, 'Hozzáadás');
  const f = { by: tr.friends[0], desc: '', amount: '', date: tr.from || today(), cat: tripCat({}) || '' };
  [['tfBy', 'by'], ['tfDesc', 'desc'], ['tfCat', 'cat'], ['tfAmt', 'amount'], ['tfDate', 'date']].forEach(([id, k]) => { const e = document.getElementById(id); e.oninput = e.onchange = () => { f[k] = e.value; }; });
  if (!(await p)) return;
  if (!(+f.amount > 0)) { toast('Add meg az összeget.', true); return; }
  await tripUpd(tr.id, x => { x.items.push({ id: uid(), by: f.by, desc: f.desc.trim() || 'Kiadás', cat: f.cat || '', amount: Math.round(+f.amount), date: f.date || today(), split: null }); return x; });
  toast(`${f.by} kiadása hozzáadva.`);
}
async function friendRename(name) {
  const v = await modal('Átnevezés', `<p class="small">Minden megelőlegezésben átírom, ahol <b>${h(name)}</b> szerepel.</p><input type="text" value="${h(name)}" style="width:100%">`, 'Átnevezés');
  const nn = (v || '').trim(); if (!nn || nn === name) return;
  S.settings.advances = (S.settings.advances || []).map(a => ({ ...a, items: a.items.map(i => norm(i.name) === norm(name) ? { ...i, name: nn } : i) }));
  await call('setSetting', 'advances', S.settings.advances);
  if (fgroups().some(g => g.members.some(m => norm(m) === norm(name)))) await saveGroups(fgroups().map(g => ({ ...g, members: [...new Map(g.members.map(m => norm(m) === norm(name) ? nn : m).map(m => [norm(m), m])).values()] })));
  if (trips().some(tr => tr.friends.some(f => norm(f) === norm(name)))) {
    const rk = k => k === 'f:' + name || norm(k) === norm('f:' + name) ? 'f:' + nn : k;
    await saveTrips(trips().map(tr => ({ ...tr, friends: tr.friends.map(f => norm(f) === norm(name) ? nn : f),
      items: tr.items.map(it => ({ ...it, by: it.by && norm(it.by) === norm(name) ? nn : it.by, split: !it.split ? null : it.split.who ? { who: it.split.who.map(rk) } : { amt: Object.fromEntries(Object.entries(it.split.amt).map(([k, v]) => [rk(k), v])) } })),
      paid: Object.fromEntries(Object.entries(tr.paid || {}).map(([k, v]) => [k === norm(name) ? norm(nn) : k, v])) })));
  }
  const al = aliasesOf(name); if (al.length) { await saveAliases(name, []); await saveAliases(nn, [...aliasesOf(nn), ...al, ...(norm(nn) !== norm(name) ? [name] : [])]); }
  toast(`Átnevezve: ${nn}`); render();
}
async function friendHidden(name, hide) {
  const cur = (S.settings.friendsHidden || []).filter(n => norm(n) !== norm(name));
  S.settings.friendsHidden = hide ? [...cur, name] : cur;
  await call('setSetting', 'friendsHidden', S.settings.friendsHidden);
  toast(hide ? `${name}: nem ajánlom fel többé.` : `${name}: újra felajánlom.`, hide ? { action: { label: 'Visszavonás', fn: () => friendHidden(name, false).then(render) } } : undefined); render();
}

// ---------- YEAR ARCHIVE ----------
function vArchive() {
  const thisY = new Date().getFullYear();
  const years = [...new Set(S.tx.filter(t => !isSummary(t)).map(t => t.date.slice(0, 4)))].filter(y => +y < thisY && !archiveOf(y)).sort();
  const owner = S.demo || S.ownedByMe;
  return `<div class="card"><h2>Lezárt évek</h2>
    <p class="small mute">Egy régi év tételeit áthelyezheted egy külön archív táblázatba, így a fő táblázat kicsi és gyors marad. Itt havi összesítés marad belőlük, ezért a kimutatások és a „Ki következik?” egyenlegei ugyanazok maradnak. A tételeket bármikor betöltheted az archívumból.</p>
    ${archives().length ? `<table style="margin-bottom:12px">${archives().map(a => `<tr><td><b>${h(a.year)}</b><div class="sub">${a.count} tétel, ${fmt(a.total || 0)}, lezárva ${fdate(a.at)}</div></td>
      <td class="n" style="white-space:nowrap">${a.url ? `<a class="b small" href="${h(a.url)}" target="_blank" rel="noopener">Archívum megnyitása</a> ` : ''}${owner ? `<button class="b small" data-act="reopenYear" data-y="${h(a.year)}">Újranyitás</button>` : ''}</td></tr>`).join('')}</table>` : ''}
    ${!owner ? '<p class="small mute">Évet csak a háztartás tulajdonosa zárhat le, mert az archívum az ő Drive-jába kerül.</p>'
      : years.length ? `<div class="row"><select id="arcYear" aria-label="Év">${years.map(y => `<option>${y}</option>`).join('')}</select><button class="b" data-act="closeYear">Év lezárása…</button></div>`
      : '<p class="small mute" style="margin-bottom:0">Most nincs lezárható év: csak a tavalyi és régebbi évek zárhatók le.</p>'}</div>`;
}
function progress(title, steps, at, err) {
  const el = document.getElementById('modal');
  el.hidden = false; el.onclick = null;
  el.innerHTML = `<div class="mbox" role="dialog" aria-modal="true"><h3>${h(title)}</h3><div class="steps">${steps.map((s, i) => `<span class="n">${i < at ? '✓' : i === at && !err ? '…' : i === at ? '✕' : '·'}</span><span class="${h(i === at && err ? 'warn' : i > at ? 'mute' : '')}">${h(s)}</span>`).join('')}</div>
    ${err ? `<p class="note warn" style="margin-top:14px">${err}</p><div class="row end"><button class="b p" id="pgClose">Bezárás</button></div>` : ''}</div>`;
  if (err) document.getElementById('pgClose').onclick = () => { el.hidden = true; el.innerHTML = ''; };
}
const progressDone = () => { const el = document.getElementById('modal'); el.hidden = true; el.innerHTML = ''; };
const sameIds = (a, b) => { const B = new Set(b.map(t => t.id)); return a.length === b.length && B.size === b.length && a.every(t => B.has(t.id)); };
const sumAmt = list => Math.round(list.reduce((x, t) => x + (+t.amount || 0), 0) * 100);
function summarize(y, list) {
  const g = {};
  for (const t of list) {
    if (!counted(t)) continue;
    const k = sumKey(t);
    g[k] = g[k] || { date: t.date.slice(0, 7) + '-01', payer: t.payer, category: t.category, sharedBy: t.sharedBy ? [...t.sharedBy] : null, v: 0, n: 0 };
    g[k].v += val(t); g[k].n++;
  }
  return Object.values(g).sort((a, b) => a.date.localeCompare(b.date)).map((x, i) => ({
    id: `arc${y}-${i + 1}-${uid()}`, date: x.date, payer: x.payer, accountId: 'archive:' + y, currency: 'HUF',
    amount: -Math.round(x.v * 100) / 100, category: x.category, sharedBy: x.sharedBy, manual: true, deleted: false, bankCat: '',
    desc: `${y}. ${MONTHS[+x.date.slice(5, 7) - 1]}: ${x.n} tétel összesítve (archív)`,
  }));
}
async function closeYear(y) {
  await reload(true);
  if (archiveOf(y)) return;
  const all = await call('allTx');
  const inYear = all.filter(t => t.date.startsWith(y) && !isSummary(t)), active = inYear.filter(t => !t.deleted);
  if (!active.length) { toast(`${y}-ben nincs tétel.`, true); return; }
  const untag = active.filter(t => t.amount < 0 && !t.category).length;
  if (untag) { toast(`${y}-ben még ${untag} tétel nincs besorolva. Előbb sorold be őket, hogy az összesítés pontos legyen.`, { err: true, action: { label: 'Átnézem', fn: () => { ui.from = y + '-01-01'; ui.to = y + '-12-31'; ui.txF = { payer: '', status: 'untagged', q: '', page: 0 }; go('tx'); } } }); return; }
  const total = sum(active.filter(counted)), name = `${S.title} – ${y} archívum`;
  const ok = await modal(`${y} lezárása`, `<p>A(z) ${y}. év <b>${active.length} tétele</b> (${fmt(total)} kiadás) átkerül egy új táblázatba a Drive-odban: <b>${h(name)}</b>. Ugyanazok férnek hozzá, akik ehhez a háztartáshoz.</p>
    <p>Ebben a táblázatban havi összesítés marad helyettük, így a kimutatások és az egyenlegek nem változnak. A tételeket csak azután veszem ki innen, hogy ellenőriztem: mind megvan az archívumban. Később újranyithatod az évet.</p>
    <p class="small mute">A megerősítéshez írd be az évet:</p><input type="text" value="" placeholder="${h(y)}">`, 'Év lezárása');
  if (ok === null) return;
  if (String(ok).trim() !== y) { toast('Nem az évet írtad be, nem zártam le semmit.', true); return; }
  const steps = ['Archív táblázat létrehozása', 'Ellenőrzés: minden tétel megvan az archívumban', 'Megosztás a háztartás tagjaival', 'Havi összesítés mentése, tételek kivétele innen', 'Ellenőrzés: a fő táblázat rendben van'];
  let at = 0, arc = null, failed = [];
  try {
    progress(`${y} lezárása`, steps, at);
    const settlements = S.settlements.filter(x => (x.date || '').startsWith(y));
    arc = await call('createArchive', name, { people: S.people, accounts: S.accounts, categories: S.categories, rules: [], settlements, settings: { archiveOf: { household: S.title, year: y }, rates: rates() }, tx: active });
    progress(`${y} lezárása`, steps, ++at);
    const back = await call('loadArchiveTx', arc.id);
    if (!sameIds(back, active) || sumAmt(back) !== sumAmt(active)) throw new Error(`Az archívumban ${back.length} tételt találtam ${active.length} helyett. A fő táblázathoz nem nyúltam, minden adat a helyén van.`);
    progress(`${y} lezárása`, steps, ++at);
    failed = await call('shareLike', arc.id);
    progress(`${y} lezárása`, steps, ++at);
    const summary = summarize(y, active);
    const entry = { year: y, id: arc.id, url: arc.url, name, count: active.length, total: Math.round(total), at: today() };
    S.settings.archives = [...archives().filter(a => a.year !== y), entry];
    await call('setSetting', 'archives', S.settings.archives);
    const keep = all.filter(t => !(t.date.startsWith(y) && !isSummary(t))).concat(summary);
    await call('rewriteTx', keep);
    progress(`${y} lezárása`, steps, ++at);
    const after = await call('allTx');
    if (!sameIds(after, keep)) throw new Error(`A fő táblázat ellenőrzése nem sikerült (${after.length} sor ${keep.length} helyett). Az archívum hiánytalan. A táblázatban a Fájl, Verzióelőzmények menüben visszaállíthatod a korábbi állapotot.`);
  } catch (e) {
    progress(`${y} lezárása`, steps, at, h(e.message || e) + (arc && arc.url && at < 3 ? ` <a class="lnk" href="${h(arc.url)}" target="_blank" rel="noopener">A félkész archívum</a> törölhető a Drive-ból.` : ''));
    await reload(true).catch(() => {}); return;
  }
  progressDone(); ARC[y] = active; await reload(true);
  toast(`${y} lezárva: ${active.length} tétel az archívumban.${failed.length ? ' Nem sikerült megosztani vele: ' + failed.join(', ') : ''}`, failed.length ? { err: true } : undefined);
}
async function reopenYear(y) {
  const a = archiveOf(y); if (!a) return;
  if (!await modal(`${y} újranyitása`, `<p>A(z) ${y}. év tételei visszakerülnek ebbe a táblázatba az archívumból, és a havi összesítés megszűnik. Az archív táblázat a Drive-odban marad, utána kézzel törölheted.</p>`, 'Újranyitás')) return;
  const steps = ['Tételek beolvasása az archívumból', 'Tételek visszaírása, összesítés törlése', 'Ellenőrzés'];
  let at = 0;
  try {
    progress(`${y} újranyitása`, steps, at);
    const back = await call('loadArchiveTx', a.id);
    if (!back.length) throw new Error('Az archívum üresnek tűnik, ezért nem nyúltam semmihez.');
    progress(`${y} újranyitása`, steps, ++at);
    const all = await call('allTx');
    const have = new Set(all.map(t => t.id));
    const keep = all.filter(t => t.accountId !== 'archive:' + y).concat(back.filter(t => !have.has(t.id)));
    await call('rewriteTx', keep);
    progress(`${y} újranyitása`, steps, ++at);
    const after = await call('allTx');
    if (!sameIds(after, keep)) throw new Error('Az ellenőrzés nem sikerült. Az archívum változatlan, a Verzióelőzményekben visszaállíthatod a fő táblázatot.');
    S.settings.archives = archives().filter(x => x.year !== y);
    await call('setSetting', 'archives', S.settings.archives);
  } catch (e) { progress(`${y} újranyitása`, steps, at, h(e.message || e)); await reload(true).catch(() => {}); return; }
  progressDone(); delete ARC[y]; await reload(true); toast(`${y} újranyitva, a tételek visszakerültek.`);
}
async function loadArchives(ys) {
  for (const y of ys) { const a = archiveOf(y); if (a && !ARC[y]) ARC[y] = await call('loadArchiveTx', a.id); }
}

// ---------- events ----------
const M = document.getElementById('main');
M.addEventListener('pointerdown', e => { const g = e.target.closest('.grip[data-drag]'); if (g && e.button === 0 && S.role === 'admin') dragStart(e, g); });
M.addEventListener('click', async e => {
  if (e.target.closest('.grip')) { e.preventDefault(); return; }
  if ((ui.rInl || ui.cInl) && !e.target.closest('.rinl')) { ui.rInl = null; ui.cInl = null; if (!e.target.closest('[data-act]')) { render(); return; } }
  const g = e.target.closest('[data-go]'); if (g) { if (g.dataset.tab) ui.advTab = g.dataset.tab; go(g.dataset.go); return; }
  const el = e.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
  const id = el.dataset.id, act = el.dataset.act, t = S.tx.find(x => x.id === id);
  if (S.role === 'viewer' && EDIT_ACTS.includes(act)) return;
  if (S.role === 'member' && ADMIN_ACTS.includes(act)) return;
  if (BUSY_ACTS.includes(act) && el.tagName === 'BUTTON') el.classList.add('busy');
  try {
  switch (act) {
    case 'preset': { const [f, to] = presetRange(el.dataset.p); setPeriod(el.dataset.k, f, to); break; }
    case 'mstep': {
      const P = ui; const mo = monthOf(P.from, P.to); const d = new Date();
      const base = mo ? new Date(mo.y, mo.m + (+el.dataset.d), 1) : (P.from ? new Date(P.from.slice(0, 4), +P.from.slice(5, 7) - 1, 1) : new Date(d.getFullYear(), d.getMonth(), 1));
      setPeriod(el.dataset.k, Parse.ymd(base), Parse.ymd(new Date(base.getFullYear(), base.getMonth() + 1, 0))); break;
    }
    case 'page': {
      const k = el.dataset.k, d = +el.dataset.d;
      if (k === 'tx') { ui.txF.page = Math.max(0, ui.txF.page + d); ui.keep.clear(); } else if (k === 'cat') ui.catPage = Math.max(0, ui.catPage + d); else ui.pplPage = Math.max(0, ui.pplPage + d);
      render(); M.scrollTop = 0; return;
    }
    case 'txSolo': ui.txF.solo = !!el.dataset.v; ui.txF.page = 0; ui.keep.clear(); break;
    case 'txClearF': ui.txF = { ...ui.txF, payer: '', cat: '', acct: '', q: '', page: 0 }; ui.keep.clear(); break;
    case 'findTx': if (S.canEdit === false) return; ui.from = ''; ui.to = ''; ui.txF = { payer: '', status: 'all', q: el.dataset.q, page: 0 }; go('tx'); return;
    case 'catTab': ui.catTab = el.dataset.v; break;
    case 'accSel': ui.accSel = id; ui.accNew = false; break;
    case 'accNew': ui.accNew = true; break;
    case 'accNewOff': ui.accNew = false; break;
    case 'reviewTransfers': ui.from = ''; ui.to = ''; ui.txF = { payer: '', status: 'internal', q: '', page: 0 }; go('tx'); return;
    case 'reviewUntagged': ui.txF = { payer: '', status: 'untagged', q: '', page: 0 }; go('tx'); return;
    case 'openGroup': ui.catPath = [el.dataset.g]; go('categories'); return;
    case 'openMonth': { const y = +el.dataset.y, m = +el.dataset.m; ui.from = Parse.ymd(new Date(y, m, 1)); ui.to = Parse.ymd(new Date(y, m + 1, 0)); ui.catPath = []; go('categories'); return; }
    case 'catPath': ui.catPath = el.dataset.p ? [el.dataset.p] : []; ui.catPage = 0; break;
    case 'openCat': ui.catPath = [ui.catPath[0], el.dataset.c]; ui.catPage = 0; break;
    case 'scope': ui.scope = el.dataset.v; break;
    case 'balAll': ui.balAll = el.dataset.v === '1'; break;
    case 'pplToggle': { const p = el.dataset.p; ui.ppl = (ui.ppl || []).includes(p) ? ui.ppl.filter(x => x !== p) : [...(ui.ppl || []), p]; ui.pplPage = 0; break; }
    case 'pplCat': ui.pplCat = el.dataset.c === '' && !el.closest('tr') ? null : el.dataset.c; ui.pplPage = 0; break;
    case 'noteEdit': await noteEdit(t); return;
    case 'txSelAll': txList().forEach(x => ui.txSel.add(x.id)); break;
    case 'txSelNone': ui.txSel.clear(); bulkPick = null; break;
    case 'bulkShareP': { const p = el.dataset.p; bulkPick = bulkPick || []; bulkPick = bulkPick.includes(p) ? bulkPick.filter(x => x !== p) : [...bulkPick, p]; if (!bulkPick.length) bulkPick = null; break; }
    case 'bulkShareX': bulkPick = null; break;
    case 'bulkShareGo': { const ids = bulkPick; bulkPick = null; await bulkApply('Szétosztás beállítva', t => t.amount < 0 && t.category !== IGNORE ? { sharedBy: ids.length === 1 && ids[0] === t.payer ? null : [...ids], splitSrc: 'manual' } : null); return; }
    case 'bulkShare': { const all = el.dataset.v === 'all'; bulkPick = null; await bulkApply(all ? 'Mindenki használja' : 'Aki fizette', t => t.amount < 0 && t.category !== IGNORE ? { sharedBy: all ? S.people.map(p => p.id) : null, splitSrc: 'manual' } : null); return; }
    case 'bulkIgnore': await bulkApply('Kihagyva', t => t.amount < 0 ? { category: IGNORE, catSrc: 'manual', sharedBy: null, splitSrc: '' } : null); return;
    case 'bulkRestore': { const ids = new Set(S.tx.filter(t => ui.txSel.has(t.id) && t.pair && t.pair !== '-').map(t => t.pair));
      const partners = S.tx.filter(t => ids.has(t.id) && !ui.txSel.has(t.id)); partners.forEach(t => ui.txSel.add(t.id));
      await bulkApply('Visszaállítva', t => { const f = {}; if (t.pair) f.pair = ''; if (t.amount < 0 && t.category === IGNORE) { f.category = null; f.catSrc = ''; } return Object.keys(f).length ? f : null; });
      partners.forEach(t => ui.txSel.delete(t.id)); render(); return; }
    case 'bulkFlip': await bulkApply('Irány megfordítva', t => t.pair ? null : t.amount < 0 ? { amount: -t.amount, category: null, catSrc: '', sharedBy: null, splitSrc: '' } : { amount: -t.amount }); return;
    case 'bulkInternal': await bulkApply('Belső átutalásnak jelölve', t => t.pair ? null : t.amount < 0 ? { category: IGNORE, catSrc: 'manual', sharedBy: null, splitSrc: '', pair: '-' } : { pair: '-' }); return;
    case 'share': case 'shareAll': {
      if (act === 'shareAll') t.sharedBy = S.people.map(p => p.id);
      else { let s = [...shareOf(t)]; const p = el.dataset.p; s = s.includes(p) ? s.filter(x => x !== p) : [...s, p]; t.sharedBy = (!s.length || (s.length === 1 && s[0] === t.payer)) ? null : s; }
      t.splitSrc = 'manual';
      if (ui.txF.status !== 'all') ui.keep.add(t.id);
      await call('updateTx', t.id, { sharedBy: t.sharedBy, splitSrc: 'manual' }); break;
    }
    case 'remember': if (!t.category) { toast('Előbb válassz kategóriát ennek a tételnek.', true); return; } await rememberTx(t); break;
    case 'delTx': {
      await call('deleteTx', id); S.tx = S.tx.filter(x => x.id !== id);
      toast(`Törölve: ${dsc(t) || 'tétel'}`, { action: { label: 'Visszavonás', fn: async () => { await call('updateTx', id, { deleted: false }); S.tx.push(t); render(); toast('Visszaállítva.'); } } }); break;
    }
    case 'reapply': await runRules(); break;
    case 'setHuf': {
      const v = await modal('Forintérték', `<p>${h(dsc(t))}: ${Math.abs(t.amount).toLocaleString('hu-HU')} ${h(t.currency)}, ${fdate(t.date)}.</p><p class="small mute">Hány forint volt? ${t.huf == null ? 'Ehhez a naphoz még nincs árfolyam.' : 'Most a tétel napjának hivatalos árfolyamán számolt érték szerepel. Ha a bank más összeget terhelt, írd be azt.'}</p><input type="text" inputmode="decimal" value="${h(t.huf != null ? t.huf : Math.round(hufOf(t)))}">`, 'Mentés');
      if (v === null) return;
      const n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
      if (!(n > 0)) { toast('Adj meg egy pozitív számot.', true); return; }
      t.huf = Math.round(n * 100) / 100; await call('updateTx', t.id, { huf: t.huf }); toast('Forintérték mentve.'); break;
    }
    case 'fxRefresh': await updateFx(true); render(); return;
    case 'closeYear': await closeYear(document.getElementById('arcYear').value); break;
    case 'reopenYear': await reopenYear(el.dataset.y); break;
    case 'loadArc': await loadArchives(el.dataset.y.split(',')); toast('Tételek betöltve az archívumból.'); break;
    case 'internalYes': { const cd = transferCandidates().find(x => x.t.id === t.id), snap = snapTx([t, cd && cd.pair]); await markInternal([t], cd && cd.pair ? { [t.id]: cd.pair.id } : {}); toast('Belső átutalásnak jelölve. A „Belső átutalások” szűrőben találod.', { action: { label: 'Visszavonás', fn: () => restoreTx(snap) } }); break; }
    case 'internalAll': { const cs = transferCandidates(), l = cs.map(x => x.t), pr = {}; cs.forEach(x => { if (x.pair && !Object.values(pr).includes(x.pair.id)) pr[x.t.id] = x.pair.id; }); await markInternal(l, pr); toast(`${l.length} tétel belső átutalásnak jelölve. A „Belső átutalások” szűrőben találod.`); break; }
    case 'internalEdit': await internalEdit(t); return;
    case 'internalOff': await internalOff(t); return;
    case 'internalNo': S.settings.notInternal = [...(S.settings.notInternal || []), id].slice(-500); await call('setSetting', 'notInternal', S.settings.notInternal); break;
    case 'utilMonth': { const y = +el.dataset.y, m = +el.dataset.m, c = utilCat(); ui.from = Parse.ymd(new Date(y, m, 1)); ui.to = Parse.ymd(new Date(y, m + 1, 0)); ui.catPath = c ? [(cat(c) || {}).grp, c] : []; ui.catPage = 0; go('categories'); return; }
    case 'trReset': S.settings.transfer = { ...TRANSFER_DEFAULTS }; await call('setSetting', 'transfer', S.settings.transfer); toast('Alapbeállítás visszaállítva.'); break;
    case 'advEdit': await advEdit(t); return;
    case 'advPreNew': advPreEdit(null); return;
    case 'hhSwitch': document.getElementById('hhSwitch').click(); return;
    case 'refresh': refresh(); return;
    case 'preDel': await preRemove(el.dataset.a); break;
    case 'preBack': ui.preEd = null; ui.advTab = 'bills'; go('advances'); return;
    case 'peSave': await preSave(); return;
    case 'peRemove': { const pid = ui.preEd && ui.preEd.id; ui.preEd = null; ui.advTab = 'bills'; go('advances'); if (pid) await preRemove(pid); break; }
    case 'peAdd': ui.preEd.items.push({ id: uid(), name: '', amount: '', paid: null }); render(); { const x = document.querySelector(`[data-pe="${h(ui.preEd.items.length - 1)}"][data-pef=name]`); if (x) x.focus(); } return;
    case 'peDel': ui.preEd.items.splice(+el.dataset.k, 1); if (!ui.preEd.items.length) ui.preEd.items.push({ id: uid(), name: '', amount: '', paid: null }); render(); return;
    case 'peEven': { const E = ui.preEd, n = E.items.length + 1; E.items.forEach(i => { if (!i.paid) i.amount = String(Math.round(preTotal() / n)); }); render(); return; }
    case 'peFriend': case 'peGroup': {
      const E = ui.preEd, names = act === 'peFriend' ? [el.dataset.name] : ((fgroups().find(g => g.id === el.dataset.id) || {}).members || []);
      for (const n of names) { if (E.items.some(i => norm(i.name) === norm(n))) continue; const e = E.items.find(i => !i.name.trim()); if (e) e.name = n; else E.items.push({ id: uid(), name: n, amount: '', paid: null }); }
      render(); return;
    }
    case 'advPreEdit': { const a = advPres().find(x => x.id === el.dataset.a); if (a) advPreEdit(a); return; }
    case 'preLink': await preLink(el.dataset.a, el.dataset.u); break;
    case 'advMatch': await advSet(el.dataset.a, el.dataset.i, { tx: el.dataset.u }); offerAlias(el.dataset.a, el.dataset.i, el.dataset.u); break;
    case 'aliasAdd': await aliasAdd(el.dataset.name, ''); return;
    case 'aliasDel': { const n = el.dataset.name, old = aliasesOf(n); await saveAliases(n, old.filter(x => x !== el.dataset.a)); toast('Más név törölve.', { action: { label: 'Visszavonás', fn: async () => { await saveAliases(n, old); render(); } } }); break; }
    case 'tripNew': {
      const v = await modal('Új közös program', `<p class="small">Adj nevet a programnak, például „Balaton 2026” vagy „Szilveszter”. A résztvevőket és a dátumot a következő oldalon adod meg.</p><input type="text" placeholder="A program neve" style="width:100%">`, 'Létrehozás'); const nm = (v || '').trim(); if (!nm) return;
      const me = myPerson(), u = me && (S.settings.units || []).find(x => x.members.includes(me.id));
      const tr = { id: uid(), name: nm, from: '', to: '', hh: u ? [...u.members] : me ? [me.id] : S.people.map(p => p.id), friends: [], items: [], paid: {} };
      await saveTrips([...trips(), tr]); ui.trip = tr.id; ui.tripAdd = false; go('trip'); return; }
    case 'advTab': ui.advTab = el.dataset.v; break;
    case 'tripOpen': ui.advTab = 'trips'; ui.trip = el.dataset.id; ui.tripAdd = false; go('trip'); return;
    case 'tripRename': { const tr = tripById(el.dataset.t), v = await modal('Átnevezés', `<input type="text" value="${h(tr.name)}" style="width:100%">`, 'Mentés'); if (v && v.trim()) await tripUpd(tr.id, x => { x.name = v.trim(); return x; }); break; }
    case 'tripHh': { const p = el.dataset.p; await tripUpd(el.dataset.t, x => { x.hh = x.hh.includes(p) ? x.hh.filter(i => i !== p) : [...x.hh, p]; if (!x.hh.includes(p)) x.items.forEach(it => { if (it.split && it.split.who) it.split.who = it.split.who.filter(k => k !== 'p:' + p); }); return x; }); break; }
    case 'tripFriendAdd': { const inp = document.getElementById('tripFriend'), n = inp.value.trim(); if (!n) { inp.focus(); return; }
      const known = friends().find(f => norm(f.name) === norm(n));
      await tripUpd(el.dataset.t, x => { if (!x.friends.some(f => norm(f) === norm(n))) x.friends.push(known ? known.name : n); return x; }); break; }
    case 'tripGroup': { const g = fgroups().find(x => x.id === el.dataset.g); if (g) await tripUpd(el.dataset.t, x => { g.members.forEach(n => { if (!x.friends.some(f => norm(f) === norm(n))) x.friends.push(n); }); return x; }); break; }
    case 'tripFriendDel': { const n = el.dataset.n, tr = tripById(el.dataset.t);
      if (tr.items.some(it => it.by && norm(it.by) === norm(n))) { toast(`${n} fizetett is valamit az utazáson. Előbb vedd ki azt a tételt.`, true); return; }
      const before = trips(); await tripUpd(tr.id, x => { x.friends = x.friends.filter(f => f !== n); x.items.forEach(it => { if (it.split && it.split.who) it.split.who = it.split.who.filter(k => k !== 'f:' + n); if (it.split && it.split.amt) delete it.split.amt['f:' + n]; }); return x; });
      toast(`${n} kivéve.`, { action: { label: 'Visszavonás', fn: () => saveTrips(before).then(render) } }); break; }
    case 'tripAddOpen': ui.tripAdd = !ui.tripAdd; break;
    case 'tripAddTx': await tripUpd(el.dataset.t, x => { if (!x.items.some(i => i.tx === id)) x.items.push({ id: uid(), tx: id, split: null }); return x; }); break;
    case 'tripAddFriend': await tripAddFriend(tripById(el.dataset.t)); break;
    case 'tripSplit': { const tr = tripById(el.dataset.t); await tripSplit(tr, tr.items.find(i => i.id === el.dataset.i)); break; }
    case 'tripItemDel': { const before = trips(); await tripUpd(el.dataset.t, x => { x.items = x.items.filter(i => i.id !== el.dataset.i); return x; }); toast('Kivéve.', { action: { label: 'Visszavonás', fn: () => saveTrips(before).then(render) } }); break; }
    case 'tripMatch': { const n = el.dataset.n; await tripUpd(el.dataset.t, x => { x.paid = { ...(x.paid || {}), [norm(n)]: { tx: el.dataset.u, amount: +el.dataset.v } }; return x; }); offerAliasName(n, S.tx.find(x => x.id === el.dataset.u)); break; }
    case 'tripCash': { const n = el.dataset.n; await tripUpd(el.dataset.t, x => { x.paid = { ...(x.paid || {}), [norm(n)]: { cash: today(), amount: +el.dataset.v } }; return x; }); toast('Készpénzben rendezve.'); break; }
    case 'tripUnpay': { const n = el.dataset.n; await tripUpd(el.dataset.t, x => { const p = { ...(x.paid || {}) }; delete p[norm(n)]; x.paid = p; return x; }); break; }
    case 'tripDel': { const tr = tripById(el.dataset.t); if (!(await modal('Utazás törlése', `<p>Törlöd a(z) <b>${h(tr.name)}</b> programot? A banki tételek megmaradnak, csak az utazáshoz rendelés és az elszámolás tűnik el.</p>`, 'Törlés', true))) return;
      const before = trips(); await saveTrips(before.filter(x => x.id !== tr.id)); toast('Program törölve.', { action: { label: 'Visszavonás', fn: () => saveTrips(before).then(() => { ui.trip = tr.id; go('trip'); }) } }); go('advances'); return; }
    case 'subsYes': await subsYes(el.dataset.k); break;
    case 'subsNo': { const k = el.dataset.k; await subsNo(k, true); toast('Nem ajánlom többé.', { action: { label: 'Visszavonás', fn: async () => { await subsNo(k, false); render(); } } }); break; }
    case 'subsReset': { const old = S.settings.subsNo || []; S.settings.subsNo = []; await call('setSetting', 'subsNo', []); toast(`${old.length} javaslat visszahozva.`); break; }
    case 'yearStep': if (el.dataset.y) { ui.year = el.dataset.y; ui.yearOpen = []; } break;
    case 'yearGrp': { const g = +el.dataset.g, o = ui.yearOpen || []; ui.yearOpen = o.includes(g) ? o.filter(x => x !== g) : [...o, g]; break; }
    case 'importAcct': ui.impAcct = id; go('import'); return;
    case 'remindOffOld': { const a = acct(id); S.settings.noRemind = [...new Set([...(S.settings.noRemind || []), id])]; await call('setSetting', 'noRemind', S.settings.noRemind);
      toast(`${a.name}: nem emlékeztetlek többé. A Számlák oldalon visszakapcsolhatod.`, { action: { label: 'Visszavonás', fn: async () => { S.settings.noRemind = S.settings.noRemind.filter(x => x !== id); await call('setSetting', 'noRemind', S.settings.noRemind); render(); } } }); break; }
    case 'advCash': await advSet(el.dataset.a, el.dataset.i, { cash: today() }); toast('Készpénzben rendezve.'); break;
    case 'advUnpay': await advSet(el.dataset.a, el.dataset.i, null); break;
    case 'groupRename': await groupRename(el.dataset.id); return;
    case 'groupDel': await groupDel(el.dataset.id); return;
    case 'friendRename': await friendRename(el.dataset.name); return;
    case 'friendHide': await friendHidden(el.dataset.name, true); return;
    case 'friendShow': await friendHidden(el.dataset.name, false); return;
    case 'impAll': ui.impAll = true; break;
    case 'delImport': {
      const x = (S.settings.imports || []).find(i => i.id === id); if (!x) return;
      const items = S.tx.filter(t => t.imp === id), a = acct(x.acct);
      if (S.role !== 'admin' && !(a && canEditAcct(a))) return;
      if (!await modal('Import törlése', `<p>Törlöd a(z) <b>${h(x.file || 'import')}</b> fájlból importált <b>${items.length} tételt</b>${a ? ` (${h(a.name)})` : ''}? A besorolásuk is elvész.</p><p class="small mute">Utána újra importálhatod a fájlt helyes beállításokkal.</p>`, `${items.length} tétel törlése`, true)) return;
      await call('updateTxMany', items.map(t => ({ id: t.id, deleted: true })));
      S.tx = S.tx.filter(t => t.imp !== id);
      toast(`${items.length} tétel törölve.`, { action: { label: 'Visszavonás', fn: async () => { await call('updateTxMany', items.map(t => ({ id: t.id, deleted: false }))); S.tx.push(...items); render(); toast('Visszaállítva.'); } } });
      break;
    }
    case 'txStatus': ui.txF.status = el.dataset.v; ui.txF.page = 0; ui.keep.clear(); break;
    case 'clearQ': ui.txF.q = ''; ui.txF.page = 0; break;
    case 'pplAll': ui.ppl = ui.ppl && ui.ppl.length === S.people.length ? [] : S.people.map(p => p.id); ui.pplPage = 0; break;
    case 'prefillSettle': {
      document.getElementById('stFrom').value = el.dataset.f; document.getElementById('stTo').value = el.dataset.t; document.getElementById('stAmt').value = el.dataset.v;
      document.getElementById('settleCard').scrollIntoView({ behavior: 'smooth', block: 'center' }); document.getElementById('stAmt').focus();
      toast('Kitöltöttem az átutalást. Ellenőrizd a dátumot, és kattints a Rögzítés gombra.'); return;
    }
    case 'toggleManual': ui.showManual = !ui.showManual; break;
    case 'clearKeep': ui.keep.clear(); break;
    case 'addManual': {
      const amt = parseFloat(document.getElementById('mAmt').value), desc = document.getElementById('mDesc').value.trim();
      if (!amt || !desc) { toast('Adj meg leírást és összeget.', true); return; }
      const nt = { id: uid(), accountId: 'manual', payer: document.getElementById('mPayer').value, date: document.getElementById('mDate').value || today(), amount: -Math.abs(amt), currency: 'HUF', desc, category: document.getElementById('mCat').value || null, sharedBy: null, manual: true };
      await call('addTx', [nt]); S.tx.push(nt); ui.showManual = false; toast('Tétel hozzáadva.'); break;
    }
    case 'addSettle': {
      const amt = parseFloat(document.getElementById('stAmt').value), fr = document.getElementById('stFrom').value, to = document.getElementById('stTo').value;
      if (!amt || fr === to) { toast('Válassz két különböző személyt és összeget.', true); return; }
      S.settlements.push({ id: uid(), date: document.getElementById('stDate').value || today(), from_id: fr, to_id: to, amount: Math.abs(amt) });
      await call('saveColl', 'settlements', S.settlements); toast('Átutalás rögzítve.'); break;
    }
    case 'delSettle': {
      const old = [...S.settlements]; S.settlements = S.settlements.filter(s => s.id !== id); await call('saveColl', 'settlements', S.settlements);
      toast('Átutalás törölve.', { action: { label: 'Visszavonás', fn: async () => { S.settlements = old; await call('saveColl', 'settlements', S.settlements); render(); } } }); break;
    }
    case 'mMode': ui.imp.map.mode = el.dataset.v; break;
    case 'doImport': await doImport(); return;
    case 'cancelImport': ui.imp = null; break;
    case 'addPerson': S.people.push({ id: uid(), name: 'Új személy' }); await call('saveColl', 'people', S.people); break;
    case 'delPerson': S.people = S.people.filter(p => p.id !== id); await call('saveColl', 'people', S.people); break;
    case 'addAcct': {
      const name = document.getElementById('naName').value.trim(), bank = document.getElementById('naBank').value;
      const ow = document.getElementById('naOwner'), owner = ow ? ow.value : (myPerson() || {}).id;
      if (!name) { toast('Adj nevet a számlának.', true); return; }
      if (!owner) return;
      const na = { id: uid(), name, bank, owner, mapping: null, catMap: null };
      S.accounts.push(na); ui.accSel = na.id; ui.accNew = false; await call('saveColl', 'accounts', S.accounts); toast(`„${name}” felvéve. Most már importálhatsz rá kivonatot.`, { action: { label: 'Importálás', fn: () => { ui.impAcct = na.id; ui.imp = null; go('import'); } } }); break;
    }
    case 'delAcct': {
      if (!canEditAcct(acct(id))) return;
      const n = S.tx.filter(x => x.accountId === id).length;
      if (!await modal('Számla törlése', `<p>Törlöd a(z) „${h(acct(id).name)}” számlát${n ? ` és a hozzá tartozó ${n} tételt` : ''}?</p>`, 'Törlés', true)) return;
      S.accounts = S.accounts.filter(a => a.id !== id); S.tx = S.tx.filter(x => x.accountId !== id); await call('deleteAccount', id, S.accounts); break;
    }
    case 'forgetMap': if (!canEditAcct(acct(id))) return; acct(id).mapping = null; await call('saveColl', 'accounts', S.accounts); break;
    case 'grpAdd': {
      const v = ((await modal('Új csoport', '<p class="small">Például: Otthon, Közművek, Élelmiszer, Autó, Szórakozás.</p><input type="text" placeholder="Csoport neve" style="width:100%">', 'Létrehozás')) || '').trim(); if (!v) return;
      if (allGroups().some(g => lc(g) === lc(v))) { toast('Már van ilyen nevű csoport.', true); return; }
      await saveCatGroups([...allGroups(), v]); toast(`${v}: csoport létrehozva. Adj hozzá kategóriát.`); break;
    }
    case 'grpRename': {
      const g = el.dataset.g, v = ((await modal('Csoport átnevezése', `<input type="text" value="${h(g)}" style="width:100%">`, 'Átnevezés')) || '').trim(); if (!v || v === g) return;
      const merge = allGroups().some(x => x !== g && lc(x) === lc(v)), target = merge ? allGroups().find(x => lc(x) === lc(v)) : v;
      S.categories.forEach(c => { if (c.grp === g) c.grp = target; }); await call('saveColl', 'categories', S.categories);
      await saveCatGroups([...new Set(allGroups().map(x => x === g ? target : x))].filter(x => x !== g)); toast(merge ? `Összevonva ezzel: ${target}` : `Átnevezve: ${v}`); break;
    }
    case 'grpMove': { const o = allGroups(), i = o.indexOf(el.dataset.g), j = i + +el.dataset.d; if (i < 0 || j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; await saveCatGroups(o); break; }
    case 'grpDel': {
      const g = el.dataset.g, cs = S.categories.filter(c => c.grp === g && c.id !== IGNORE), rest = allGroups().filter(x => x !== g);
      if (cs.length) {
        if (!rest.length) { toast('Ez az egyetlen csoport, nem törölhető.', true); return; }
        const pr = modal('Csoport törlése', `<p>A(z) „${h(g)}” csoportban ${cs.length} kategória van. Ezek átkerülnek ide:</p><select id="grpTo" style="width:100%">${rest.map(x => `<option>${h(x)}</option>`).join('')}</select>`, 'Törlés', true);
        const sel = document.getElementById('grpTo'); ui.grpTo = rest[0]; sel.onchange = () => { ui.grpTo = sel.value; };
        if (!await pr) return;
      }
      const to = ui.grpTo || rest[0];
      if (cs.length) { cs.forEach(c => c.grp = to); await call('saveColl', 'categories', S.categories); }
      await saveCatGroups(rest); toast(cs.length ? `Csoport törölve, a kategóriák ide kerültek: ${to}` : 'Csoport törölve.'); ui.grpTo = null; break;
    }
    case 'addCat': {
      const inp = el.dataset.g ? [...document.querySelectorAll('.ncName')].find(x => x.dataset.g === el.dataset.g) : document.getElementById('ncName');
      const name = inp.value.trim(), grp = el.dataset.g || 'Egyéb';
      if (!name) { toast('Adj nevet a kategóriának.', true); return; } S.categories.push({ id: uid(), name, grp }); await call('saveColl', 'categories', S.categories); toast('Kategória hozzáadva.'); break;
    }
    case 'delCat': {
      const n = S.tx.filter(x => x.category === id).length;
      if (!await modal('Kategória törlése', `<p>„${h(cat(id).name)}” törlése.${n ? ` ${n} tétel kategória nélkül marad.` : ''}</p>`, 'Törlés', true)) return;
      S.categories = S.categories.filter(c => c.id !== id); S.rules = S.rules.filter(r => r.category !== id); S.tx.forEach(x => { if (x.category === id) x.category = null; });
      await call('deleteCategory', id, S.categories, S.rules); break;
    }
    case 'addRule': ui.ruleEd = { id: uid(), match: '', category: '', shared_by: null }; render(); document.getElementById('reMatch').focus(); return;
    case 'ruleEdit': { const r = S.rules.find(x => x.id === id); ui.ruleEd = { ...r, shared_by: r.shared_by ? [...r.shared_by] : null }; render(); document.getElementById('reMatch').focus(); return; }
    case 'reCancel': ui.ruleEd = null; break;
    case 'advOk': S.settings.advances = (S.settings.advances || []).map(a => a.tx === id ? { ...a, auto: false } : a); await call('setSetting', 'advances', S.settings.advances); toast('Jóváhagyva, a visszafizetéseket lent követheted.'); break;
    case 'advNotOne': { const old = S.settings.advances || []; S.settings.advances = old.filter(a => a.tx !== id); await call('setSetting', 'advances', S.settings.advances); await advNoSet(id, true);
      toast('Nem megelőlegezés, a szabály nem jelöli meg újra.', { action: { label: 'Visszavonás', fn: async () => { S.settings.advances = old; await call('setSetting', 'advances', old); await advNoSet(id, false); render(); } } }); break; }
    case 'unitAdd': await saveUnits([...(S.settings.units || []), { id: uid(), name: '', members: [] }]); break;
    case 'unitDel': { const old = S.settings.units || []; await saveUnits(old.filter(u => u.id !== id)); toast('Kassza törölve, a tagjai külön kasszára kerültek.', { action: { label: 'Visszavonás', fn: async () => { await saveUnits(old); render(); } } }); break; }
    case 'unitToggle': { const p = el.dataset.p, on = ((S.settings.units || []).find(u => u.id === id) || { members: [] }).members.includes(p);
      await saveUnits((S.settings.units || []).map(u => u.id === id ? { ...u, members: on ? u.members.filter(x => x !== p) : [...u.members, p] } : { ...u, members: (u.members || []).filter(x => x !== p) })); break; }
    case 'help': await helpPop(el.dataset.s); return;
    case 'wizGo': await setOb({ step: +el.dataset.v }); break;
    case 'wizStep': await setOb({ step: Math.max(0, (ob().step || 0) + +el.dataset.d) }); document.getElementById('main').scrollTop = 0; break;
    case 'wizSkip': await setOb({ done: true }); toast('A bevezetőt az Általános oldalon bármikor újra megnyithatod.'); go('overview'); return;
    case 'wizFinish': await setOb({ done: true }); go(S.tx.length ? 'tx' : 'overview'); return;
    case 'wizImport': ui.imp = null; go('import'); return;
    case 'wizReopen': await setOb({ done: false, step: 0 }); go('welcome'); return;
    case 'cUseOpen': ui.cInl = id; break;
    case 'cUseDone': ui.cInl = null; break;
    case 'cUse': { const c = cat(id); if (!c) return; await setCatUse(id, nextCatUse(c.use && c.use.length ? c.use : null, el.dataset.p)); break; }
    case 'rInl': ui.rInl = { id, f: el.dataset.f }; render(); { const x = document.getElementById(el.dataset.f === 'match' ? 'rInlMatch' : el.dataset.f === 'note' ? 'rInlNote' : el.dataset.f === 'adv' ? 'rInlAdv' : 'rInlCat'); if (x) { x.focus(); if (x.select) x.select(); } } return;
    case 'rInlDone': ui.rInl = null; break;
    case 'rUse': { const r = S.rules.find(x => x.id === id); if (!r) return; await ruleUpdate(id, { shared_by: nextUse(r.shared_by, el.dataset.p) }); break; }
    case 'reShare': {
      const E = ui.ruleEd, p = el.dataset.p;
      E.shared_by = nextUse(E.shared_by, p);
      const m = document.getElementById('reMatch'); if (m) E.match = m.value; break;
    }
    case 'reSave': {
      const E = ui.ruleEd; E.match = E.match.trim();
      if (!E.match) { toast('Írd be, mit keressen a leírásban.', true); return; }
      E.note = (E.note || '').trim();
      if (!E.category && !E.note) { toast('Válaszd ki a kategóriát, vagy adj meg saját leírást.', true); return; }
      const i = S.rules.findIndex(r => r.id === E.id), st = stamp(), old = S.rules[i] || {}, rule = { ...old, id: E.id, match: E.match, category: E.category, shared_by: E.shared_by, adv: E.adv || '', note: E.note, ...(i >= 0 ? {} : { created_by: st.by, created_at: st.at }), updated_by: st.by, updated_at: st.at };
      if (i >= 0) S.rules[i] = rule; else S.rules.unshift(rule);
      await call('saveColl', 'rules', S.rules); ui.ruleEd = null;
      await runRules(i >= 0 ? 'Szabály mentve.' : 'Szabály létrehozva.'); break;
    }
    case 'delRule': {
      const old = [...S.rules]; S.rules = S.rules.filter(r => r.id !== id); await call('saveColl', 'rules', S.rules);
      toast('Szabály törölve.', { action: { label: 'Visszavonás', fn: async () => { S.rules = old; await call('saveColl', 'rules', S.rules); render(); } } }); break;
    }
    case 'rshare': { const r = S.rules.find(r => r.id === id), p = el.dataset.p; let s = r.shared_by || []; s = s.includes(p) ? s.filter(x => x !== p) : [...s, p]; r.shared_by = s.length ? s : null; await call('saveColl', 'rules', S.rules); break; }
    case 'invite': {
      const email = document.getElementById('invEmail').value.trim(), pid = document.getElementById('invPerson').value, isAdmin = document.getElementById('invAdmin').checked;
      const role = pid || isAdmin ? 'writer' : 'reader';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('Adj meg egy érvényes e-mail-címet.', true); return; }
      const link = location.origin + location.pathname + '?h=' + encodeURIComponent(DB.id);
      const msg = `Meghívtalak a „${S.title}” háztartásba az Otthoni pénzügyek appban. Nyisd meg ezt a linket, jelentkezz be a Google-fiókoddal, és kattints a Háztartás megnyitása gombra: ${link}`;
      el.disabled = true;
      let r;
      try {
        r = await call('share', email, role, msg);
        if (isAdmin) await setAdmin(email, true);
        if (pid) { S.people.forEach(x => { if (lc(x.email) === lc(email)) x.email = ''; }); person(pid).email = email; await call('saveColl', 'people', S.people); }
        accessCache = null;
      }
      finally { el.disabled = false; }
      if (r && r.googleMail) { toast('Meghívó elküldve: ' + email); break; }
      const subj = `Meghívó: ${S.title} – Otthoni pénzügyek`;
      const text = `Szia!\n\nMeghívtalak a „${S.title}” háztartásba az Otthoni pénzügyek appban.\n\n1. Nyisd meg ezt a linket:\n${link}\n\n2. Jelentkezz be a Google-fiókoddal (${email}).\n3. Kattints a „Háztartás megnyitása” gombra, és a felugró ablakban válaszd ki a már kijelölt táblázatot.\n\nUtána a háztartás mindig ott lesz a listádban.`;
      const gmail = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subj)}&body=${encodeURIComponent(text)}`;
      const mailto = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(text)}`;
      const pr = modal('Hozzáférés megadva', `<p>${h(email)} már hozzáfér a háztartáshoz. Most küldd el neki a meghívót egy kattintható linkkel:</p>
        <div class="row"><a class="b p" href="${h(gmail)}" target="_blank" rel="noopener">Levél írása Gmailben</a><a class="b" href="${h(mailto)}">Levelezőprogramban</a><button class="b" id="copyInv">Link másolása</button></div>
        <p class="small mute">A levél előre ki van töltve, csak a Küldés gombot kell megnyomnod.</p>`, 'Kész');
      document.getElementById('mNo').hidden = true;
      document.getElementById('copyInv').onclick = () => navigator.clipboard.writeText(link).then(() => toast('Link a vágólapon.'));
      await pr;
      break;
    }
    case 'unshare': {
      const p = (accessCache || []).find(x => x.id === id);
      if (!await modal('Hozzáférés megszüntetése', `<p>${h(p ? (p.displayName || p.emailAddress) : '')} többé nem látja ezt a háztartást.</p>`, 'Megszüntetés', true)) return;
      await call('unshare', id); accessCache = null; break;
    }
    case 'copyLink': navigator.clipboard.writeText(new URL('../', location.href).href).then(() => toast('Link a vágólapon.')); return;
    case 'switchHh': DB = null; accessCache = null; showStart('household'); return;
    case 'signOut': Auth.signOut(); DB = null; showStart('login'); return;
    case 'exitDemo': localStorage.removeItem('hz-mode'); DB = null; showStart('login'); return;
    case 'reset': {
      if (!await modal('Minden adat törlése', '<p>Biztosan törölsz mindent ebből a háztartásból?</p>', 'Mindent törlök', true)) return;
      await call('replaceAll', makeDefaults()); await reload(); return;
    }
    default: return;
  }
  } catch (x) { render(); return; }
  render();
});
const BUSY_ACTS = ['advMatch', 'advCash', 'internalYes', 'internalAll', 'internalNo', 'fxRefresh', 'loadArc', 'addSettle', 'addManual', 'addAcct', 'addCat', 'addRule', 'reapply', 'doImport', 'addPerson', 'delTx'];
async function rememberTx(t) {
  const sh = t.sharedBy ? ` és közös lesz: ${t.sharedBy.map(pname).map(h).join(', ')}` : '';
  const m = await modal('Szabály készítése', `<p>Minden tétel, amelynek leírása tartalmazza ezt a szöveget, a(z) <b>${h(catName(t.category))}</b> kategóriát kapja${sh}. Rövidítheted is.</p><input type="text" value="${h(suggestKey(t.desc))}">`, 'Szabály mentése');
  if (!m || !m.trim()) return;
  const st = stamp(); S.rules.unshift({ id: uid(), match: m.trim(), category: t.category, shared_by: t.sharedBy ? [...t.sharedBy] : null, created_by: st.by, created_at: st.at, updated_by: st.by, updated_at: st.at });
  await call('saveColl', 'rules', S.rules);
  await runRules('Szabály elmentve.');
}
M.addEventListener('change', async e => {
  const el = e.target, id = el.dataset.id, act = el.dataset.act;
  if (ui.page === 'advPre' && el.closest('.preform')) return; // the pre-entry page keeps its state from input events
  if (el.id === 'reCat' && ui.ruleEd) { ui.ruleEd.category = el.value; return; }
  if (el.id === 'reAdv' && ui.ruleEd) { ui.ruleEd.adv = el.value; return; }
  if (el.id === 'rInlAdv') { ui.rInl = null; await ruleUpdate(el.dataset.id, { adv: el.value }); render(); return; }
  if (el.id === 'rInlCat') { ui.rInl = null; if (el.value) await ruleUpdate(el.dataset.id, { category: el.value }); render(); return; }
  if (el.id === 'rInlNote') { const v = el.value.trim(), r = S.rules.find(x => x.id === el.dataset.id); ui.rInl = null; if (r && v !== (r.note || '') && (v || r.category)) await ruleUpdate(r.id, { note: v }); if (r && v !== (r.note || '')) await runRules(); render(); return; }
  if (el.id === 'rInlMatch') { const v = el.value.trim(), r = S.rules.find(x => x.id === el.dataset.id); ui.rInl = null; if (v && r && v !== r.match) await ruleUpdate(r.id, { match: v }); render(); return; }
  if (el.id === 'ruleBy') { ui.ruleBy = el.value; render(); return; }
  if (el.id === 'ruleKind') { ui.ruleKind = el.value; render(); return; }
  if (el.id === 'impFile' && el.files[0]) { onFile(el.files[0]); return; }
  if (el.dataset.trip) { const w = el.dataset.w; await tripUpd(el.dataset.trip, x => { x[w] = el.value; if (w === 'from' && x.to && x.to < el.value) x.to = el.value; return x; }); render(); return; }
  if (act === 'tripPick') { if (!el.value) return; const n = el.dataset.n, u = el.value; await tripUpd(el.dataset.t, x => { x.paid = { ...(x.paid || {}), [norm(n)]: { tx: u, amount: +el.dataset.v } }; return x; }); offerAliasName(n, S.tx.find(x => x.id === u)); render(); return; }
  if (el.dataset.pf) { const P = ui; setPeriod(el.dataset.pf, el.dataset.w === 'from' ? el.value : P.from, el.dataset.w === 'to' ? el.value : P.to); render(); return; }
  if (el.dataset.f) { ui.txF[el.dataset.f] = el.value; ui.txF.page = 0; ui.keep.clear(); render(); return; }
  if (ui.imp && ui.imp.rows) {
    const I = ui.imp;
    if (el.id === 'mHr') { I.hr = +el.value; I.map = Parse.guessMap(I.rows[I.hr] || []); I.known = false; render(); return; }
    if (el.dataset.m) { I.map[el.dataset.m] = +el.value; if (el.dataset.m === 'curCol') I.map.curManual = true; render(); return; }
    if (el.id === 'mFlip') { I.map.flip = el.checked; render(); return; }
    if (el.id === 'mCur') { I.map.cur = el.value; render(); return; }
  }
  if (el.id === 'impAcct') { ui.impAcct = el.value; return; }
  const t = S.tx.find(x => x.id === id);
  switch (act) {
    case 'personAcct': case 'toggleAdmin': {
      if (S.role !== 'admin') return;
      const acc = accessCache || [];
      const touched = [];
      if (act === 'personAcct') {
        const x = person(id), old = acc.find(q => x.email && lc(q.emailAddress) === lc(x.email)), np = acc.find(q => q.id === el.value);
        S.people.forEach(y => { if (np && lc(y.email) === lc(np.emailAddress)) y.email = ''; });
        x.email = np ? np.emailAddress : '';
        await call('saveColl', 'people', S.people);
        if (old) touched.push(old); if (np) touched.push(np);
      } else { const p = acc.find(q => q.id === id); if (!p) return; await setAdmin(p.emailAddress, el.checked); touched.push(p); }
      // Drive access follows the role: people and admins can edit, everyone else can only view.
      for (const p of touched) {
        if (p.role === 'owner') continue;
        const isLinked = S.people.some(x => lc(x.email) === lc(p.emailAddress));
        const isAdmin = (S.settings.admins || []).map(lc).includes(lc(p.emailAddress));
        const drive = isLinked || isAdmin ? 'writer' : 'reader';
        if (p.role !== drive) { await call('setPermRole', p.id, drive); p.role = drive; }
      }
      toast('Mentve.'); render(); return;
    }
    case 'txSel': el.checked ? ui.txSel.add(id) : ui.txSel.delete(id); render(); return;
    case 'txSelPage': { const F = ui.txF, l = txList().slice(F.page * PAGE, (F.page + 1) * PAGE); l.forEach(x => el.checked ? ui.txSel.add(x.id) : ui.txSel.delete(x.id)); render(); return; }
    case 'tripItemCat': await tripUpd(el.dataset.t, x => { const it = x.items.find(i => i.id === el.dataset.i); if (it) it.cat = el.value; return x; }); toast('Kategória mentve.'); render(); return;
    case 'bulkCat': { const c = el.value; if (!c) return; await bulkApply(`Kategória: ${catName(c)}`, t => { if (t.amount >= 0) return null; const f = { category: c, catSrc: 'manual' }; if (c === IGNORE) Object.assign(f, { sharedBy: null, splitSrc: '' }); else if (t.splitSrc !== 'manual' && t.splitSrc !== 'rule') { const x = { ...t, category: c }; catDefault(x); f.sharedBy = x.sharedBy ?? null; f.splitSrc = x.splitSrc || ''; } return f; }); return; }
    case 'bulkPayer': { const p = el.value; if (!p) return; await bulkApply(`Fizette: ${pname(p)}`, t => t.payer === p ? null : { payer: p }); return; }
    case 'cat':
      t.category = el.value || null; t.catSrc = t.category ? 'manual' : ''; if (t.category === IGNORE) { t.sharedBy = null; t.splitSrc = ''; } else if (t.splitSrc !== 'manual' && t.splitSrc !== 'rule') catDefault(t);
      if (ui.txF.status !== 'all') ui.keep.add(t.id);
      await call('updateTx', t.id, { category: t.category, catSrc: t.catSrc, sharedBy: t.sharedBy, splitSrc: t.splitSrc || '' }); render();
      if (t.category && t.category !== IGNORE) {
        const k = suggestKey(t.desc), similar = k.length > 2 ? S.tx.filter(x => x !== t && x.amount < 0 && !x.category && lc(x.desc).includes(k)).length : 0;
        if (similar) toast(`Még ${similar} hasonló tétel vár besorolásra.`, { action: { label: 'Megjegyez szabályként', fn: async () => { await rememberTx(t); render(); } } });
      }
      return;
    case 'unitName': await saveUnits((S.settings.units || []).map(u => u.id === id ? { ...u, name: el.value.trim() } : u)); render(); return;
    case 'pname': person(id).name = el.value.trim() || '?'; await call('saveColl', 'people', S.people); return;
    case 'aremind': { if (!canEditAcct(acct(id))) return; const cur = (S.settings.noRemind || []).filter(x => x !== id); S.settings.noRemind = el.checked ? cur : [...cur, id]; await call('setSetting', 'noRemind', S.settings.noRemind); render(); return; }
    case 'aincoming': { if (!canEditAcct(acct(id))) return; const cur = (S.settings.noIncoming || []).filter(x => x !== id); S.settings.noIncoming = el.checked ? cur : [...cur, id]; await call('setSetting', 'noIncoming', S.settings.noIncoming); toast(el.checked ? 'A bejövő pénz ennél a számlánál újra látszik.' : 'A bejövő pénz ennél a számlánál rejtve marad.'); render(); return; }
    case 'aname': if (!canEditAcct(acct(id))) return; acct(id).name = el.value.trim() || 'Számla'; await call('saveColl', 'accounts', S.accounts); return;
    case 'aowner': acct(id).owner = el.value; S.tx.forEach(x => { if (x.accountId === id) x.payer = el.value; }); await call('setAccountOwner', id, el.value, S.accounts); return;
    case 'cname': cat(id).name = el.value.trim() || '?'; await call('saveColl', 'categories', S.categories); return;
    case 'cgroup': cat(id).grp = el.value.trim() || 'Egyéb'; await call('saveColl', 'categories', S.categories); return;
    case 'rmatch_': S.rules.find(r => r.id === id).match = el.value.trim(); await call('saveColl', 'rules', S.rules); return;
    case 'rcat': S.rules.find(r => r.id === id).category = el.value; await call('saveColl', 'rules', S.rules); return;
    case 'catmap': { const a = acct(ui.accSel); if (!canEditAcct(a)) return; a.catMap = { ...(a.catMap || {}), [id]: el.value }; await call('saveColl', 'accounts', S.accounts); return; }
    case 'prePick': if (!el.value) return; await preLink(el.dataset.a, el.value); render(); return;
    case 'advPick': if (!el.value) return; await advSet(el.dataset.a, el.dataset.i, { tx: el.value }); offerAlias(el.dataset.a, el.dataset.i, el.value); render(); return;
    case 'trSet': {
      if (S.role !== 'admin') return;
      const C = trCfg(), k = id;
      if (k === 'banks') C.banks = el.checked;
      else if (k === 'words') C.words = el.value.split('\n').map(x => x.trim()).filter(Boolean);
      else { const n = parseFloat(el.value); if (!(n >= 0)) { toast('Adj meg egy nem negatív számot.', true); el.value = C[k]; return; } C[k] = n; }
      S.settings.transfer = C; await call('setSetting', 'transfer', C);
      toast(`Mentve. Most ${transferCandidates().length} gyanús tétel van.`); return;
    }
    case 'rate': S.settings.rates = { ...rates(), [id]: parseFloat(el.value) || 0 }; await call('setSetting', 'rates', S.settings.rates); return;
  }
});
let qTimer;
M.addEventListener('input', e => {
  if (ui.page === 'advPre' && ui.preEd) {
    const x = e.target, E = ui.preEd, f = { peDesc: 'desc', peAmt: 'amount', peDate: 'date', pePayer: 'payer' }[x.id];
    if (f) E[f] = x.value; else if (x.dataset.pe !== undefined) E.items[+x.dataset.pe][x.dataset.pef] = x.value; else return;
    const sm = document.getElementById('peSum'); if (sm) sm.textContent = preSumTxt(); return;
  }
  if (e.target.id === 'reNote' && ui.ruleEd) { ui.ruleEd.note = e.target.value; return; }
  if (e.target.id === 'reMatch' && ui.ruleEd) { ui.ruleEd.match = e.target.value; clearTimeout(qTimer); qTimer = setTimeout(() => { const p = document.getElementById('rePrev'); if (p) p.innerHTML = rulePreview(); }, 200); return; }
  if (e.target.id === 'ruleQ') { clearTimeout(qTimer); qTimer = setTimeout(() => { ui.ruleQ = e.target.value; render(); const q = document.getElementById('ruleQ'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250); return; }
  if (e.target.id !== 'txQ') return;
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { ui.txF.q = e.target.value; ui.txF.page = 0; render(); const q = document.getElementById('txQ'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 300);
});

const HUF_BANKS = ['OTP', 'Erste'];
// One-time repair: earlier imports took OTP/Erste "Devizanem" as the amount's currency, although the amount is already in HUF.
// One-time repair: Wise exports give unsigned amounts, so with "a kiadás pozitív" a top-up ("Pénz hozzáadva" / "Money added") became spending.
async function repairTopups() {
  if (!S || S.role === 'viewer') return;
  const wise = new Set(S.accounts.filter(a => a.bank === 'Wise').map(a => a.id));
  const bad = S.tx.filter(t => wise.has(t.accountId) && t.amount < 0 && /^(pénz hozzáadva|money added|added money)$/i.test((t.bankCat || '').trim()));
  if (!bad.length) return;
  await fixSigns(bad.map(t => ({ id: t.id, amount: -t.amount })));
  toast(`${bad.length} Wise feltöltést („Pénz hozzáadva”) bejövő pénzre javítottam, eddig költésként szerepeltek.`);
  render();
}
async function repairCurrencies() {
  if (!S || S.role === 'viewer') return;
  const ids = new Set(S.accounts.filter(a => HUF_BANKS.includes(a.bank)).map(a => a.id));
  const bad = S.tx.filter(t => ids.has(t.accountId) && t.currency && t.currency !== 'HUF');
  if (!bad.length) return;
  bad.forEach(t => { t.currency = 'HUF'; });
  S.accounts.forEach(a => { if (ids.has(a.id) && a.mapping && a.mapping.map && !a.mapping.map.curManual) { a.mapping.map.curCol = -1; a.mapping.map.cur = 'HUF'; } });
  await call('updateTxMany', bad.map(t => ({ id: t.id, currency: 'HUF' })));
  await call('saveColl', 'accounts', S.accounts);
  toast(`${bad.length} OTP/Erste tétel összegét javítottam: ezek már eredetileg is forintban voltak.`);
  render();
}
async function reload(keepView) {
  const view = keepView && { catPath: ui.catPath, pplCat: ui.pplCat };
  S = await call('loadAll');
  S.settings = S.settings || {}; if (!S.settings.rates) S.settings.rates = { EUR: 390, USD: 360, GBP: 460, CHF: 410 };
  ui.imp = null; ui.keep.clear(); ui.catPath = []; ui.pplCat = null;
  if (ui.ppl) ui.ppl = ui.ppl.filter(person);
  document.getElementById('hhName').textContent = S.title || '';
  document.getElementById('hhSwitch').classList.toggle('off', !!S.demo);
  if (S.demo) document.getElementById('hhName').textContent = 'Próba mód';
  S.role = roleOf(S);
  document.body.classList.toggle('ro', S.role === 'viewer');
  document.body.classList.toggle('member', S.role === 'member');
  if ((S.role === 'viewer' && EDIT_PAGES.includes(ui.page)) || (S.role === 'member' && ADMIN_PAGES.includes(ui.page))) ui.page = 'overview';
  if (view) Object.assign(ui, view);
  document.getElementById('refreshBtn').hidden = !!S.demo;
  setSync('');
  render();
}
// Reload everything from the sheet (others may have imported or categorised meanwhile).
async function refresh() {
  if (!DB || !S) return;
  if (ui.imp && ui.imp.rows && !await modal('Frissítés', '<p>A félbehagyott importálás elvész. Folytatod?</p>', 'Frissítés')) return;
  const b = document.getElementById('refreshBtn'); b.disabled = true;
  try { accessCache = null; await reload(true); toast('Friss adatok betöltve a táblázatból.'); }
  catch (x) { /* call() already showed the error */ }
  finally { b.disabled = false; }
}
document.getElementById('refreshBtn').onclick = refresh;
// ---- keyboard: / search, ← → month, Enter/Space on chips, Esc closes the phone menu ----
document.addEventListener('keydown', e => {
  if (document.body.classList.contains('start') || !document.getElementById('modal').hidden) return;
  const tag = (e.target.tagName || '').toLowerCase(), typing = ['input', 'select', 'textarea'].includes(tag);
  if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && e.target.getAttribute('role') === 'button') { e.preventDefault(); e.target.click(); return; }
  if (e.target.id === 'rInlMatch' || e.target.id === 'rInlCat' || e.target.id === 'rInlNote') {
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); return; }
    if (e.key === 'Escape') { const r = S.rules.find(x => x.id === e.target.dataset.id); if (r && e.target.id === 'rInlMatch') e.target.value = r.match; if (r && e.target.id === 'rInlNote') e.target.value = r.note || ''; ui.rInl = null; render(); return; }
  }
  if (e.key === 'Escape') { document.body.classList.remove('menu'); if (typing) e.target.blur(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if ((e.key === 'n' || e.key === 'N') && S && S.canEdit !== false && document.getElementById('modal').hidden) { e.preventDefault(); quickMenu(); return; }
  if (e.key === '/') { const q = document.getElementById('txQ') || document.getElementById('ruleQ'); if (q) { e.preventDefault(); q.focus(); } return; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const b = document.querySelector(`.period [data-act=mstep][data-d="${h(e.key === 'ArrowLeft' ? -1 : 1)}"]`); if (b) { e.preventDefault(); b.click(); } }
});
// ---- drag & drop a bank statement anywhere on the import page ----
M.addEventListener('dragover', e => { const z = document.getElementById('dropZone'); if (!z) return; e.preventDefault(); z.classList.add('over'); });
M.addEventListener('dragleave', e => { const z = document.getElementById('dropZone'); if (z && !M.contains(e.relatedTarget)) z.classList.remove('over'); });
M.addEventListener('drop', e => { const z = document.getElementById('dropZone'); if (!z) return; e.preventDefault(); z.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) onFile(f); });

// ---------- start: sign in, choose household ----------
const EDIT_PAGES = ['advPre', 'trip', 'advances', 'tx', 'import', 'setPeople', 'setCats', 'accts'];
const ADMIN_PAGES = ['setPeople', 'setCats', 'welcome'];
const ADMIN_ACTS = ['trReset', 'closeYear', 'reopenYear', 'invite', 'unshare', 'reset', 'addPerson', 'delPerson', 'addCat', 'delCat', 'addRule', 'delRule', 'rshare', 'rInl', 'rUse', 'unitAdd', 'unitDel', 'unitToggle', 'cUseOpen', 'cUse', 'grpAdd', 'grpRename', 'grpMove', 'grpDel', 'ruleEdit', 'reSave', 'reShare'];
const lc = x => String(x || '').toLowerCase();
function roleOf(S) {
  if (S.canEdit === false) return 'viewer';
  if (S.demo || S.ownedByMe) return 'admin';
  return (S.settings.admins || []).map(lc).includes(lc(S.me && S.me.emailAddress)) ? 'admin' : 'member';
}
const EDIT_ACTS = ['preDel', 'peSave', 'peRemove', 'peAdd', 'peDel', 'peEven', 'peFriend', 'peGroup', 'advPreNew', 'advPreEdit', 'preLink', 'prePick', 'noteEdit', 'bulkRestore', 'txSel', 'txSelPage', 'txSelAll', 'bulkCat', 'bulkPayer', 'bulkShare', 'bulkShareP', 'bulkShareGo', 'bulkIgnore', 'bulkInternal', 'bulkFlip', 'remindOff', 'subsYes', 'subsNo', 'subsReset', 'tripNew', 'tripRename', 'tripHh', 'tripFriendAdd', 'tripGroup', 'tripFriendDel', 'tripAddTx', 'tripAddFriend', 'tripSplit', 'tripItemDel', 'tripItemCat', 'tripMatch', 'tripCash', 'tripUnpay', 'tripDel', 'tripPick', 'internalEdit', 'internalOff', 'aliasAdd', 'aliasDel', 'advOk', 'advNotOne', 'groupRename', 'groupDel', 'friendRename', 'friendHide', 'friendShow', 'advEdit', 'advMatch', 'advCash', 'advUnpay', 'reviewTransfers', 'internalYes', 'internalAll', 'internalNo', 'delImport', 'setHuf', 'fxRefresh', 'reviewUntagged', 'addSettle', 'delSettle', 'share', 'shareAll', 'remember', 'delTx', 'reapply', 'addManual', 'invite', 'unshare', 'reset'];
const configured = () => window.CONFIG && CONFIG.clientId && !/^IDE/.test(CONFIG.clientId);
function showStart(step) {
  document.body.classList.add('start');
  const main = document.getElementById('main');
  const demoBtn = `<p class="small mute" style="margin-top:22px">Csak körülnéznél? <a class="lnk" data-st="demo">Kipróbálom bejelentkezés nélkül</a> (az adatok csak ebben a böngészőben maradnak).</p>`;
  let body;
  if (!configured()) body = `<p>Az app Google-bejelentkezése még nincs beállítva, ezért most csak próba módban működik.</p><button class="b p" data-st="demo">Kipróbálom</button>`;
  else if (step === 'household' && localStorage.getItem('hz-invite')) body = `<div class="card"><h2>Meghívtak egy háztartásba</h2><p class="small mute">Kattints a gombra, majd a felugró ablakban válaszd ki a táblázatot (már ki van jelölve), és kattints a Kiválasztás gombra.</p><button class="b p" data-st="pickInvite" style="font-size:16px;padding:10px 18px">Háztartás megnyitása</button></div>
    <p class="small mute"><a class="lnk" data-st="skipInvite">Inkább saját háztartást hozok létre</a></p>`;
  else if (step === 'household') {
    body = `<div class="card"><h2>Háztartásaid</h2><div id="hhList"><p class="small mute">Betöltés…</p></div>
      <p class="small mute" style="margin:12px 0 0">Valaki megosztott veled egy háztartást, de nincs a listában? <a class="lnk" data-st="pick">Keresés a velem megosztottak között</a>. Elég egyszer kiválasztani, utána mindig itt lesz.</p></div>
    <div class="card"><h2>Új háztartás</h2><p class="small mute">Létrehoz egy új Google-táblázatot a Drive-odban.</p><div class="row"><input type="text" id="hhNew" value="Otthoni pénzügyek" style="flex:1;min-width:200px"><button class="b" data-st="create">Létrehozás</button></div></div>`;
    setTimeout(fillHouseholds, 0);
  }
  else body = `<p>Jelentkezz be a Google-fiókoddal. Az adatok a saját Google Drive-odban lesznek, egy táblázatban, amelyet te osztasz meg, akivel akarsz.</p>
    <button class="b p" data-st="signin" style="font-size:16px;padding:10px 18px">${localStorage.getItem('hz-signed') ? 'Folytatás Google-fiókkal' : 'Bejelentkezés Google-fiókkal'}</button>${demoBtn}`;
  const note = startMsg ? `<p class="note warn">${h(startMsg)}</p>` : ''; startMsg = '';
  main.innerHTML = `<div class="startbox"><div class="logo"><img src="../icon-192.png" alt=""><div><h1>Otthoni pénzügyek</h1><span>Ki mennyit költött, és kinek a kártyája jön.</span></div></div>${note}${/^\s*<div class="card"/.test(body) ? body : `<div class="card">${body}</div>`}<p id="stErr" class="note warn" hidden></p><p class="small mute foot" style="margin-top:30px"><a href="../adatvedelem.html">Adatvédelem / Privacy policy</a></p></div>`;
}
async function fillHouseholds() {
  const el = document.getElementById('hhList'); if (!el) return;
  try {
    const list = await SheetStore.list();
    const cur = localStorage.getItem('hz-sheet');
    el.innerHTML = list.length ? `<table>${list.map(f => `<tr class="click" data-st="open" data-id="${h(f.id)}"><td><b>${h(f.name)}</b><div class="small mute">${f.ownedByMe ? 'saját' : 'megosztotta: ' + h(((f.owners || [])[0] || {}).displayName || '')}</div></td><td class="n">${f.id === cur ? '<span class="small pos">most ez van megnyitva</span>' : '<span class="lnk">Megnyitás</span>'}</td></tr>`).join('')}</table>`
      : '<p class="small mute">Még nincs háztartásod. Hozz létre egyet lent, vagy keresd meg, amit megosztottak veled.</p>';
  } catch (x) { el.innerHTML = `<p class="warn small">Nem sikerült lekérni a listát: ${h(x.message || x)}</p>`; }
}
document.getElementById('main').addEventListener('click', async e => {
  const b = e.target.closest('[data-st]'); if (!b) return;
  const err = m => { const el = document.getElementById('stErr'); if (el) { el.hidden = false; el.textContent = m; } };
  try {
    switch (b.dataset.st) {
      case 'demo': localStorage.setItem('hz-mode', 'demo'); DB = new DemoStore(); await enter(); break;
      case 'signin': {
        if (!Auth.ready()) { err('A Google-bejelentkezés nem töltődött be. Ellenőrizd az internetkapcsolatot, és frissítsd az oldalt.'); return; }
        await Auth.signIn(localStorage.getItem('hz-signed') ? '' : 'consent');
        const id = localStorage.getItem('hz-invite') ? null : localStorage.getItem('hz-sheet');
        if (id) { DB = new SheetStore(id); await enter(); } else showStart('household');
        break;
      }
      case 'create': {
        b.disabled = true; b.textContent = 'Létrehozás…';
        const st = await SheetStore.create(document.getElementById('hhNew').value.trim() || 'Otthoni pénzügyek');
        localStorage.setItem('hz-sheet', st.id); DB = st; await enter(); break;
      }
      case 'skipInvite': localStorage.removeItem('hz-invite'); showStart('household'); return;
      case 'pickInvite': {
        const id = await pickSheet(localStorage.getItem('hz-invite')); if (!id) return;
        DB = new SheetStore(id); await enter(); localStorage.setItem('hz-sheet', id); localStorage.removeItem('hz-invite'); break;
      }
      case 'open': DB = new SheetStore(b.dataset.id); await enter(); localStorage.setItem('hz-sheet', b.dataset.id); break;
      case 'pick': {
        const id = await pickSheet(); if (!id) return;
        DB = new SheetStore(id); await enter(); localStorage.setItem('hz-sheet', id); break;
      }
    }
  } catch (x) {
    if (b.dataset.st === 'create') { b.disabled = false; b.textContent = 'Létrehozás'; }
    if (['pick', 'signin', 'open', 'pickInvite'].includes(b.dataset.st) && DB) { await openFailed(x); return; }
    DB = null; document.body.classList.add('start');
    if (!document.getElementById('stErr')) showStart(Auth.valid() ? 'household' : 'login');
    err('Hiba: ' + (x.message || x));
  }
});
async function enter() {
  document.body.classList.remove('start');
  document.getElementById('main').innerHTML = '<div class="loading"><i></i><span>Háztartás betöltése…</span></div>';
  opening = true;
  try { await reload(); } finally { opening = false; }
  if (S.me && S.me.emailAddress) localStorage.setItem('hz-email', S.me.emailAddress);
  if (DB && DB.tag && !S.demo) DB.tag();
  repairCurrencies().catch(() => {}); repairTopups().catch(() => {});
  updateFx().catch(() => {});
  if (!ui._init) { [ui.from, ui.to] = presetRange('thisM'); ui._init = 1; }
  if (!S.tx.length && !S.accounts.length) ui.page = 'overview';
  if (S.role === 'admin' && !obDone() && !S.tx.length) ui.page = 'welcome';
  render();
}
document.getElementById('hhSwitch').onclick = () => { if (!DB || !S || S.demo) return; document.body.classList.remove('menu'); DB = null; accessCache = null; showStart('household'); };
document.getElementById('fab').onclick = () => { if (S && S.canEdit !== false) quickMenu(); };
document.getElementById('side').addEventListener('click', e => { if (e.target.closest('[data-page]')) document.body.classList.remove('menu'); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
(async () => {
  const inv = new URLSearchParams(location.search).get('h');
  if (inv && /^[\w-]{20,}$/.test(inv)) { localStorage.setItem('hz-invite', inv); localStorage.removeItem('hz-mode'); history.replaceState(null, '', location.pathname); }
  if (localStorage.getItem('hz-mode') === 'demo') { DB = new DemoStore(); await enter(); }
  else if (!localStorage.getItem('hz-invite') && localStorage.getItem('hz-sheet') && Auth.restore()) {
    // still signed in from earlier (token not expired): open the household straight away
    try { DB = new SheetStore(localStorage.getItem('hz-sheet')); await enter(); }
    catch (e) { if (e.needAuth) { DB = null; showStart('login'); } else await openFailed(e); }
  }
  else showStart('login');
})();
// Tapping outside the phone menu closes it.
document.addEventListener('click', e => { if (document.body.classList.contains('menu') && !e.target.closest('#side') && !e.target.closest('#menuBtn')) document.body.classList.remove('menu'); });
