"use strict";
// Bank's own transaction categories (e.g. OTP "Tranzakció kategória") -> app categories, used when no rule matches.
// Empty string = leave for review (e.g. transfers can be anything).
const DEFAULT_BANKCAT_MAP = {
  'Bevásárlás': 'groc', 'Élelmiszer': 'groc', 'Vendéglátás': 'eatout', 'Szórakozás': 'fun', 'Egészség, szépség': 'health',
  'Otthon': 'supplies', 'Közlekedés': 'transport', 'Utazás': 'travel', 'Ruházat': 'shop', 'Rezsi': 'util', 'Közüzem': 'util',
  'Telekommunikáció': 'phone', 'Előfizetések': 'subs', 'Utalás': '', 'Készpénzfelvétel': '',
};
// Starting data for a new household

// Starting data for a new database: people, Hungarian categories and merchant rules.
const D_IGNORE = 'ignore';
let n = 0;
const rid = () => 'r' + (++n).toString(36) + Math.random().toString(36).slice(2, 6);

function makeDefaults() {
  const people = [['p1', 'Én'], ['p2', 'Párom'], ['p3', '3. személy'], ['p4', '4. személy']].map(([id, name]) => ({ id, name }));
  const categories = [
    ['util', 'Közművek', 'Otthon'], ['homecost', 'Lakásfenntartás (biztosítás, adó, díjak)', 'Otthon'],
    ['repair', 'Javítás, karbantartás', 'Otthon'], ['supplies', 'Háztartási cikkek', 'Otthon'], ['furn', 'Bútor, gépek', 'Otthon'],
    ['groc', 'Élelmiszer', 'Étel'], ['eatout', 'Étterem, rendelés', 'Étel'],
    ['fun', 'Szórakozás, hobbi', 'Extrák'], ['shop', 'Ruha, vásárlás', 'Extrák'], ['travel', 'Utazás', 'Extrák'],
    ['gift', 'Ajándék', 'Extrák'], ['subs', 'Előfizetések', 'Extrák'],
    ['health', 'Egészség, gyógyszer', 'Személyes'], ['transport', 'Közlekedés, autó', 'Személyes'], ['phone', 'Telefon, internet', 'Személyes'],
    ['other', 'Egyéb', 'Egyéb'], [D_IGNORE, 'Kihagyva (átvezetés, megtakarítás, saját számla)', 'Kihagyva'],
  ].map(([id, name, grp]) => ({ id, name, grp }));
  const all = people.map(p => p.id);
  const rules = [];
  const add = (category, shared, ...words) => words.forEach(match => rules.push({ id: rid(), match, category, shared_by: shared, created_by: 'default' }));
  add('util', all, 'mvm', 'elmű', 'elmu', 'főgáz', 'fogaz', 'díjnet', 'dijnet', 'vízművek', 'vizmuvek', 'fcsm', 'fővárosi csatorna', 'mohu', 'fkf', 'nkm', 'e.on', 'eon ');
  add('phone', null, 'telekom', 'vodafone', 'one hungary', 'yettel', 'digi ');
  add('groc', null, 'lidl', 'aldi', 'spar', 'tesco', 'auchan', 'penny', 'cba', 'coop', 'príma', 'prima ');
  add('supplies', null, 'rossmann', 'dm drogerie', 'müller', 'muller');
  add('eatout', null, 'wolt', 'foodora', 'mcdonald', 'burger king', 'kfc');
  add('repair', null, 'obi ', 'praktiker', 'bauhaus', 'diego');
  add('furn', null, 'ikea', 'mediamarkt', 'media markt', 'euronics');
  add('transport', null, 'mol ', 'omv', 'shell', 'bkk', 'máv', 'mav-start', 'bolt.eu', 'uber');
  add('subs', null, 'netflix', 'spotify', 'hbo', 'disney', 'youtube', 'google one', 'apple.com');
  add('health', null, 'patika', 'gyógyszertár', 'gyogyszertar', 'benu');
  return {
    people, accounts: [], categories, rules, settlements: [], tx: [],
    settings: { rates: { EUR: 390, USD: 360, GBP: 460, CHF: 410 }, bankCatMap: { ...DEFAULT_BANKCAT_MAP }, admins: [] },
  };
}
