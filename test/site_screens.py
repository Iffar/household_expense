# Refreshes the app screenshots used by the landing page and utmutato/ (sample household from site/minta.js, invented data only).
# Usage: python3 test/site_screens.py . /tmp/screens overview,categories:last12,people:last12,regular:last12,tx,advances,balance,import overview,quick,tx,more
# then convert the PNGs you need to WebP into site/img/ (1600 px wide for desktop).
import sys, os, json, datetime, threading, http.server, functools
from playwright.sync_api import sync_playwright
ROOT=sys.argv[1]; OUT=sys.argv[2]; os.makedirs(OUT,exist_ok=True)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8901),functools.partial(Q,directory=ROOT)); threading.Thread(target=srv.serve_forever,daemon=True).start()
SEED="localStorage.setItem('hz-demo',JSON.stringify(makeSample())); localStorage.setItem('hz-mode','demo')"
def shoot(pg,name,full=False): pg.wait_for_timeout(900); pg.screenshot(path=os.path.join(OUT,name+'.png'),full_page=full)
with sync_playwright() as p:
    CHROME=os.environ.get('CHROME'); b=p.chromium.launch(args=['--no-sandbox'], **({'executable_path':CHROME} if CHROME else {}))
    for mode in ('d','m'):
        ctx=b.new_context(viewport={'width':1280,'height':820} if mode=='d' else {'width':390,'height':844},device_scale_factor=2,locale='hu-HU',
            is_mobile=(mode=='m'),has_touch=(mode=='m'),reduced_motion='reduce')
        ctx.route('https://accounts.google.com/**',lambda r,q:r.fulfill(status=200,body='',content_type='text/javascript'))
        ctx.route('https://api.frankfurter.dev/**',lambda r,q:r.fulfill(status=200,body='{}',content_type='application/json'))
        st=ctx.new_page(); st.goto('http://127.0.0.1:8901/app/'); st.wait_for_timeout(800); st.screenshot(path=os.path.join(OUT,mode+'_start.png')); st.close()
        pg=ctx.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto('http://127.0.0.1:8901/app/'); pg.wait_for_timeout(500)
        pg.add_script_tag(url='/site/minta.js'); pg.evaluate(SEED); pg.reload(); pg.wait_for_timeout(1200)
        for page in sys.argv[3].split(',') if mode=='d' else sys.argv[4].split(','):
            if page=='quick': pg.evaluate("[ui.from,ui.to]=presetRange('lastM'); go('overview')"); pg.wait_for_timeout(300); pg.click('#fab'); shoot(pg,mode+'_quick'); pg.keyboard.press('Escape'); continue
            pr='lastM'
            if ':' in page: page,pr=page.split(':')
            pg.evaluate(f"[ui.from,ui.to]=presetRange('{pr}'); go('{page}')"); shoot(pg,mode+'_'+page)
        print(mode,'errors:',errs)
    b.close()
