# Year archive test: reuses the fake Google of fake_google_test.py. Fake data only.
import os, json, sys
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'fake_google_test.py')).read()
exec(src.split('with sync_playwright() as p:')[0])
with sync_playwright() as p:
    b=launch(p)
    ctx=b.new_context(viewport={'width':1300,'height':900}, locale='hu-HU')
    ctx.route('https://accounts.google.com/**',lambda r,q:r.fulfill(status=200,body='',content_type='text/javascript'))
    ctx.route('https://sheets.googleapis.com/**',handle)
    ctx.route('https://www.googleapis.com/drive/**',drive)
    ctx.route('https://api.frankfurter.dev/**',fx)
    ctx.route('**/config.js',lambda r,q:r.fulfill(status=200,content_type='text/javascript',body="window.CONFIG={clientId:'test.apps.googleusercontent.com',apiKey:'k',appId:'1'};"))
    ctx.add_init_script(GOOGLE_STUB)
    pg=ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:m.type=='error' and errs.append(m.text))
    pg.goto('http://127.0.0.1:8899/app/'); pg.wait_for_timeout(400)
    pg.click('[data-st=signin]'); pg.wait_for_timeout(300); pg.click('[data-st=create]'); pg.wait_for_timeout(800)
    PERMS.setdefault('SS1',[{'id':'own','emailAddress':'owner@example.com','displayName':'Tulaj','role':'owner','type':'user'}]).append({'id':'x1','emailAddress':'csalad@example.com','role':'writer','type':'user'})
    tx=SHEETS['SS1']['tabs']['Tranzakciók']
    rows=[['a1','2025-03-04','p1','acc','LIDL',-10000,'HUF','groc','p1,p2,p3,p4','','',''],
          ['a2','2025-03-20','p2','acc','LIDL',-6000,'HUF','groc','p1,p2,p3,p4','','',''],
          ['a3','2025-03-21','p2','acc','Mozi',-4000,'HUF','fun','','','',''],
          ['a4','2025-07-02','p3','acc','MVM',-30000,'HUF','util','p1,p2,p3,p4','','',''],
          ['a5','2025-07-09','p1','acc','Netflix',-12,'EUR','fun','p1,p2','','',''],
          ['a6','2025-08-01','p1','acc','Fizetés',500000,'HUF','','','','',''],
          ['a7','2025-08-02','p1','acc','Törölt',-999,'HUF','groc','','','1',''],
          ['b1','2026-02-01','p4','acc','Gyógyszer',-5000,'HUF','health','p4','','','']]
    tx.extend(rows)
    pg.reload(); pg.wait_for_timeout(300); signin_if(pg); pg.wait_for_timeout(900)
    snap="JSON.stringify({net:balances('','').net, y25:Math.round(sum(S.tx.filter(t=>counted(t)&&t.date.startsWith('2025')))), mar:Math.round(sum(S.tx.filter(t=>counted(t)&&t.date.startsWith('2025-03')&&t.category==='groc'),t=>portion(t,'p2'))), n:S.tx.length})"
    before=json.loads(pg.evaluate(snap)); print('before:',before)
    pg.click('[data-page=setData]'); pg.wait_for_timeout(300)
    pg.click('[data-act=closeYear]'); pg.wait_for_timeout(300)
    pg.screenshot(path=T+'arc-confirm.png')
    pg.fill('#modal input[type=text]','2025'); pg.click('#mYes'); pg.wait_for_timeout(2000)
    print('modal after close:', pg.locator('#modal').is_visible(), '| toast:', pg.inner_text('#toast'))
    arc=[k for k,v in SHEETS.items() if v.get('tag',{}).get('appProperties',{}).get('app','').endswith('archivum')]
    print('archive sheets:', [(k,SHEETS[k]['title']) for k in arc])
    print('archive tx ids:', [r[0] for r in SHEETS[arc[0]]['tabs']['Tranzakciók'][1:] if r])
    print('archive perms:', [(x['emailAddress'],x['role']) for x in PERMS.get(arc[0],[])])
    print('main tx:', [(r[0][:8],r[1],r[3],r[4]) for r in tx[1:] if r])
    after=json.loads(pg.evaluate(snap)); print('after:',after)
    print('SAME net:', all(abs(before['net'][k]-after['net'][k])<0.01 for k in before['net']), 'SAME year total:', before['y25']==after['y25'], 'SAME mar part:', before['mar']==after['mar'])
    check(all(abs(before['net'][k]-after['net'][k])<0.01 for k in before['net']) and before['y25']==after['y25'] and before['mar']==after['mar'], 'closing a year keeps balances and totals unchanged')
    pg.screenshot(path=T+'arc-setdata.png',full_page=True)
    # tx page hides summaries
    pg.click('[data-page=tx]'); pg.click('[data-act=preset][data-p=all]'); pg.wait_for_timeout(300)
    print('tx page shows summary rows:', pg.locator('main tr',has_text='összesítve').count())
    # report drill-down loads the archive
    pg.evaluate("delete ARC['2025'];ui.from='2025-03-01';ui.to='2025-03-31';ui.catPath=['Étel','groc'];go('categories')"); pg.wait_for_timeout(300)
    print('drill before load:', pg.inner_text('main table').replace('\n',' | ')[:200])
    pg.click('[data-act=loadArc]'); pg.wait_for_timeout(600)
    print('drill after load:', pg.inner_text('main table').replace('\n',' | ')[:200])
    pg.screenshot(path=T+'arc-drill.png',full_page=True)
    # import guard
    print('guard:', pg.evaluate("archiveOf('2025')&&archiveOf('2026')===undefined"))
    check(pg.evaluate("!!archiveOf('2025')"), 'year 2025 is archived')
    # household list hides archive
    pg.evaluate("document.getElementById('hhSwitch').click()"); pg.wait_for_timeout(600)
    print('household list:', pg.inner_text('#hhList').replace('\n',' | '))
    pg.click('tr[data-st=open] >> nth=0'); pg.wait_for_timeout(800)
    # reopen
    pg.click('[data-page=setData]'); pg.wait_for_timeout(300)
    pg.click('[data-act=reopenYear]'); pg.click('#mYes'); pg.wait_for_timeout(1500)
    print('toast:', pg.inner_text('#toast'))
    print('main tx after reopen:', sorted(r[0][:8] for r in tx[1:] if r))
    ro=json.loads(pg.evaluate(snap)); print('SAME after reopen:', ro==before or (all(abs(before['net'][k]-ro['net'][k])<0.01 for k in before['net']) and ro['y25']==before['y25']))
    check(all(abs(before['net'][k]-ro['net'][k])<0.01 for k in before['net']) and ro['y25']==before['y25'], 'reopening a year restores the same numbers')
    pg.evaluate("localStorage.setItem('hz-tok', JSON.stringify({token:'TOKEN',exp:Date.now()-1000}))"); pg.reload(); pg.wait_for_timeout(500)
    print('expired token -> button:', pg.inner_text('[data-st=signin]'))
    pg.click('[data-st=signin]'); pg.wait_for_timeout(900); print('one click opens household:', pg.inner_text('#hhName'))
    SHEETS['SS1']['trashed']=True; pg.reload(); pg.wait_for_timeout(900)
    print('trashed ->', pg.inner_text('main')[:260].replace('\n',' | '))
    check('már nem érhető el' in pg.inner_text('main'), 'trashed sheet shows a clear message')
    pg.screenshot(path=T+'gone.png')
    SHEETS['SS1']['trashed']=False; pg.evaluate("localStorage.setItem('hz-sheet','SS1')")
    del SHEETS['SS1']; pg.reload(); pg.wait_for_timeout(900)
    print('deleted ->', pg.inner_text('main')[:200].replace('\n',' | '), '| remembered:', pg.evaluate("localStorage.getItem('hz-sheet')"))
    errs[:]=[e for e in errs if '404' not in e]
    finish(errs)
