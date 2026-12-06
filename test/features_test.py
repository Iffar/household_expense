# Internal transfers, duplicate import warning, utilities spikes, recurring items. Fake data only.
import os, json, datetime
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'fake_google_test.py')).read()
exec(src.split('with sync_playwright() as p:')[0])
def mago(n,day):
    d=datetime.date.today().replace(day=1)
    y,m=d.year,d.month-n
    while m<=0: m+=12; y-=1
    return '%d-%02d-%02d'%(y,m,day)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':1300,'height':900}, locale='hu-HU')
    ctx.route('https://accounts.google.com/**',lambda r,q:r.fulfill(status=200,body='',content_type='text/javascript'))
    ctx.route('https://sheets.googleapis.com/**',handle); ctx.route('https://www.googleapis.com/drive/**',drive); ctx.route('https://api.frankfurter.dev/**',fx)
    ctx.route('**/config.js',lambda r,q:r.fulfill(status=200,content_type='text/javascript',body="window.CONFIG={clientId:'test.apps.googleusercontent.com',apiKey:'k',appId:'1'};"))
    ctx.add_init_script(GOOGLE_STUB)
    pg=ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:m.type=='error' and errs.append(m.text))
    pg.goto('http://127.0.0.1:8899/'); pg.wait_for_timeout(400)
    pg.click('[data-st=signin]'); pg.wait_for_timeout(300); pg.click('[data-st=create]'); pg.wait_for_timeout(800)
    T_=SHEETS['SS1']['tabs']
    T_['Számlák'].extend([['otp','Én OTP','OTP','p1','',''],['rev','Én Revolut','Revolut','p1','','']])
    rows=[]; i=0
    def add(d,acc,payer,desc,amt,cat,sh=''):
        global i; i+=1; rows.append(['t%d'%i,d,payer,acc,desc,amt,'HUF',cat,sh,'','','','',''])
    for n in range(0,12):
        add(mago(n,5),'otp','p1','NETFLIX.COM',-4990,'subs')
        add(mago(n,10),'otp','p1','MVM Next áramszámla',-(30000 if n==1 else 12000+n*100),'util','p1,p2,p3,p4')
        for w in (3,10,17,24): add(mago(n,w),'otp','p1','LIDL Budapest',-(8000+w*137+n*51),'groc','p1,p2,p3,p4')
    for n in (1,4,7,10): add(mago(n,15),'otp','p1','Allianz biztosítás',-25000,'homecost','p1,p2,p3,p4')
    add(mago(0,2),'otp','p1','Átutalás Revolut',-50000,'')
    rows.append(['in1',mago(0,2),'p1','rev','Top-up from OTP',50000,'HUF','','','','','','',''])
    add(mago(0,3),'otp','p1','Átvezetés saját számlára',-20000,'')
    T_['Tranzakciók'].extend(rows)
    pg.reload(); pg.wait_for_timeout(1000)
    pg.click('[data-page=regular]'); pg.wait_for_timeout(400)
    print('regular page:', pg.inner_text('main')[:900].replace('\n',' | '))
    pg.screenshot(path=T+'regular.png',full_page=True)
    pg.click('[data-page=overview]'); pg.wait_for_timeout(300)
    print('overview spike note:', pg.locator('main .note.warn').all_inner_texts())
    pg.click('[data-page=tx]'); pg.wait_for_timeout(300)
    print('transfer note:', pg.locator('main .note.sun').all_inner_texts())
    pg.click('main .note.sun [data-act=txStatus]'); pg.wait_for_timeout(300)
    print('candidates:', pg.inner_text('main table').replace('\n',' | ')[:500])
    pg.screenshot(path=T+'transfers.png',full_page=True)
    pg.click('[data-act=internalNo] >> nth=1'); pg.wait_for_timeout(400)
    pg.click('[data-act=internalYes] >> nth=0'); pg.wait_for_timeout(400)
    print('after marking:', [ (r[0],r[7]) for r in T_['Tranzakciók'] if r and r[0] in ('t%d'%(i-1),'t%d'%i)], '| notInternal:', [r for r in T_['Beállítások'] if r and r[0]=='notInternal'])
    # duplicate import: import otp.csv twice, then into wrong account
    pg.click('[data-page=import]'); pg.wait_for_timeout(300); pg.select_option('#impAcct','otp'); pg.set_input_files('#impFile',T+'otp.csv'); pg.wait_for_timeout(500)
    pg.click('[data-act=doImport]'); pg.wait_for_timeout(600)
    pg.select_option('#impAcct','otp'); pg.set_input_files('#impFile',T+'otp.csv'); pg.wait_for_timeout(500)
    print('same again:', pg.locator('main .note').all_inner_texts()[:3])
    pg.click('[data-act=cancelImport]'); pg.wait_for_timeout(300)
    pg.select_option('#impAcct','rev'); pg.set_input_files('#impFile',T+'otp.csv'); pg.wait_for_timeout(500)
    print('wrong account:', [x for x in pg.locator('main .note').all_inner_texts() if 'Rossz' in x])
    pg.screenshot(path=T+'dup.png',full_page=True)
    print('ERRS', errs)
