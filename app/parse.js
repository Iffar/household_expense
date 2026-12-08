"use strict";
// Reading bank exports (CSV / Excel) – everything happens on this computer.
const Parse = (() => {
  const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

  function date(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return ymd(new Date(v.getTime() + 120000));
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      const d = XLSX.SSF.parse_date_code(v);
      return d.y + '-' + String(d.m).padStart(2, '0') + '-' + String(d.d).padStart(2, '0');
    }
    const s = String(v).trim(); let m;
    if ((m = s.match(/(\d{4})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})/))) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
    if ((m = s.match(/(\d{1,2})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{4})/))) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    return null;
  }

  function amount(v) {
    if (typeof v === 'number') return v;
    if (v == null) return null;
    let s = String(v).replace(/[\s  ]/g, '');
    let neg = /^\(.*\)$/.test(s) || (/-$/.test(s) && !/^-/.test(s));
    s = s.replace(/[^\d,.\-]/g, '');
    if (s.startsWith('-')) neg = true;
    s = s.replace(/-/g, '');
    if (!/\d/.test(s)) return null;
    const hasC = s.includes(','), hasD = s.includes('.');
    if (hasC && hasD) {
      const dec = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
      s = s.split(dec === ',' ? '.' : ',').join('').replace(dec, '.');
    } else if (hasC) {
      s = (s.split(',').length === 2 && /,\d{1,2}$/.test(s)) ? s.replace(',', '.') : s.replace(/,/g, '');
    } else if (hasD) {
      if (s.split('.').length > 2 || /\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
    }
    const n = parseFloat(s);
    if (isNaN(n)) return null;
    return neg ? -n : n;
  }

  async function rows(file) {
    const buf = await file.arrayBuffer();
    let wb;
    if (/\.(csv|txt)$/i.test(file.name)) {
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { text = new TextDecoder('windows-1250').decode(buf); }
      text = text.replace(/^﻿/, '');
      const head = text.split(/\r?\n/).slice(0, 15).join('\n');
      const FS = [';', '\t', ','].map(c => [c, head.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
      wb = XLSX.read(text, { type: 'string', raw: true, FS });
    } else {
      wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true });
    }
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }).filter(r => r.some(c => String(c).trim() !== ''));
  }

  function headerRow(rs) {
    let best = 0, score = -1;
    rs.slice(0, 25).forEach((r, i) => {
      const sc = r.filter(c => typeof c === 'string' && c.trim() && !/^[\d\s.,\-:\/]+$/.test(c)).length;
      if (sc > score) { score = sc; best = i; }
    });
    return best;
  }

  function guessMap(hdr) {
    const f = re => hdr.findIndex(x => re.test(String(x).toLowerCase()));
    // The day of the purchase (tranzakció időpontja) comes first; the booking date is only the fallback when it is empty.
    const first = (...res) => { for (const re of res) { const i = f(re); if (i >= 0) return i; } return -1; };
    const date = first(/tranzakció időpont|tranzakció dátum/, /könyvelés dátum|completed date|^date|dátum|date|értéknap|started|created on|létrehoz/);
    let date2 = first(/könyvelés dátum/, /értéknap|tranzakció dátum|időpont|started date|completed date/);
    if (date2 === date) date2 = hdr.findIndex((x, i) => i !== date && /dátum|date|időpont|értéknap/i.test(String(x)));
    const amount = f(/^összeg|^amount|összeg|amount|terhelés/);
    const d1 = f(/közlemény|leírás|description|megnevezés|merchant|payee|kereskedő/);
    let d2 = f(/partner|ellenoldali név|ellenoldal neve|kedvezményezett|counterparty|név$|name/);
    if (d2 === d1) d2 = -1;
    const cur = f(/deviza|currency|pénznem/);
    const debit = f(/terhelés|debit|money out|kiadás/), credit = f(/jóváírás|credit|money in|bevétel/);
    const bankCat = f(/kategória|category/);
    // Wise and some other exports give unsigned amounts with a separate direction column (IN / OUT / NEUTRAL).
    const dirCol = f(/^(direction|irány|irany)$/);
    const base = { date, date2, amount: -1, debit: -1, credit: -1, flip: false, desc1: d1, desc2: d2, curCol: cur, cur: 'HUF', bankCat, dirCol };
    if (debit >= 0 && credit >= 0 && debit !== credit) return { ...base, mode: 'split', debit, credit };
    return { ...base, mode: 'single', amount };
  }

  return { date, amount, rows, headerRow, guessMap, ymd };
})();
