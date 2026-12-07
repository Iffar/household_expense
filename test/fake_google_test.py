import json, re, threading, http.server, functools, urllib.parse, sys
from playwright.sync_api import sync_playwright
import os
WEB=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Fake bank files live in test/fixtures; screenshots go to TEST_OUT (not committed).
FIX=os.environ.get('TEST_FILES', os.path.join(os.path.dirname(os.path.abspath(__file__)),'fixtures')+'/')
T=os.environ.get('TEST_OUT','./test-files/'); os.makedirs(T, exist_ok=True)
CHROME=os.environ.get('CHROME')
def launch(p): return p.chromium.launch(args=['--no-sandbox'], **({'executable_path':CHROME} if CHROME else {}))
FAILS=[]
def check(cond, msg):
    print(('ok    ' if cond else 'FAIL  ')+msg)
    if not cond: FAILS.append(msg)
def finish(errs, allow=()):
    bad=[e for e in errs if not any(a in e for a in allow)]
    check(not bad, 'no unexpected page errors %s'%bad)
    if FAILS: print('\nFAILED (%d):'%len(FAILS)); [print('  -',f) for f in FAILS]; sys.exit(1)
    print('\nALL CHECKS PASSED')
class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(self,*a,**k): super().__init__(*a,directory=WEB,**k)
    def log_message(self,*a): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8899),Q); threading.Thread(target=srv.serve_forever,daemon=True).start()

# ---- fake Google Sheets ----
SHEETS={}; calls=[]
def prange(r):
    r=urllib.parse.unquote(r)
    m=re.match(r"^'((?:[^']|'')+)'!([A-Z]+)(\d+)(?::([A-Z]+)(\d*))?$",r)
    assert m, r
    return m.group(1).replace("''","'"), int(m.group(3)), (int(m.group(5)) if m.group(5) else None)
def handle(route, request):
    u=urllib.parse.urlparse(request.url); path=u.path; qs=urllib.parse.parse_qs(u.query); body=json.loads(request.post_data) if request.post_data else None
    calls.append((request.method,path))
    if request.headers.get('authorization')!='Bearer TOKEN': return route.fulfill(status=401,body='{}')
    def ok(o): route.fulfill(status=200,content_type='application/json',body=json.dumps(o))
    m=re.match(r'^/v4/spreadsheets/?$',path)
    if m and request.method=='POST':
        sid='SS%d'%(len(SHEETS)+1); SHEETS[sid]={'title':body['properties']['title'],'tabs':{s['properties']['title']:[] for s in body['sheets']}}
        return ok({'spreadsheetId':sid})
    m=re.match(r'^/v4/spreadsheets/([^/]+?)(/values.*|:?.*)?$',path)
    sid=path.split('/')[3].split(':')[0]; rest=path[len('/v4/spreadsheets/'+sid):]
    S=SHEETS.get(sid)
    if not S: return route.fulfill(status=404,body='{"error":{"message":"not found"}}')
    tabs=S['tabs']
    def write(tab,row,values):
        rows=tabs[tab]
        for i,v in enumerate(values):
            idx=row-1+i
            while len(rows)<=idx: rows.append([])
            rows[idx]=list(v)
    def read(tab,start,end):
        rows=tabs[tab][start-1:(end if end else None)]
        while rows and not rows[-1]: rows=rows[:-1]
        return rows
    if rest=='' and request.method=='GET': return ok({'properties':{'title':S['title']},'spreadsheetUrl':'https://docs.google.com/spreadsheets/d/'+sid})
    if rest=='/values:batchUpdate':
        for d in body['data']:
            tab,r,_=prange(d['range']); write(tab,r,d['values'])
        return ok({})
    if rest.startswith('/values:batchGet'):
        out=[]
        for r in qs['ranges']:
            tab,s,e=prange(r); out.append({'values':read(tab,s,e)})
        return ok({'valueRanges':out})
    m=re.match(r'^/values/(.+?)(:clear|:append)?$',rest)
    rng=m.group(1); op=m.group(2); tab,s,e=prange(rng)
    if op==':clear':
        rows=tabs[tab]
        for i in range(s-1,len(rows)): rows[i]=[]
        return ok({})
    if op==':append':
        rows=tabs[tab]; n=len(rows)
        while n>0 and not rows[n-1]: n-=1
        start=n+1; write(tab,start,body['values'])
        return ok({'updates':{'updatedRange':"'%s'!A%d:K%d"%(tab,start,start+len(body['values'])-1)}})
    if request.method=='PUT': write(tab,s,body['values']); return ok({})
    if request.method=='GET':
        whole=not re.search(r'!A\d+:A\d*$',urllib.parse.unquote(rng))
        return ok({'values':[(list(r) if whole else [r[0]]) if r else [] for r in read(tab,s,e)]})
    raise Exception('unhandled '+request.method+' '+path)

PERMS={}; VIEWER=[False]; OWNED=[True]; ME=['owner@example.com']
def drive(route, request):
    u=urllib.parse.urlparse(request.url); parts=u.path.split('/')
    if parts[-1]=='about':
        return route.fulfill(status=200,content_type='application/json',body=json.dumps({'user':{'emailAddress':ME[0],'displayName':'Teszt'}}))
    if len(parts)==4:  # files.list
        files=[{'id':k,'name':v['title'],'ownedByMe':True,'owners':[{'displayName':'Én'}],**({'appProperties':v['tag']['appProperties']} if 'tag' in v else {})} for k,v in SHEETS.items()]
        return route.fulfill(status=200,content_type='application/json',body=json.dumps({'files':files}))
    fid=parts[4]
    if len(parts)==5 and request.method=='GET':
        if fid not in SHEETS: return route.fulfill(status=404,content_type='application/json',body='{"error":{"message":"File not found"}}')
        return route.fulfill(status=200,content_type='application/json',body=json.dumps({'ownedByMe':OWNED[0],'trashed':SHEETS[fid].get('trashed',False),'capabilities':{'canEdit':not VIEWER[0],'canShare':not VIEWER[0]}}))
    if len(parts)==5:  # PATCH tag
        SHEETS[fid]['tag']=json.loads(request.post_data); return route.fulfill(status=200,content_type='application/json',body='{}')
    L=PERMS.setdefault(fid,[{'id':'own','emailAddress':'owner@example.com','displayName':'Tulaj','role':'owner','type':'user'}])
    if request.method=='GET': return route.fulfill(status=200,content_type='application/json',body=json.dumps({'permissions':L}))
    if request.method=='POST':
        b=json.loads(request.post_data); q=urllib.parse.parse_qs(u.query)
        assert q['sendNotificationEmail']==['false'], q
        L.append({'id':'p%d'%len(L),'emailAddress':b['emailAddress'],'role':b['role'],'type':'user'}); return route.fulfill(status=200,content_type='application/json',body='{}')
    if request.method=='PATCH':
        for x in L:
            if x['id']==parts[6]: x['role']=json.loads(request.post_data)['role']
        return route.fulfill(status=200,content_type='application/json',body='{}')
    if request.method=='DELETE':
        PERMS[fid]=[x for x in L if x['id']!=parts[6]]; return route.fulfill(status=204,body='')
FXCALLS=[]; FXSHIFT=[0]; FXFAIL=[False]
def fx(route, request):
    FXCALLS.append(request.url)
    if FXFAIL[0]: return route.fulfill(status=503,body='')
    import datetime
    u=urllib.parse.urlparse(request.url); start=u.path.split('/')[-1].split('..')[0]
    d=datetime.date.fromisoformat(start); out={}
    while d<=datetime.date(2026,12,5):
        if d.weekday()<5: out[d.isoformat()]={'HUF':round(380+d.day*0.1+FXSHIFT[0],2)}
        d+=datetime.timedelta(days=1)
    route.fulfill(status=200,content_type='application/json',headers={'access-control-allow-origin':'*'},body=json.dumps({'amount':1,'base':'EUR','start_date':start,'rates':out}))
def signin_if(pg):
    pg.wait_for_timeout(300)
    if pg.locator('[data-st=signin]').count(): print('  (sign-in needed after reload)'); pg.click('[data-st=signin]')
    else: print('  (reload: still signed in)')
GOOGLE_STUB='''
window.google={accounts:{oauth2:{initTokenClient:(o)=>({callback:null,requestAccessToken(){setTimeout(()=>this.callback({access_token:'TOKEN',expires_in:3600}),10)}}),revoke(){}}}};
'''
with sync_playwright() as p:
    b=launch(p)
    mobile='mobile' in sys.argv
    ctx=b.new_context(viewport={'width':390,'height':844} if mobile else {'width':1300,'height':900}, locale='hu-HU', is_mobile=mobile, has_touch=mobile)
    ctx.route('https://accounts.google.com/**',lambda r,q:r.fulfill(status=200,body='',content_type='text/javascript'))
    ctx.route('https://sheets.googleapis.com/**',handle)
    ctx.route('https://www.googleapis.com/drive/**',drive)
    ctx.route('https://api.frankfurter.dev/**',fx)
    ctx.route('**/config.js',lambda r,q:r.fulfill(status=200,content_type='text/javascript',body="window.CONFIG={clientId:'test.apps.googleusercontent.com',apiKey:'k',appId:'1'};"))
    ctx.add_init_script(GOOGLE_STUB)
    pg=ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:m.type=='error' and errs.append(m.text))
    pg.goto('http://127.0.0.1:8899/app/'); pg.wait_for_timeout(500)
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'login.png')
    pg.click('[data-st=signin]'); pg.wait_for_timeout(300)
    pg.click('[data-st=create]'); pg.wait_for_timeout(800)
    print('stErr:', pg.inner_text('#main')[-300:]); print('calls', calls[-5:])
    print('created sheets:', {k:{t:len([r for r in v if r]) for t,v in s['tabs'].items()} for k,s in SHEETS.items()})
    def nav(page):
        if page=='balance': pg.evaluate("go('balance')"); return
        # report pages are tabs under Kimutatások; on phones the rest is in the bottom bar or under Több
        if page in ('categories','people','regular','year'):
            (pg.click('#tabbar [data-nav=overview]') if mobile else pg.click('#side [data-page=overview]')); pg.wait_for_timeout(250); pg.click(f'main .reptabs [data-go={page}]'); return
        if mobile:
            if pg.locator(f'#tabbar [data-nav={page}]').count(): pg.click(f'#tabbar [data-nav={page}]'); return
            pg.click('#tabbar [data-nav=more]'); pg.wait_for_timeout(250); pg.click(f'main .moreit[data-go={page}]'); return
        pg.click(f'[data-page={page}]')
    nav('accts')
    def acct(n,bk,o):
        if pg.locator('[data-act=accNew]').count(): pg.click('[data-act=accNew]')
        pg.fill('#naName',n);pg.select_option('#naBank',bk);pg.select_option('#naOwner',o);pg.click('[data-act=addAcct]');pg.wait_for_timeout(200)
    acct('Én OTP','OTP','p1');acct('Párom Revolut','Revolut','p2');acct('3. személy Erste','Erste','p3')
    def imp(i,f):
        nav('import'); pg.select_option('#impAcct',index=i); pg.set_input_files('#impFile',FIX+f); pg.wait_for_timeout(500)
        pg.click('[data-act=doImport]'); pg.wait_for_timeout(500)
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'accts.png',full_page=True)
    imp(0,'otp.csv'); imp(1,'revolut.csv'); imp(2,'erste.xlsx')
    nav('import'); pg.wait_for_timeout(300)
    print('import history:', pg.locator('main tr',has_text='.csv').count(), 'rows')
    check(pg.locator('main tr',has_text='.csv').count()==2, 'two CSV imports listed in import history')
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'imports.png',full_page=True)
    n0=pg.evaluate('S.tx.length'); pg.locator('[data-act=delImport]').first.click(); pg.click('#mYes'); pg.wait_for_timeout(500)
    n1=pg.evaluate('S.tx.length'); print('import delete:', n0,'->',n1, '| toast:', pg.inner_text('#toast'))
    pg.click('#toast button'); pg.wait_for_timeout(500); print('after undo:', pg.evaluate('S.tx.length'))
    check(n0-n1==3, 'deleting an import removes its 3 items'); check(pg.evaluate('S.tx.length')==n0, 'undo brings the import back')
    nav('tx'); pg.click('[data-act=preset][data-p=all]'); pg.wait_for_timeout(200)
    row=lambda n:pg.locator('tr',has_text=n)
    row('IKEA').locator('[data-p=p1]').click(); pg.wait_for_timeout(300)
    row('Gyógyszertár').locator('[data-p=p4]').click(); pg.wait_for_timeout(300)
    row('Gyógyszertár').locator('[data-p=p1]').click(); pg.wait_for_timeout(300)
    row('LIDL').first.locator('[data-act=shareAll]').click(); pg.wait_for_timeout(300)
    row('Netflix').locator('select').select_option('fun'); pg.wait_for_timeout(300)
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'tx.png',full_page=True)
    row('IKEA').locator('[data-act=delTx]').click(); pg.wait_for_timeout(400)
    print('toast after delete:', pg.inner_text('#toast'))
    pg.click('#toast button'); pg.wait_for_timeout(400)
    print('IKEA back after undo:', pg.locator('tr',has_text='IKEA').count())
    check(pg.locator('tr',has_text='IKEA').count()==1, 'deleted item comes back with undo')
    row('SPAR').locator('[data-act=delTx]').click(); pg.wait_for_timeout(400)
    tabs=SHEETS['SS1']['tabs']
    print('tx rows in sheet:', len([r for r in tabs['Tranzakciók'] if r])-1)
    for r in tabs['Tranzakciók']:
        if r: print('  ',r[1:])
    # reload page -> data must come back from sheet
    pg.reload(); pg.wait_for_timeout(400); signin_if(pg); pg.wait_for_timeout(800)
    nav('balance'); pg.wait_for_timeout(300)
    print(pg.inner_text('main')[:600])
    check('4. személy fizetett eddig a legkevesebbet' in pg.inner_text('main'), 'balance: 4. személy is next to pay after reload')
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'balance.png',full_page=True)
    nav('overview'); pg.click('[data-act=preset][data-p=all]'); pg.wait_for_timeout(300); pg.screenshot(path=T+('m-' if mobile else 'w-')+'overview.png',full_page=True)
    ik=[r for r in SHEETS['SS1']['tabs']['Tranzakciók'] if r and 'IKEA' in str(r[4])][0]
    print('IKEA huf column:', ik[12] if len(ik)>12 else None, '| expected (Fri 13th rate 381.3):', round(120.5*381.3,2))
    check(len(ik)>12 and ik[12]==round(120.5*381.3,2), 'EUR item fixed at its own day ECB rate')
    FXSHIFT[0]=50; pg.evaluate("updateFx(true)"); pg.wait_for_timeout(800)
    ik=[r for r in SHEETS['SS1']['tabs']['Tranzakciók'] if r and 'IKEA' in str(r[4])][0]
    print('IKEA huf after rates change (must be same):', ik[12])
    check(ik[12]==round(120.5*381.3,2), 'fixed HUF value does not change when rates change')
    FXFAIL[0]=True; pg.evaluate("S.tx.find(t=>/IKEA/.test(t.desc)).huf=null"); nav('tx'); pg.click('[data-act=preset][data-p=all]'); pg.wait_for_timeout(300)
    print('no-rate notice:', pg.locator('main .note.sun').count(), pg.locator('main [data-act=txStatus][data-v=norate]').inner_text())
    pg.click('main .note.sun [data-act=fxRefresh]'); pg.wait_for_timeout(600); print('retry toast:', pg.inner_text('#toast'))
    pg.click('main a[data-act=setHuf]'); pg.fill('#modal input[type=text]','47 000'); pg.click('#mYes'); pg.wait_for_timeout(500)
    ik=[r for r in SHEETS['SS1']['tabs']['Tranzakciók'] if r and 'IKEA' in str(r[4])][0]
    print('manual huf saved:', ik[12], '| notice gone:', pg.locator('main .note.sun').count()==0)
    check(ik[12]==47000 and pg.locator('main .note.sun').count()==0, 'manual HUF value saved and no-rate notice gone')
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'tx-huf.png',full_page=True)
    FXFAIL[0]=False
    print('fx calls:', FXCALLS, '| IKEA value:', pg.evaluate("fmt(val(S.tx.find(t=>/IKEA/.test(t.desc))))"), '| cached:', pg.evaluate("JSON.stringify(S.settings.fx)")[:120])
    nav('people'); pg.wait_for_timeout(300); pg.screenshot(path=T+('m-' if mobile else 'w-')+'people.png',full_page=True)
    nav('setData'); pg.wait_for_timeout(300); pg.screenshot(path=T+('m-' if mobile else 'w-')+'setdata.png',full_page=True)
    nav('setPeople'); pg.wait_for_timeout(300)
    pg.fill('#invEmail','csalad@example.com'); pg.click('[data-act=invite]'); pg.wait_for_timeout(600)
    print('invite dialog:', pg.inner_text('#modal').replace('\n',' | ')[:200], '| gmail link ok:', '%3Fh%3DSS1' in pg.get_attribute('#modal a.p','href'))
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'invite-modal.png'); pg.click('#mYes'); pg.wait_for_timeout(300)
    print('after invite:', [ (x['emailAddress'],x['role']) for x in PERMS['SS1']])
    pg.select_option('main select[data-act=personAcct][data-id=p2]', label='csalad@example.com'); pg.wait_for_timeout(600)
    print('after link:', [(x['emailAddress'],x['role']) for x in PERMS['SS1']], '| people:', [r[:3] for r in SHEETS['SS1']['tabs']['Személyek'][1:] if r])
    pg.select_option('main select[data-act=personAcct][data-id=p2]', ''); pg.wait_for_timeout(600)
    print('after unlink:', [(x['emailAddress'],x['role']) for x in PERMS['SS1']])
    print('access list:', pg.inner_text('main table').replace('\n',' | ')[:200])
    pg.click('[data-act=unshare]'); pg.click('#mYes'); pg.wait_for_timeout(600)
    print('after unshare:', [x['emailAddress'] for x in PERMS['SS1']])
    check([x['emailAddress'] for x in PERMS['SS1']]==['owner@example.com'], 'unshare removes access')
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'share.png',full_page=True)
    # invite link opens the invite screen
    pg2=ctx.new_page(); pg2.goto('http://127.0.0.1:8899/?h=SS1abcdefghijklmnopqrstuvwxyz'); pg2.wait_for_timeout(400)
    pg2.click('[data-st=signin]'); pg2.wait_for_timeout(500)
    print('invite screen:', pg2.inner_text('main')[:120].replace('\n',' | '), '| url:', pg2.url)
    # household list + switch
    pg2.close(); pg.goto('http://127.0.0.1:8899/app/'); pg.evaluate("localStorage.removeItem('hz-invite')"); pg.reload(); pg.wait_for_timeout(300); signin_if(pg); pg.wait_for_timeout(600)
    pg.evaluate("document.getElementById('hhSwitch').click()") ; pg.wait_for_timeout(600)
    print('household list:', pg.inner_text('#hhList').replace('\n',' | '))
    pg.fill('#hhNew','Második háztartás'); pg.click('[data-st=create]'); pg.wait_for_timeout(900)
    pg.evaluate("document.getElementById('hhSwitch').click()"); pg.wait_for_timeout(600)
    print('household list 2:', pg.inner_text('#hhList').replace('\n',' | '))
    pg.click('tr[data-st=open] >> nth=0'); pg.wait_for_timeout(800)
    print('opened:', pg.inner_text('#hhName'), '| tagged:', [k for k,v in SHEETS.items() if 'tag' in v])
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'after-switch.png')
    # member mode: editor, not owner, not admin
    for r in SHEETS['SS1']['tabs']['Személyek']:
        if r and r[0]=='p1': r[2:]=['tag@example.com']
    OWNED[0]=False; ME[0]='tag@example.com'; pg.reload(); pg.wait_for_timeout(300); signin_if(pg); pg.wait_for_timeout(900)
    print('member menu:', [a.inner_text() for a in pg.locator('#side a[data-page]').all() if a.is_visible()])
    check('Kategóriák és szabályok' not in [a.inner_text() for a in pg.locator('#side a[data-page]').all() if a.is_visible()], 'member does not see admin pages')
    nav('import'); pg.select_option('#impAcct',index=0); pg.set_input_files('#impFile',FIX+'otp2.csv'); pg.wait_for_timeout(500)
    print('member import preview:', pg.inner_text('main').split('Előnézet')[1][:260].replace('\n',' | '))
    pg.click('[data-act=doImport]'); pg.wait_for_timeout(600)
    nav('tx'); pg.click('[data-act=preset][data-p=all]'); pg.wait_for_timeout(300)
    for d in ['Cinema City','Pizza Hut','Utalás saját']:
        r=pg.locator('tr',has_text=d); print('  ',d,'->', r.locator('select').evaluate('e=>e.options[e.selectedIndex].text'))
    pg.click('[data-page=import]') if not mobile else nav('import'); pg.select_option('#impAcct',index=0); pg.set_input_files('#impFile',FIX+'otp3.csv'); pg.wait_for_timeout(500)
    print('otp3 preview:', pg.inner_text('main').split('Előnézet')[1][:200].replace('\n',' | '))
    pg.click('[data-act=doImport]'); pg.wait_for_timeout(500)
    # simulate an old wrongly imported EUR row on the OTP account and reload -> repair
    acc=json.loads(json.dumps(SHEETS['SS1']['tabs']['Számlák'][1][0]))
    SHEETS['SS1']['tabs']['Tranzakciók'].append(['old1','2026-11-30','p1',acc,'PAYPAL OLD',-3929,'EUR','fun','','','',''])
    pg.reload(); pg.wait_for_timeout(300); signin_if(pg); pg.wait_for_timeout(1500)
    print('repaired:', [r[6] for r in SHEETS['SS1']['tabs']['Tranzakciók'] if r and r[0]=='old1'], '| toast:', pg.inner_text('#toast'))
    nav('accts'); pg.wait_for_timeout(300)
    pg.screenshot(path=T+('m-' if mobile else 'w-')+'catmap.png',full_page=True)
    print('member accts tabs:', pg.locator('main button.seg').all_inner_texts())
    pg.select_option('main select[data-act=catmap] >> nth=0', 'fun'); pg.wait_for_timeout(500)
    accs=[r for r in SHEETS['SS1']['tabs']['Számlák'][1:] if r]
    print('catMap saved:', [(r[1], r[5] if len(r)>5 else '') for r in accs])
    # admin promoted
    SHEETS['SS1']['tabs']['Beállítások'].append(['admins', json.dumps(['tag@example.com'])])
    pg.reload(); pg.wait_for_timeout(300); signin_if(pg); pg.wait_for_timeout(900)
    print('promoted admin menu:', [a.inner_text() for a in pg.locator('#side a[data-page]').all() if a.is_visible()])
    OWNED[0]=True; ME[0]='owner@example.com'
    # viewer mode
    VIEWER[0]=True; pg.reload(); pg.wait_for_timeout(300); signin_if(pg); pg.wait_for_timeout(800)
    vis=[a.inner_text() for a in pg.locator('#side a[data-page]').all() if a.is_visible()]
    print('viewer menu:', vis)
    check('Tranzakciók' not in ' '.join(vis) and 'Importálás' not in vis, 'viewer has no data-editing pages')
    nav('balance'); pg.wait_for_timeout(200); print('viewer sees settle form:', pg.locator('#stAmt').is_visible())
    check(not pg.locator('#stAmt').is_visible(), 'viewer cannot record settlements')
    nav('setData'); pg.wait_for_timeout(300); print('viewer setData:', pg.inner_text('main').replace('\n',' | ')[:300])
    finish(errs, allow=('503',))
