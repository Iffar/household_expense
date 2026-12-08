# First-run guide, quick cash entry and help page. Reuses the fake Google of fake_google_test.py. Fake data only.
import os, sys
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'fake_google_test.py')).read()
exec(src.split('with sync_playwright() as p:')[0])
with sync_playwright() as p:
    b=launch(p)
    for mobile in (False, True):
        SHEETS.clear()
        ctx=b.new_context(viewport={'width':390,'height':844} if mobile else {'width':1300,'height':900}, locale='hu-HU', is_mobile=mobile, has_touch=mobile)
        ctx.route('https://accounts.google.com/**',lambda r,q:r.fulfill(status=200,body='',content_type='text/javascript'))
        ctx.route('https://sheets.googleapis.com/**',handle); ctx.route('https://www.googleapis.com/drive/**',drive); ctx.route('https://api.frankfurter.dev/**',fx)
        ctx.route('**/config.js',lambda r,q:r.fulfill(status=200,content_type='text/javascript',body="window.CONFIG={clientId:'test.apps.googleusercontent.com',apiKey:'k',appId:'1'};"))
        ctx.add_init_script(GOOGLE_STUB)
        pg=ctx.new_page(); errs=[]
        pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:m.type=='error' and errs.append(m.text))
        pg.goto('http://127.0.0.1:8899/app/'); pg.wait_for_timeout(400)
        pg.click('[data-st=signin]'); pg.wait_for_timeout(300); pg.click('[data-st=create]'); pg.wait_for_timeout(900)
        M='m-' if mobile else 'w-'
        check(pg.locator('main ol.wiz').count()==1, f'{M}new household opens the first-run guide')
        if not mobile:
            # step 1: people
            pid=pg.evaluate('S.people[0].id')
            pg.fill(f'main input[data-act=pname][data-id="{pid}"]','Teszt Anna'); pg.keyboard.press('Tab'); pg.wait_for_timeout(300)
            check(pg.evaluate('S.people[0].name')=='Teszt Anna', 'guide: renaming a person saves')
            pg.screenshot(path=T+'wiz-1.png')
            pg.click('main [data-act=wizStep][data-d="1"]'); pg.wait_for_timeout(300)
            # step 2: cards
            pg.fill('#naName','Anna OTP'); pg.click('main [data-act=addAcct]'); pg.wait_for_timeout(400)
            check(pg.evaluate('S.accounts.length')==1 and pg.locator('main ol.wiz').count()==1, 'guide: adding a card keeps you in the guide')
            pg.screenshot(path=T+'wiz-2.png')
            pg.click('main [data-act=wizStep][data-d="1"]'); pg.wait_for_timeout(300)
            # resumable: reload and land on the same step
            pg.reload(); pg.wait_for_timeout(400); signin_if(pg); pg.wait_for_timeout(800)
            check('Töltsd be az első kivonatot' in pg.inner_text('main'), 'guide: resumes at the same step after reload')
            pg.click('main [data-act=wizImport]'); pg.wait_for_timeout(300)
            pg.select_option('#impAcct', index=0); pg.set_input_files('#impFile', FIX+'otp.csv'); pg.wait_for_timeout(500)
            pg.click('[data-act=doImport]'); pg.wait_for_timeout(700)
            pg.click('[data-page=welcome]'); pg.wait_for_timeout(300)
            check('tétel már bent van' in pg.inner_text('main'), 'guide: shows the imported items')
            pg.click('main [data-act=wizStep][data-d="1"]'); pg.wait_for_timeout(300); pg.screenshot(path=T+'wiz-4.png')
            pg.click('main [data-act=wizFinish]'); pg.wait_for_timeout(400)
            check(pg.evaluate('obDone()') and pg.locator('#wizNav').is_hidden(), 'guide: finishing hides it from the menu')
            # quick cash: everyone
            n0=pg.evaluate('S.tx.length')
            pg.click('#fab'); pg.wait_for_timeout(200); pg.click('#modal [data-q=cash]'); pg.wait_for_timeout(200)
            pg.fill('#qcAmt','2 500'); pg.select_option('#qcCat','groc'); pg.click('#qcUse [data-u=all]'); pg.fill('#qcDesc','piac')
            pg.screenshot(path=T+'qcash.png'); pg.click('#mYes'); pg.wait_for_timeout(500)
            t=pg.evaluate('JSON.stringify(S.tx[S.tx.length-1])')
            check(pg.evaluate('S.tx.length')==n0+1 and '"amount":-2500' in t and '"splitSrc":"manual"' in t and 'piac' in t, 'quick cash saves an everyone-shared cash item')
            check('2500' in str([r for r in SHEETS['SS1']['tabs']['Tranzakciók'] if r and r[4]=='piac']) , 'quick cash item is written to the sheet')
            pg.click('#toast button'); pg.wait_for_timeout(400)
            check(pg.evaluate('S.tx.length')==n0, 'quick cash undo removes it')
            # help links
            pg.click('[data-page=setCats]'); pg.wait_for_timeout(300); pg.click('[data-act=catTab][data-v=rules]'); pg.wait_for_timeout(200)
            pg.click('main h1 .helpq'); pg.wait_for_timeout(400)
            check(pg.locator('#modal .helppop').is_visible() and 'Szabályok' in pg.inner_text('#modal'), 'the ? opens that part of the help in a popup')
            check(pg.locator('#modal a[href^="../utmutato/#besorolas"]').count()==1 and pg.locator('#mNo').count()==0, 'popup links to the matching part of the guide, one button')
            check(pg.locator('#side a[href="../utmutato/"]').count()==1 and pg.locator('[data-page=help]').count()==0, 'menu: Útmutató instead of Súgó')
            pg.screenshot(path=T+'help.png'); pg.click('#mYes'); pg.wait_for_timeout(300)
            pg.click('[data-page=setData]'); pg.wait_for_timeout(300); pg.click('main [data-act=wizReopen]'); pg.wait_for_timeout(300)
            check(pg.locator('main ol.wiz').count()==1, 'guide can be reopened from Általános')
        else:
            pg.click('main [data-act=wizSkip]'); pg.wait_for_timeout(400)
            check(pg.evaluate('obDone()'), 'mobile: guide can be skipped')
            check(pg.locator('#fab').is_visible(), 'mobile: + button is visible')
            pg.click('#fab'); pg.wait_for_timeout(200); pg.click('#modal [data-q=cash]'); pg.wait_for_timeout(200); pg.fill('#qcAmt','1200'); pg.click('#qcUse [data-u=p2]')
            pg.screenshot(path=T+'m-qcash.png'); pg.click('#mYes'); pg.wait_for_timeout(500)
            t=pg.evaluate('S.tx[S.tx.length-1]')
            check(t['amount']==-1200 and t['sharedBy']==['p2'], 'mobile: quick cash for one other person')
        finish(errs) if mobile else None
        if not mobile:
            bad=[e for e in errs]; check(not bad, 'desktop: no page errors %s'%bad)
        ctx.close()
