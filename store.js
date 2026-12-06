"use strict";
/* Data storage: a Google Sheet in the user's own Drive (or a local demo store).
   The app only gets access to sheets it created or that the user picked (drive.file scope). */

const SCOPES = 'https://www.googleapis.com/auth/drive.file';
const SAPI = 'https://sheets.googleapis.com/v4/spreadsheets';
const DAPI = 'https://www.googleapis.com/drive/v3/files';
const APP_TAG = 'haztartasi-kiadasok';
const ARCHIVE_TAG = 'haztartasi-kiadasok-archivum';

// Tabs in the spreadsheet. Column headers are Hungarian so the sheet is readable by people too.
const TABS = {
  tx: { tab: 'Tranzakciók', cols: [['id', 'Azonosító'], ['date', 'Dátum'], ['payer', 'Fizette'], ['accountId', 'Számla'], ['desc', 'Leírás'], ['amount', 'Összeg'], ['currency', 'Pénznem'], ['category', 'Kategória'], ['sharedBy', 'Közös ezekkel'], ['manual', 'Kézi'], ['deleted', 'Törölve'], ['bankCat', 'Bank kategória'], ['huf', 'Forintban (rögzített árfolyamon)'], ['imp', 'Import'], ['splitSrc', 'Szétosztás forrása'], ['catSrc', 'Kategória forrása'], ['pair', 'Belső átutalás párja'], ['note', 'Saját leírás'], ['noteSrc', 'Leírás forrása']] },
  people: { tab: 'Személyek', cols: [['id', 'Azonosító'], ['name', 'Név'], ['email', 'Google-fiók']] },
  accounts: { tab: 'Számlák', cols: [['id', 'Azonosító'], ['name', 'Név'], ['bank', 'Bank'], ['owner', 'Tulajdonos'], ['mapping', 'Oszlopbeállítás (JSON)'], ['catMap', 'Banki kategóriák (JSON)']] },
  categories: { tab: 'Kategóriák', cols: [['id', 'Azonosító'], ['name', 'Név'], ['grp', 'Csoport'], ['use', 'Ki használja (alapérték)']] },
  rules: { tab: 'Szabályok', cols: [['id', 'Azonosító'], ['match', 'A leírás tartalmazza'], ['category', 'Kategória'], ['shared_by', 'Közös ezekkel'], ['created_by', 'Létrehozta'], ['created_at', 'Létrehozva'], ['updated_by', 'Utoljára módosította'], ['updated_at', 'Módosítva'], ['adv', 'Megelőlegezés'], ['note', 'Saját leírás']] },
  settlements: { tab: 'Átutalások', cols: [['id', 'Azonosító'], ['date', 'Dátum'], ['from_id', 'Fizette'], ['to_id', 'Kapta'], ['amount', 'Összeg']] },
  settings: { tab: 'Beállítások', cols: [['key', 'Kulcs'], ['value', 'Érték (JSON)']] },
};
const LIST_FIELDS = ['sharedBy', 'shared_by', 'use'];
const JSON_FIELDS = ['mapping', 'value', 'catMap'];

function toRow(kind, o) {
  return TABS[kind].cols.map(([k]) => {
    const v = o[k];
    if (LIST_FIELDS.includes(k)) return v && v.length ? v.join(',') : '';
    if (JSON_FIELDS.includes(k)) return v == null ? '' : JSON.stringify(v);
    if (typeof v === 'boolean') return v ? 1 : '';
    return v ?? '';
  });
}
function fromRow(kind, r) {
  const o = {};
  TABS[kind].cols.forEach(([k], i) => {
    let v = r[i]; if (v === undefined) v = '';
    if (LIST_FIELDS.includes(k)) v = v === '' ? null : String(v).split(',').map(s => s.trim()).filter(Boolean);
    else if (JSON_FIELDS.includes(k)) { try { v = v === '' ? null : JSON.parse(v); } catch (e) { v = null; } }
    else if (k === 'amount') v = typeof v === 'number' ? v : (parseFloat(v) || 0);
    else if (k === 'huf') v = v === '' || v == null ? null : (typeof v === 'number' ? v : (parseFloat(v) || null));
    else if (k === 'manual' || k === 'deleted') v = !!v && v !== '0';
    else if (k === 'category') v = v === '' ? null : String(v);
    else v = String(v);
    o[k] = v;
  });
  return o;
}
const colLetter = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const lastCol = kind => colLetter(TABS[kind].cols.length - 1);
const q = s => `'${s.replace(/'/g, "''")}'`;

// ---------------- Google sign-in ----------------
// The access token (valid for about an hour) is kept in this browser's storage, so a page reload does not ask for sign-in again.
const Auth = {
  token: null, exp: 0, client: null,
  restore() {
    try { const t = JSON.parse(localStorage.getItem('hz-tok') || 'null'); if (t && t.exp > Date.now() + 60000) { this.token = t.token; this.exp = t.exp; } } catch (e) {}
    return this.valid();
  },
  ready() { return !!(window.google && google.accounts && google.accounts.oauth2); },
  init() {
    if (this.client) return;
    this.client = google.accounts.oauth2.initTokenClient({ client_id: CONFIG.clientId, scope: SCOPES, callback: () => {} });
  },
  // Must be called from a click (opens Google's sign-in popup)
  signIn(prompt = '') {
    this.init();
    return new Promise((res, rej) => {
      this.client.callback = r => {
        if (r.error) return rej(new Error(r.error_description || r.error));
        this.token = r.access_token; this.exp = Date.now() + (r.expires_in - 120) * 1000;
        localStorage.setItem('hz-signed', '1');
        localStorage.setItem('hz-tok', JSON.stringify({ token: this.token, exp: this.exp }));
        res(this.token);
      };
      this.client.error_callback = e => rej(new Error(e.message || e.type || 'A bejelentkezés megszakadt.'));
      const hint = localStorage.getItem('hz-email');
      this.client.requestAccessToken(hint && prompt !== 'consent' ? { prompt, login_hint: hint } : { prompt });
    });
  },
  valid() { return this.token && Date.now() < this.exp; },
  signOut() {
    if (this.token && this.ready()) google.accounts.oauth2.revoke(this.token, () => {});
    this.token = null; this.exp = 0; ['hz-signed', 'hz-sheet', 'hz-tok', 'hz-email'].forEach(k => localStorage.removeItem(k));
  },
};
class NeedAuth extends Error { constructor() { super('A Google-bejelentkezés lejárt.'); this.needAuth = true; } }

async function gfetch(url, opts = {}) {
  if (!Auth.valid()) throw new NeedAuth();
  const r = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + Auth.token, 'Content-Type': 'application/json' } });
  if (r.status === 401) { Auth.token = null; localStorage.removeItem('hz-tok'); throw new NeedAuth(); }
  if (!r.ok) {
    let msg = r.status + '';
    try { const j = await r.json(); msg = (j.error && j.error.message) || msg; } catch (e) {}
    if (r.status === 403) msg = 'Nincs jogosultságod ehhez a táblázathoz (lehet, hogy csak megtekintésre osztották meg). ' + msg;
    if (r.status === 404) msg = 'A táblázat nem található. ' + msg;
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return r.status === 204 ? null : r.json();
}

// ---------------- Picker (choose an existing household sheet) ----------------
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Nem sikerült betölteni: ' + src)); document.head.appendChild(s); });
}
async function pickSheet(fileId) {
  if (!window.gapi) await loadScript('https://apis.google.com/js/api.js');
  await new Promise(r => gapi.load('picker', r));
  return new Promise(res => {
    let view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setMode(google.picker.DocsViewMode.LIST);
    if (fileId && view.setFileIds) view = view.setFileIds(fileId); else view = view.setOwnedByMe(false).setLabel('Megosztva velem');
    const picker = new google.picker.PickerBuilder()
      .addView(view).addView(new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setLabel('Összes táblázat'))
      .setOAuthToken(Auth.token).setDeveloperKey(CONFIG.apiKey).setAppId(CONFIG.appId)
      .setLocale('hu').setTitle('Válaszd ki a háztartás táblázatát')
      .setCallback(d => {
        if (d.action === google.picker.Action.PICKED) res(d.docs[0].id);
        else if (d.action === google.picker.Action.CANCEL) res(null);
      }).build();
    picker.setVisible(true);
  });
}

// ---------------- Sheet store ----------------
class SheetStore {
  constructor(id) { this.id = id; this.rowOf = {}; this.txCache = {}; this.meta = {}; }

  static async create(title, data, appTag = APP_TAG) {
    const d = data || makeDefaults();
    const body = {
      properties: { title, locale: 'hu_HU' },
      sheets: Object.keys(TABS).map((k, i) => ({ properties: { sheetId: i + 1, title: TABS[k].tab, index: i, gridProperties: { frozenRowCount: 1 } } })),
      developerMetadata: [{ metadataKey: APP_TAG, metadataValue: '1', location: { spreadsheet: true }, visibility: 'DOCUMENT' }],
    };
    let ss;
    try { ss = await gfetch(SAPI, { method: 'POST', body: JSON.stringify(body) }); }
    catch (e) { delete body.developerMetadata; ss = await gfetch(SAPI, { method: 'POST', body: JSON.stringify(body) }); }
    const st = new SheetStore(ss.spreadsheetId);
    await st._writeAll(d);
    await st.tag(appTag);
    return st;
  }

  async loadAll() {
    const kinds = Object.keys(TABS);
    const qs = kinds.map(k => 'ranges=' + encodeURIComponent(`${q(TABS[k].tab)}!A2:${lastCol(k)}`)).join('&');
    const [res, meta, caps] = await Promise.all([
      gfetch(`${SAPI}/${this.id}/values:batchGet?${qs}&valueRenderOption=UNFORMATTED_VALUE`),
      gfetch(`${SAPI}/${this.id}?fields=properties.title,spreadsheetUrl`),
      gfetch(`${DAPI}/${this.id}?fields=ownedByMe,trashed,capabilities(canEdit,canShare)&supportsAllDrives=true`).catch(e => { if (e.needAuth || e.status === 404) throw e; return { ownedByMe: false, capabilities: { canEdit: true, canShare: true } }; }),
    ]);
    if (!SheetStore.me) SheetStore.me = await gfetch(`https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)`).then(r => r.user).catch(() => ({}));
    this.meta = { title: meta.properties.title, url: meta.spreadsheetUrl };
    const out = { settings: {} };
    kinds.forEach((k, i) => {
      const rows = res.valueRanges[i].values || [];
      if (k === 'tx') {
        this.rowOf = {}; this.txCache = {};
        out.tx = [];
        rows.forEach((r, j) => {
          const t = fromRow('tx', r); if (!t.id) return;
          this.rowOf[t.id] = j + 2; this.txCache[t.id] = t;
          if (!t.deleted) out.tx.push(t);
        });
      } else if (k === 'settings') {
        rows.map(r => fromRow(k, r)).forEach(s => { if (s.key) out.settings[s.key] = s.value; });
      } else out[k] = rows.map(r => fromRow(k, r)).filter(o => o.id);
    });
    if (caps && caps.trashed) { const e = new Error('A táblázat a Drive kukájában van.'); e.status = 410; throw e; }
    if (!out.people) throw new Error('Ez a táblázat nem háztartás-táblázat.');
    out.title = this.meta.title; out.url = this.meta.url;
    const c = (caps && caps.capabilities) || {};
    out.canEdit = c.canEdit !== false; out.canShare = c.canShare !== false;
    out.ownedByMe = !!caps.ownedByMe; out.me = SheetStore.me || {};
    if (out.canEdit) gfetch(`${SAPI}/${this.id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: Object.keys(TABS).map(k => ({ range: `${q(TABS[k].tab)}!A1`, values: [TABS[k].cols.map(c => c[1])] })) }) }).catch(() => {});
    this.settings = out.settings;
    return out;
  }

  async _refreshRows() {
    const r = await gfetch(`${SAPI}/${this.id}/values/${encodeURIComponent(q(TABS.tx.tab) + '!A2:A')}?valueRenderOption=UNFORMATTED_VALUE`);
    this.rowOf = {};
    (r.values || []).forEach((v, j) => { if (v[0]) this.rowOf[v[0]] = j + 2; });
  }
  async _writeRows(kind, list) {
    const range = `${q(TABS[kind].tab)}!A2:${lastCol(kind)}`;
    await gfetch(`${SAPI}/${this.id}/values/${encodeURIComponent(range)}:clear`, { method: 'POST', body: '{}' });
    if (list.length) await gfetch(`${SAPI}/${this.id}/values/${encodeURIComponent(q(TABS[kind].tab) + '!A2')}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values: list.map(o => toRow(kind, o)) }) });
  }
  async _writeAll(d) {
    const data = Object.keys(TABS).map(k => ({ range: `${q(TABS[k].tab)}!A1`, values: [TABS[k].cols.map(c => c[1])] }));
    await gfetch(`${SAPI}/${this.id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data }) });
    const settings = Object.entries(d.settings || {}).map(([key, value]) => ({ key, value }));
    for (const k of ['people', 'accounts', 'categories', 'rules', 'settlements']) await this._writeRows(k, d[k] || []);
    await this._writeRows('settings', settings);
    await this._writeRows('tx', d.tx || []);
    this.settings = { ...(d.settings || {}) };
  }

  saveColl(name, list) { return this._writeRows(name, list); }
  async addTx(list) {
    if (!list.length) return;
    const r = await gfetch(`${SAPI}/${this.id}/values/${encodeURIComponent(q(TABS.tx.tab) + '!A1')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      { method: 'POST', body: JSON.stringify({ values: list.map(t => toRow('tx', t)) }) });
    const m = /![A-Z]+(\d+)/.exec(r.updates.updatedRange);
    list.forEach((t, i) => { this.txCache[t.id] = { ...t }; if (m) this.rowOf[t.id] = +m[1] + i; });
  }
  async updateTxMany(changes) {
    if (!changes.length) return;
    await this._refreshRows();
    const data = [];
    for (const c of changes) {
      const t = Object.assign(this.txCache[c.id] || {}, c);
      this.txCache[c.id] = t;
      const row = this.rowOf[c.id]; if (!row) continue;
      data.push({ range: `${q(TABS.tx.tab)}!A${row}:${lastCol('tx')}${row}`, values: [toRow('tx', t)] });
    }
    if (data.length) await gfetch(`${SAPI}/${this.id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data }) });
  }
  updateTx(id, f) { return this.updateTxMany([{ id, ...f }]); }
  deleteTx(id) { return this.updateTxMany([{ id, deleted: true }]); }
  async setAccountOwner(id, owner, accounts) {
    await this.saveColl('accounts', accounts);
    await this.updateTxMany(Object.values(this.txCache).filter(t => t.accountId === id && !t.deleted).map(t => ({ id: t.id, payer: owner })));
  }
  async deleteAccount(id, accounts) {
    await this.saveColl('accounts', accounts);
    await this.updateTxMany(Object.values(this.txCache).filter(t => t.accountId === id && !t.deleted).map(t => ({ id: t.id, deleted: true })));
  }
  async deleteCategory(id, categories, rules) {
    await this.saveColl('categories', categories);
    await this.saveColl('rules', rules);
    await this.updateTxMany(Object.values(this.txCache).filter(t => t.category === id && !t.deleted).map(t => ({ id: t.id, category: null })));
  }
  async setSetting(key, value) {
    this.settings = { ...(this.settings || {}), [key]: value };
    await this._writeRows('settings', Object.entries(this.settings).map(([key, value]) => ({ key, value })));
  }
  replaceAll(d) { return this._writeAll(d); }

  // Households this user can open with the app: the ones they created, and shared ones they opened once.
  static async list() {
    const q = encodeURIComponent("mimeType='application/vnd.google-apps.spreadsheet' and trashed=false");
    const r = await gfetch(`${DAPI}?q=${q}&orderBy=name&pageSize=100&fields=files(id,name,ownedByMe,owners(displayName,emailAddress),appProperties)&supportsAllDrives=true&includeItemsFromAllDrives=true`);
    return (r.files || []).filter(f => !f.appProperties || ![ 'other', ARCHIVE_TAG].includes(f.appProperties.app));
  }
  async tag(app = APP_TAG) { // marks the sheet as a household (or a year archive) of this app
    try { await gfetch(`${DAPI}/${this.id}?supportsAllDrives=true`, { method: 'PATCH', body: JSON.stringify({ appProperties: { app } }) }); } catch (e) {}
  }

  // ---- year archive ----
  // Every transaction row of this sheet, including soft-deleted ones, read fresh from Google.
  async allTx() { return SheetStore.txOf(this.id, true); }
  static async txOf(id, withDeleted) {
    const r = await gfetch(`${SAPI}/${id}/values/${encodeURIComponent(q(TABS.tx.tab) + '!A2:' + lastCol('tx'))}?valueRenderOption=UNFORMATTED_VALUE`);
    return (r.values || []).map(x => fromRow('tx', x)).filter(t => t.id && (withDeleted || !t.deleted));
  }
  async createArchive(title, data) {
    const st = await SheetStore.create(title, data, ARCHIVE_TAG);
    const meta = await gfetch(`${SAPI}/${st.id}?fields=spreadsheetUrl`);
    return { id: st.id, url: meta.spreadsheetUrl };
  }
  loadArchiveTx(id) { return SheetStore.txOf(id, false); }
  // Gives everyone who has this household the same access to the archive. Returns the addresses that failed.
  async shareLike(fileId) {
    const failed = [];
    for (const p of await this.listAccess()) {
      if (p.role === 'owner' || !p.emailAddress) continue;
      try { await gfetch(`${DAPI}/${fileId}/permissions?sendNotificationEmail=false&supportsAllDrives=true`, { method: 'POST', body: JSON.stringify({ type: 'user', role: p.role === 'writer' ? 'writer' : 'reader', emailAddress: p.emailAddress }) }); }
      catch (e) { if (e.needAuth) throw e; failed.push(p.emailAddress); }
    }
    return failed;
  }
  // Replaces the transaction tab without a moment where rows are missing: write the new list over the top, then clear what is left below.
  async rewriteTx(list) {
    if (list.length) await gfetch(`${SAPI}/${this.id}/values/${encodeURIComponent(q(TABS.tx.tab) + '!A2')}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values: list.map(t => toRow('tx', t)) }) });
    await gfetch(`${SAPI}/${this.id}/values/${encodeURIComponent(`${q(TABS.tx.tab)}!A${list.length + 2}:${lastCol('tx')}`)}:clear`, { method: 'POST', body: '{}' });
    this.txCache = {}; list.forEach(t => { this.txCache[t.id] = { ...t }; });
    await this._refreshRows();
  }

  // ---- sharing (Drive permissions on this sheet) ----
  async listAccess() {
    const r = await gfetch(`${DAPI}/${this.id}/permissions?fields=permissions(id,emailAddress,displayName,role,type)&supportsAllDrives=true`);
    return (r.permissions || []).filter(p => p.type === 'user');
  }
  // Gives access without Google's own (plain-text) e-mail; the app then helps write a proper invite.
  // Google insists on its own e-mail for addresses without a Google account: then it is sent, with the message.
  async share(email, role, message) {
    const body = JSON.stringify({ type: 'user', role, emailAddress: email });
    try { await gfetch(`${DAPI}/${this.id}/permissions?sendNotificationEmail=false&supportsAllDrives=true`, { method: 'POST', body }); return { googleMail: false }; }
    catch (e) {
      if (e.needAuth) throw e;
      await gfetch(`${DAPI}/${this.id}/permissions?sendNotificationEmail=true&emailMessage=${encodeURIComponent(message)}&supportsAllDrives=true`, { method: 'POST', body });
      return { googleMail: true };
    }
  }
  setPermRole(permId, role) { return gfetch(`${DAPI}/${this.id}/permissions/${encodeURIComponent(permId)}?supportsAllDrives=true`, { method: 'PATCH', body: JSON.stringify({ role }) }); }
  unshare(permId) { return gfetch(`${DAPI}/${this.id}/permissions/${encodeURIComponent(permId)}?supportsAllDrives=true`, { method: 'DELETE' }); }
}

// ---------------- Demo store (in this browser only, for trying the app) ----------------
class DemoStore {
  constructor() { this.key = 'hz-demo'; this.d = JSON.parse(localStorage.getItem(this.key) || 'null') || makeDefaults(); this.d.tx = this.d.tx || []; }
  _save() { localStorage.setItem(this.key, JSON.stringify(this.d)); }
  async loadAll() { return { ...JSON.parse(JSON.stringify(this.d)), tx: this.d.tx.filter(t => !t.deleted), title: 'Próba háztartás', url: null, demo: true, canEdit: true, canShare: false, ownedByMe: true, me: {} }; }
  async saveColl(name, list) { this.d[name] = JSON.parse(JSON.stringify(list)); this._save(); }
  async addTx(list) { this.d.tx.push(...JSON.parse(JSON.stringify(list))); this._save(); }
  async updateTxMany(ch) { ch.forEach(c => { const t = this.d.tx.find(x => x.id === c.id); if (t) Object.assign(t, c); }); this._save(); }
  updateTx(id, f) { return this.updateTxMany([{ id, ...f }]); }
  deleteTx(id) { return this.updateTxMany([{ id, deleted: true }]); }
  async setAccountOwner(id, owner, accounts) { this.d.accounts = accounts; this.d.tx.forEach(t => { if (t.accountId === id) t.payer = owner; }); this._save(); }
  async deleteAccount(id, accounts) { this.d.accounts = accounts; this.d.tx.forEach(t => { if (t.accountId === id) t.deleted = true; }); this._save(); }
  async deleteCategory(id, categories, rules) { this.d.categories = categories; this.d.rules = rules; this.d.tx.forEach(t => { if (t.category === id) t.category = null; }); this._save(); }
  async setSetting(k, v) { this.d.settings = { ...(this.d.settings || {}), [k]: v }; this._save(); }
  async replaceAll(d) { this.d = JSON.parse(JSON.stringify(d)); this.d.tx = this.d.tx || []; this._save(); }
  async allTx() { return JSON.parse(JSON.stringify(this.d.tx)); }
  async createArchive(title, data) { const id = 'demo-arc-' + Date.now(); localStorage.setItem('hz-' + id, JSON.stringify(data)); return { id, url: null }; }
  async loadArchiveTx(id) { const d = JSON.parse(localStorage.getItem('hz-' + id) || 'null'); if (!d) throw new Error('Az archívum nem található ebben a böngészőben.'); return d.tx.filter(t => !t.deleted); }
  async shareLike() { return []; }
  async rewriteTx(list) { this.d.tx = JSON.parse(JSON.stringify(list)); this._save(); }
}
