# Otthoni pénzügyek – web app (v3)

Static web app (no server). Data is stored in a Google Sheet in each household's own Google Drive
(Sheets API with the `drive.file` scope: the app only sees sheets it created or that the user picked).
Works on phone and desktop, installable as a PWA. Demo mode stores data in the browser only.

Site layout: the landing page is `index.html` at the root (styles, images and the sample household in `site/`), the guide is `utmutato/`, and the app lives in `app/`.
Shared at the root: `fonts/`, the icons and `adatvedelem.html` (the privacy policy URL given to Google). `bemutato/` only redirects to the root, `sw.js` at the root only removes the service worker the app had there before the move, and invite links to the root (`?h=`) are forwarded to `app/`.

App files (in `app/`): `index.html`, `style.css`, `app.js` (UI), `store.js` (Google sign-in, Sheets storage, demo store),
`parse.js` (bank CSV/Excel import), `defaults.js` (Hungarian categories and rules), `config.js` (Google IDs), `sw.js`.

Design (v59): "családi pénzkönyv" look (spruce, sage paper, brass accent; Familjen Grotesk for headings and money figures, system font for text). Kimutatások is one menu item with tabs; phones get a bottom bar and an "Új tétel" button that opens cash entry, split bill or import (keyboard shortcut: N on desktop).

Name and logo (v61): "Otthoni pénzügyek" (short name "Otthoni pénz" under the phone icon). The mark is a brass coin with a spruce roof and door; it is inline SVG in the app and on the landing page, `favicon.svg` at the root, and the PNG icons are full-bleed maskable versions.

Szabályok filters (v73): duplicates (same text), rules with no matching item, rules that always lose to one higher in the list, and who created them.

## Bemutató és útmutató

The root `index.html` is the landing page (what the app is, privacy, questions) and `utmutato/` the user guide; both use `site/site.css` and the shared fonts. "Kipróbálom mintaadatokkal" stores an invented household (`site/minta.js`, `makeSample()`) as the app's demo data and opens the app in demo mode; someone's own demo data is never overwritten. Screenshots in `site/img/` come from that sample household: `python3 test/site_screens.py` (see the comment at its top).

## One-time setup
1. Host these files on HTTPS (e.g. GitHub Pages).
2. Google Cloud project: enable Google Sheets API and Google Picker API; OAuth consent screen (External,
   scope `.../auth/drive.file`, publish to production); OAuth client ID (Web) with the site's origin as an
   authorized JavaScript origin; an API key restricted to the Picker API and the site's URL.
3. Put the client ID, API key and project number into `app/config.js`. The API key's website restriction must allow the app's path too (for example `https://<user>.github.io/<repo>/*`).

Tests: `bash test/run_all.sh` runs every browser test against a fake Google backend with Playwright, using only the fake bank files in `test/fixtures/`. Each test prints `ok`/`FAIL` lines and exits non-zero on failure. Set `CHROME=/path/to/chrome` to use an installed Chrome, `TEST_OUT` for the screenshot folder.

GitHub Actions (`.github/workflows/test-and-deploy.yml`) runs them on every push and pull request, and publishes to GitHub Pages only when they pass. For this, set Settings → Pages → Build and deployment → Source to **GitHub Actions**.

## Megelőlegezések (advances)

Expenses paid for friends are stored in `settings.advances`; repayments are matched by name or amount within 60 days.
Friends can have other spellings (`settings.friendAliases`, keyed by the accent- and case-free name) so that
bank lines written differently still match.

## Éves összefoglaló, import reminder

The year page compares a year with the previous one by topic and category (the running year with the same part of last year).
Áttekintés and the period picker warn when an account's items end before the chosen period; `settings.noRemind` holds accounts with the warning off. Transactions can carry an own description (`note`); rules and duplicate checks use the bank text, and search finds either one. Rules can also set the own description (`rules.note`, `tx.noteSrc`: rule or manual; manual is never replaced). Split bills can be recorded before the statement (`advance.pre`, `tx` empty) and linked to the matching expense later by date and amount. Baráti elszámolások has three tabs (`ui.advTab`: sum, bills, trips); Összesítés lists open amounts per friend across bills and programmes, all time.

## Lezárt évek (archívum)
A tulajdonos a Háztartás és megosztás oldalon lezárhat egy régi évet: a tételei egy új „<háztartás> – <év> archívum” táblázatba kerülnek a Drive-jában (ugyanazokkal megosztva), a fő táblázatban havi összesítés marad, így a kimutatások és az egyenlegek nem változnak. A tételek csak ellenőrzés után kerülnek ki a fő táblázatból, és az év újranyitható. Teszt: `python3 test/archive_test.py` (csak kitalált adatokkal).
