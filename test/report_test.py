# Report totals: every report must add up the same way. Invented data only.
import os
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'fake_google_test.py')).read()
exec(src.split('with sync_playwright() as p:')[0])

DATA = r'''(() => {
  const mk = (id, date, payer, acc, desc, amount, cur, category, sharedBy, x = {}) => ({ id, date, payer, accountId: acc, desc, amount, currency: cur, category, sharedBy, splitSrc: sharedBy ? 'manual' : '', catSrc: 'manual', bankCat: '', deleted: false, huf: null, pair: '', note: '', ...x });
  S.accounts.push({ id: 'otp', name: 'Teszt OTP', bank: 'OTP', owner: 'p1' }, { id: 'rev', name: 'Teszt Revolut', bank: 'Revolut', owner: 'p1' });
  S.tx.push(
    mk('a', '2026-03-02', 'p1', 'otp', 'PIZZA TESZT', -10000, 'HUF', 'eatout', ['p1', 'p2']),
    mk('b', '2026-03-03', 'p2', 'otp', 'BOLT TESZT', -3000, 'HUF', 'groc', null),
    mk('c', '2026-03-04', 'p1', 'otp', 'ÁRAM TESZT', -9000, 'HUF', 'util', ['p1', 'p2', 'p3', 'p4']),
    mk('d', '2026-03-05', 'p1', 'rev', 'BÉCSI ÉTTEREM', -100, 'EUR', 'eatout', null, { huf: 40000 }),
    mk('e', '2026-03-06', 'p1', 'otp', 'VACSORA BARÁTOKKAL', -12000, 'HUF', 'eatout', null),
    mk('f', '2026-03-07', 'p1', 'otp', 'KIHAGYOTT TESZT', -50000, 'HUF', IGNORE, null),
    mk('g', '2026-03-08', 'p1', 'otp', 'ÁTVEZETÉS TESZT', -30000, 'HUF', IGNORE, null, { pair: '-' }),
    mk('h', '2026-03-09', 'p1', 'otp', 'BEJÖVŐ TESZT', 7000, 'HUF', null, null),
    mk('i', '2025-12-30', 'p1', 'otp', 'TAVALYI TESZT', -99999, 'HUF', 'eatout', null),
    mk('j', '2026-03-10', 'p3', 'otp', 'TÖRÖLT KATEGÓRIA', -1000, 'HUF', 'nincs-ilyen', null),
    mk('x1', '2026-03-11', 'p1', 'rev', 'Exchanged to HUF', -100, 'EUR', null, null, { huf: 40000 }),
    mk('x2', '2026-03-11', 'p1', 'rev', 'Exchanged from EUR', 39900, 'HUF', null, null)
  );
  S.settings.advances = [{ id: 'adv1', tx: 'e', items: [{ id: 'ai1', name: 'Barát Béla', amount: 8000, paid: null }] }];
  ui.from = '2026-01-01'; ui.to = '2026-12-31';
})()'''
# The two Revolut exchange rows (x1, x2) are not marked yet: they must show up as a sure internal-transfer pair,
# and are removed from the totals by marking them, as the user would.
EXP = {'p1': 5000 + 2250 + 40000 + 4000, 'p2': 5000 + 3000 + 2250, 'p3': 2250 + 1000, 'p4': 2250}
TOTAL = sum(EXP.values())

def stat(pg, i=0):
    return pg.evaluate(f"document.querySelectorAll('main .stats .stat .v')[{i}].innerText")

with sync_playwright() as p:
    b=launch(p)
    ctx=b.new_context(viewport={'width':1300,'height':900}, locale='hu-HU')
    ctx.route('https://accounts.google.com/**',lambda r,q:r.fulfill(status=200,body='',content_type='text/javascript'))
    ctx.route('https://sheets.googleapis.com/**',handle); ctx.route('https://www.googleapis.com/drive/**',drive); ctx.route('https://api.frankfurter.dev/**',fx)
    ctx.route('**/config.js',lambda r,q:r.fulfill(status=200,content_type='text/javascript',body="window.CONFIG={clientId:'test.apps.googleusercontent.com',apiKey:'k',appId:'1'};"))
    ctx.add_init_script(GOOGLE_STUB)
    pg=ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:m.type=='error' and errs.append(m.text))
    pg.goto('http://127.0.0.1:8899/app/'); pg.wait_for_timeout(400)
    pg.click('[data-st=signin]'); pg.wait_for_timeout(300); pg.click('[data-st=create]'); pg.wait_for_timeout(800)
    pg.evaluate("S.settings.onboard={done:true}")
    pg.evaluate(DATA)

    tc = pg.evaluate("transferCandidates().filter(x=>x.sure).map(x=>[x.t.id,x.pair.id])")
    check(['x1','x2'] in tc, 'currency exchange inside one Revolut account is a sure internal transfer pair: %s' % tc)
    pg.evaluate("markInternal([S.tx.find(t=>t.id==='x1')],{x1:'x2'})"); pg.wait_for_timeout(300)
    check(pg.evaluate("S.tx.find(t=>t.id==='x1').category===IGNORE && S.tx.find(t=>t.id==='x2').pair==='x1'"), 'marking the exchange removes it from spending')

    # the same numbers computed by the app's own functions
    got = pg.evaluate("(()=>{const l=S.tx.filter(t=>counted(t)&&inRange(t.date,ui.from,ui.to));const o={total:sum(l)};S.people.forEach(p=>o[p.id]=sum(l,t=>portion(t,p.id)));return o})()")
    check(round(got['total'])==TOTAL, 'total %s == %s (shared split, advance share only, EUR at its fixed forint value, no ignored, internal, incoming or out-of-period items)' % (got['total'], TOTAL))
    for k,v in EXP.items(): check(round(got[k])==v, 'person %s: %s == %s' % (k, got[k], v))
    check(round(sum(got[k] for k in EXP))==round(got['total']), 'people shares add up to the total')

    B = pg.evaluate("(()=>{const B=balances('2026-01-01','2026-12-31');return {net:Object.values(B.net).reduce((a,b)=>a+b,0),paid:Object.values(B.paid).reduce((a,b)=>a+b,0)}})()")
    check(abs(B['net'])<0.01 and round(B['paid'])==19000, 'Ki következik: only shared items count (19 000 Ft) and the balances add up to zero: %s' % B)
    pg.evaluate("go('overview')"); pg.wait_for_timeout(900)
    check(stat(pg,0)==pg.evaluate(f"fmt({TOTAL})"), 'Áttekintés: Összes kiadás shows the total (%s)' % stat(pg,0))
    themes = pg.evaluate("[...document.querySelectorAll('main .card table tr[data-act]')].filter(r=>r.closest('.card').querySelector('h2').innerText==='Témák').map(r=>[r.dataset.g||'',r.querySelector('td.n:last-child').innerText])")
    check(any(g=='Egyéb' for g,_ in themes), 'an item whose category was deleted shows under Egyéb: %s' % themes)

    # Témák szerint: every topic opened shows the same total as its row
    pg.evaluate("ui.catPath=[]; go('categories')"); pg.wait_for_timeout(900)
    check(stat(pg,0)==pg.evaluate(f"fmt({TOTAL})"), 'Témák szerint total')
    rows = pg.evaluate("[...document.querySelectorAll('main tr[data-act=catPath]')].map(r=>[r.dataset.p,r.querySelector('td.n:last-child').innerText])")
    for g,v in rows:
        pg.evaluate(f"ui.catPath=[{g!r}]; render()"); pg.wait_for_timeout(900)
        check(stat(pg,0)==v, 'topic %s opened shows %s (got %s)' % (g, v, stat(pg,0)))
        pg.evaluate("ui.catPath=[]; render()"); pg.wait_for_timeout(100)

    # Személyek szerint: the tiles follow the opened category
    pg.evaluate("ui.ppl=['p1']; ui.pplCat=null; go('people')"); pg.wait_for_timeout(900)
    check(stat(pg,0)==pg.evaluate(f"fmt({EXP['p1']})"), 'Személyek: Ádám tile = all his spending (%s)' % stat(pg,0))
    check('Legnagyobb tételek' in pg.inner_text('main') and 'BÉCSI ÉTTEREM' in pg.inner_text('main'), 'Személyek: largest items listed')
    pg.evaluate("ui.pplCat='eatout'; render()"); pg.wait_for_timeout(900)
    eat = 5000 + 40000 + 4000
    check(stat(pg,0)==pg.evaluate(f"fmt({eat})"), 'Személyek, Étterem opened: tile shows only that category (%s)' % stat(pg,0))
    check(pg.evaluate(f"document.querySelector('main').innerText.includes('Minden kategória együtt: '+fmt({EXP['p1']}))"), 'Személyek, Étterem opened: all-category total shown as a note')
    rowsum = pg.evaluate("[...document.querySelectorAll('main table.itl tr')].slice(1).length")
    check(rowsum==3, 'Étterem list has the 3 items of the period (%s)' % rowsum)
    pg.evaluate("ui.ppl=['p1','p2']; render()"); pg.wait_for_timeout(900)
    check(stat(pg,0)==pg.evaluate(f"fmt({eat+5000})"), 'two people together, Étterem: %s' % stat(pg,0))
    pg.screenshot(path=T+'report_people.png', full_page=True)

    # phone: the item list is a card list, nothing overflows sideways
    pg.set_viewport_size({'width':390,'height':844}); pg.evaluate("ui.ppl=['p1']; render()"); pg.wait_for_timeout(600)
    ov = pg.evaluate("[...document.querySelectorAll('main .card')].some(c=>c.scrollWidth>c.clientWidth+1)")
    check(not ov, 'phone: report item list fits the screen')
    pg.screenshot(path=T+'report_people_m.png', full_page=True)
    # Közös programok (trips): only the household's share counts, whoever owes whom, and nothing twice
    pg.evaluate('''(()=>{const mk=(id,date,payer,amount,desc,cat,sb)=>({id,date,payer,accountId:'otp',desc,amount,currency:'HUF',category:cat,sharedBy:sb,splitSrc:sb?'manual':'',catSrc:'manual',bankCat:'',deleted:false,huf:null,pair:'',note:''});
      S.tx.push(mk('t1a','2026-04-02','p1',-40000,'SJAELO TESZT BISTRO','eatout',['p1','p2']), mk('t2a','2026-05-02','p1',-20000,'SZÁLLÁS TESZT','eatout',null), mk('t2s','2026-05-09','p1',-20000,'Utalás Cilinek','eatout',null));
      S.settings.trips=[{id:'tr1',name:'Koppenhága teszt',from:'2026-04-01',to:'2026-04-05',hh:['p1','p2'],friends:['Bea'],items:[{id:'i1',tx:'t1a'},{id:'i2',by:'Bea',amount:10000,date:'2026-04-03',desc:'Múzeum'}],paid:{}},
        {id:'tr2',name:'Tátra teszt',from:'2026-05-01',to:'2026-05-04',hh:['p1'],friends:['Cili'],items:[{id:'i3',tx:'t2a'},{id:'i4',by:'Cili',amount:60000,date:'2026-05-02',desc:'Kaja'}],paid:{[norm('Cili')]:{tx:'t2s',amount:20000}}}];})()''')
    v = pg.evaluate("Object.fromEntries(['t1a','t2a','t2s'].map(i=>[i,Math.round(val(S.tx.find(t=>t.id===i)))]))")
    check(v['t1a']==26667, 'trip item you paid counts as your part only: 40 000 split by 3, two of them yours (%s)' % v)
    check(v['t2a']==10000 and v['t2s']==0, 'trip where you owe friends: your item is your half, the linked transfer to them counts 0 (%s)' % v)
    virt = pg.evaluate("tripVirtual().map(t=>[t.id,Math.round(val(t)),t.category,t.virtBy])")
    check(['trip:tr1:i2',6667,'travel','Bea'] in virt and ['trip:tr2:i4',30000,'travel','Cili'] in virt, 'what friends paid shows up as your part of it, under Utazás: %s' % virt)
    tot = pg.evaluate("Math.round(['tr1','tr2'].reduce((a,id)=>a+tripCalc(tripById(id)).share.hh,0))")
    rep = pg.evaluate("Math.round(rtx().filter(t=>counted(t)&&(['t1a','t2a','t2s'].includes(t.id)||t.virtBy)).reduce((a,t)=>a+val(t),0))")
    check(tot==rep, 'the reports count exactly the household share of both trips (%s == %s)' % (rep, tot))
    pp = pg.evaluate("Math.round(portion(S.tx.find(t=>t.id==='t1a'),'p1'))")
    check(pp==13333, 'trip item split in the family as usual: Ádám gets half of your part (%s)' % pp)
    pg.evaluate("ui.ppl=['p1']; ui.pplCat='eatout'; go('people')"); pg.wait_for_timeout(700)
    check('Közös program: Koppenhága teszt' in pg.inner_text('main'), 'report list explains the trip share')
    # the reported case: 40 004 Ft paid by Ádám, split equally by 4 (2 family, 2 friends) -> 20 002 Ft
    pg.evaluate('''(()=>{S.tx.push({id:'t3a',date:'2026-08-20',payer:'p1',accountId:'otp',desc:'BISTRO TESZT',amount:-40004,currency:'HUF',category:'eatout',sharedBy:['p1','p2'],splitSrc:'manual',catSrc:'manual',bankCat:'',deleted:false,huf:null,pair:'',note:''});
      S.settings.trips=[...S.settings.trips,{id:'tr3',name:'Tengerpart teszt',hh:['p1','p2'],friends:['Dávid','Eszter'],items:[{id:'i7',tx:'t3a',split:null},{id:'i8',by:'Dávid',amount:40000,desc:'Szállás',date:'2026-08-19',split:null}],paid:{}}];})()''')
    v3 = pg.evaluate("[Math.round(val(S.tx.find(t=>t.id==='t3a'))), Math.round(val(tripVirtual().find(t=>t.id==='trip:tr3:i8')))]")
    check(v3==[20002,20000], 'bistro 40 004 Ft by 4 people counts 20 002 Ft; the friend-paid stay 20 000 Ft (%s)' % v3)
    pg.evaluate("ui.ppl=['p1','p2']; ui.pplCat='travel'; render()"); pg.wait_for_timeout(700)
    check('Dávid fizette' in pg.inner_text('main'), 'friend-paid trip item listed in the report with who paid it')
    pg.evaluate("S.settings.trips=[]; S.tx=S.tx.filter(t=>!['t1a','t2a','t2s','t3a'].includes(t.id))")

    # Wise: unsigned amounts with a Direction column (IN / OUT / NEUTRAL)
    pg.evaluate('''(async()=>{S.accounts.push({id:'wz',name:'Teszt Wise',bank:'Wise',owner:'p1'});
      S.tx.push({id:'w0',date:'2026-11-30',payer:'p1',accountId:'wz',desc:'Teszt Elek',amount:-19857,currency:'HUF',category:null,sharedBy:null,splitSrc:'',catSrc:'',bankCat:'Pénz hozzáadva',deleted:false,huf:null,pair:'',note:''},
        {id:'w1',date:'2026-11-29',payer:'p1',accountId:'wz',desc:'Barát Béla',amount:-5000,currency:'HUF',category:null,sharedBy:null,splitSrc:'',catSrc:'',bankCat:'Pénz érkezett',deleted:false,huf:null,pair:'',note:''});
      await repairTopups();})()'''); pg.wait_for_timeout(300)
    check(pg.evaluate("S.tx.find(t=>t.id==='w0').amount")==19857, 'one-time repair: a Wise top-up stored as spending becomes incoming money')
    hdr = ['ID','Status','Direction','Created on','Finished on','Source name','Source amount (after fees)','Source currency','Target name','Target amount (after fees)','Target currency','Category']
    rows = [hdr,
      ['1','COMPLETED','OUT','2026-12-02 10:00:00','2026-12-02 10:00:01','Teszt Elek','1900','HUF','Amazon Prime Video','1900','HUF','Vásárlás'],
      ['2','COMPLETED','IN','2026-11-29 09:00:00','2026-11-29 09:00:01','Barát Béla','5000','HUF','Teszt Elek','5000','HUF','Pénz érkezett'],
      ['3','COMPLETED','NEUTRAL','2026-11-28 09:00:00','2026-11-28 09:00:01','Teszt Elek','100','EUR','Teszt Elek','39000','HUF','Átváltás'],
      ['4','CANCELLED','OUT','2026-11-27 09:00:00','','Teszt Elek','777','HUF','Bolt','777','HUF','Vásárlás']]
    r = pg.evaluate("(rows)=>{const m=Parse.guessMap(rows[0]);m.flip=true;ui.imp={acct:'wz',rows,hr:0,map:m,fileName:'wise.csv'};const p=buildImport();return {dir:m.dirCol,add:p.add.map(t=>[t.desc,t.amount]),fix:p.fix,conv:p.conv,bad:p.bad}}", rows)
    check(r['dir']==2, 'Wise Direction column found (%s)' % r['dir'])
    check([a for a in r['add'] if a[1]==-1900] and r['conv']==1 and r['bad']==1, 'OUT is spending, NEUTRAL conversion and cancelled rows skipped: %s' % r)
    check(r['fix']==[{'id':'w1','amount':5000}] and not [a for a in r['add'] if abs(a[1])==5000], 'IN imported earlier as spending gets its sign fixed, not added again: %s' % r)
    pg.evaluate("doImport()"); pg.wait_for_timeout(500)
    check(pg.evaluate("S.tx.find(t=>t.id==='w1').amount")==5000, 'after import the wrong sign is fixed')
    # the Hungarian Wise export with the mapping saved before v66 (flip on, no direction column)
    hu = 'Azonosító|Státusz|Irány|Létrehozva|Teljesítve|Díj összege (forráspénznem)|Forráspénznem díja|Célösszeg díja|Célpénznem díja|Küldő fél neve|Forrásösszeg (a díjak levonása után)|Forrás pénznem|Kereskedő neve|Célösszeg (a díjak levonása után)|Cél pénznem|Átváltási árfolyam|Közlemény|Csoportos utalások|Létrehozta|Kategória|Megjegyzés'.split('|')
    def row(dirv, date, amt, name, cat): r=['']*len(hu); r[0]='x'; r[1]='COMPLETED'; r[2]=dirv; r[3]=date; r[4]=date; r[10]=amt; r[11]='HUF'; r[12]=name; r[19]=cat; return r
    pg.evaluate('''S.tx.push({id:'w2',date:'2026-11-26',payer:'p1',accountId:'wz',desc:'Teszt Elek',amount:-12000,currency:'HUF',category:null,sharedBy:null,splitSrc:'',catSrc:'',bankCat:'Pénz érkezett',deleted:false,huf:null,pair:'',note:''},
      {id:'w3',date:'2026-11-25',payer:'p1',accountId:'wz',desc:'Bolt',amount:-3000,currency:'HUF',category:null,sharedBy:null,splitSrc:'',catSrc:'',bankCat:'Vásárlás',deleted:false,huf:null,pair:'',note:''})''')
    rows2 = [hu, row('BEJÖVŐ','2026-11-26','12000','Teszt Elek','Pénz érkezett'), row('KIMENŐ','2026-11-25','3000','Bolt','Vásárlás')]
    r2 = pg.evaluate("(rows)=>{const m={date:3,date2:4,amount:10,debit:-1,credit:-1,flip:true,desc1:12,desc2:-1,curCol:11,cur:'HUF',bankCat:19,mode:'single',curManual:true};m.dirCol=Parse.guessMap(rows[0]).dirCol;ui.imp={acct:'wz',rows,hr:0,map:m,fileName:'wise.csv',known:true};const p=buildImport();return {dir:m.dirCol,add:p.add.length,dup:p.dup,fix:p.fix,unk:p.unk}}", rows2)
    check(r2['dir']==2 and r2['add']==0 and r2['dup']==1 and r2['fix']==[{'id':'w2','amount':12000}], 'Hungarian Wise file with the old saved mapping: BEJÖVŐ item imported as spending is offered for fixing (%s)' % r2)
    pg.evaluate("go('import')"); pg.wait_for_timeout(400)
    check('1 tétel javítása' in pg.inner_text('main') and 'már importáltad' not in pg.inner_text('main'), 'import button offers the fix instead of "already imported"')
    pg.evaluate("ui.imp=null; ui.txF={payer:'',cat:'',acct:'wz',status:'all',q:'',page:0}; ui.txSel=new Set(['w3']); go('tx')"); pg.wait_for_timeout(400)
    pg.click('main .bulk [data-act=bulkFlip]'); pg.wait_for_timeout(400)
    check(pg.evaluate("S.tx.find(t=>t.id==='w3').amount")==3000, 'bulk: Bejövő ↔ kiadás flips the direction')
    pg.click('#toast button'); pg.wait_for_timeout(400)
    check(pg.evaluate("S.tx.find(t=>t.id==='w3').amount")==-3000, 'bulk flip can be undone')
    pg.evaluate("ui.txSel=new Set(); ui.txF.acct=''; S.tx=S.tx.filter(t=>t.accountId!=='wz')")

    # Belső átutalások: only the ones without a pair
    pg.evaluate("ui.txF={payer:'',cat:'',acct:'',status:'transfers',q:'',page:0}; go('tx')"); pg.wait_for_timeout(400)
    allT = pg.evaluate("txList().map(t=>t.id).sort().join(',')")
    pg.click('main [data-act=txSolo][data-v="1"]'); pg.wait_for_timeout(300)
    check(pg.evaluate("txList().map(t=>t.id).join(',')")=='g' and 'x1' in allT, 'Belső átutalások: Pár nélküliek lists only unpaired ones (%s of %s)' % (pg.evaluate("txList().map(t=>t.id).join(',')"), allT))
    check('párja nincs megadva' in pg.inner_text('main') and pg.locator('main a[data-act=internalEdit][data-id=g]').count()==1, 'unpaired row offers choosing its pair')
    pg.click('main [data-act=txSolo][data-v=""]'); pg.wait_for_timeout(200)

    pg.evaluate("ui.page='help'; render()"); pg.wait_for_timeout(300)
    check(pg.evaluate("ui.page")=='overview', 'a remembered page that no longer exists (Súgó) opens Áttekintés')

    # Szabályok: filters for duplicates, rules with no matching item, rules that always lose to an earlier one
    pg.evaluate('''S.rules=[{id:'r1',match:'pizza',category:'eatout',shared_by:null,created_by:'p1'},{id:'r2',match:'PIZZA',category:'groc',shared_by:null,created_by:'p2'},{id:'r3',match:'nincs ilyen szöveg',category:'fun',shared_by:null,created_by:'p1'},{id:'r4',match:'pizza teszt',category:'fun',shared_by:null,created_by:'p2'}]''')
    st = pg.evaluate("(()=>{const s=ruleStats();return {dup:[...s.dup].sort(),none:S.rules.filter(r=>!s.hits.get(r.id)).map(r=>r.id),lost:S.rules.filter(r=>s.hits.get(r.id)>0&&!s.wins.get(r.id)).map(r=>r.id)}})()")
    check(st=={'dup':['r1','r2'],'none':['r3'],'lost':['r2','r4']}, 'rule stats: duplicates, no match, always outranked (%s)' % st)
    pg.evaluate("ui.catTab='rules'; go('setCats')"); pg.wait_for_timeout(400)
    pg.select_option('main #ruleKind','dup'); pg.wait_for_timeout(300)
    check(pg.locator('main table.rules tr').count()==2, 'Duplikátumok filter lists 2 rules')
    pg.select_option('main #ruleKind','none'); pg.wait_for_timeout(300)
    check(pg.locator('main table.rules tr').count()==1, 'Nincs illő tétel filter lists 1 rule')
    pg.select_option('main #ruleKind',''); pg.select_option('main #ruleBy','p2'); pg.wait_for_timeout(300)
    check(pg.locator('main table.rules tr').count()==2, 'creator filter shows even with few creators')
    pg.evaluate("ui.ruleBy=''; ui.ruleKind=''")

    # Tranzakciók: category, topic and account filters
    pg.set_viewport_size({'width':1300,'height':900}); pg.evaluate("ui.txF={payer:'',cat:'',acct:'',status:'all',q:'',page:0}; go('tx')"); pg.wait_for_timeout(500)
    cnt = lambda: pg.evaluate("txList().map(t=>t.id).sort().join(',')")
    pg.select_option('main select[data-f=cat]', 'eatout'); pg.wait_for_timeout(400)
    check(cnt()=='a,d,e', 'Tranzakciók: Étterem filter (%s)' % cnt())
    pg.select_option('main select[data-f=acct]', 'rev'); pg.wait_for_timeout(400)
    check(cnt()=='d', 'Tranzakciók: Étterem + Revolut account (%s)' % cnt())
    check('Szűrők törlése' in pg.inner_text('main'), 'clear-filters link shown')
    pg.click('main [data-act=txClearF]'); pg.wait_for_timeout(400)
    check(pg.evaluate("!ui.txF.cat && !ui.txF.acct") and pg.evaluate("txList().length")==11, 'filters cleared (%s items)' % pg.evaluate("txList().length"))
    grp = pg.evaluate("'g:'+cat('eatout').grp")
    pg.select_option('main select[data-f=cat]', grp); pg.wait_for_timeout(400)
    check(cnt()=='a,b,d,e', 'Tranzakciók: whole topic filter %s (%s)' % (grp, cnt()))
    pg.select_option('main select[data-f=cat]', '-'); pg.wait_for_timeout(400)
    check(cnt()=='', 'Tranzakciók: no-category filter excludes incoming and internal (%s)' % cnt())
    pg.select_option('main select[data-f=cat]', ''); pg.wait_for_timeout(300)
    pg.set_viewport_size({'width':390,'height':844}); pg.wait_for_timeout(400)
    check(pg.evaluate("document.querySelector('main .txfil').scrollWidth<=document.querySelector('main .txfil').clientWidth+1"), 'phone: filter row fits')
    pg.screenshot(path=T+'tx_filters_m.png')
    finish(errs)
