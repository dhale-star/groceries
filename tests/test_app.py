"""End-to-end test of the app in headless Chromium against the real Code.gs running on a fake sheet.
Usage: python tests/test_app.py <items.json>
"""
import json, subprocess, sys, threading, time, urllib.request, functools, os
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright, expect

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
EXEC = 'https://script.google.com/macros/s/AKfycbTESTtestTESTtestTEST123/exec'
MOCK = 'http://127.0.0.1:8788'

backend = subprocess.Popen(['node', os.path.join(HERE, 'mock-backend.js'), sys.argv[1], '8788'])
handler = functools.partial(SimpleHTTPRequestHandler, directory=REPO)
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
handler = functools.partial(Quiet, directory=REPO)
static = ThreadingHTTPServer(('127.0.0.1', 8787), handler)
threading.Thread(target=static.serve_forever, daemon=True).start()
time.sleep(0.8)

def get(path):
    return json.loads(urllib.request.urlopen(MOCK + path).read())
keys = get('/keys')
def items_rows():
    rows = get('/state')['sheets']['Items']; head = rows[0]
    return {r[0]: dict(zip(head, r)) for r in rows[1:]}

offline = {'on': False}
calls = {'n': 0}
def route(r):
    if offline['on']:
        return r.abort('internetdisconnected')
    calls['n'] += 1
    body = urllib.request.urlopen(urllib.request.Request(MOCK + '/exec', data=r.request.post_data_buffer, method='POST')).read()
    r.fulfill(status=200, body=body, headers={'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*'})

errors = []
def wire(page):
    page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: (errors.append('DIALOG ' + d.message), d.dismiss()))

ok = 0
def check(cond, msg):
    global ok
    if not cond: raise AssertionError(msg)
    ok += 1

try:
  with sync_playwright() as p:
      browser = p.chromium.launch()
      ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
      ctx.route('https://script.google.com/**', route)
      page = ctx.new_page(); wire(page)
      page.goto('http://127.0.0.1:8787/')

      # --- setup screen ---
      expect(page.get_by_role('heading', name='Set up Groceries')).to_be_visible()
      page.fill('#su-url', 'https://example.com/exec'); page.fill('#su-key', keys['Dylan'])
      page.click('text=Connect'); expect(page.locator('.error')).to_contain_text('web app link'); ok += 1
      page.fill('#su-url', EXEC); page.fill('#su-key', 'ab' * 32)
      page.click('text=Connect'); expect(page.locator('.error')).to_contain_text('wasn’t accepted'); ok += 1
      page.fill('#su-key', keys['Dylan']); page.click('text=Connect')
      expect(page.get_by_role('heading', name='Groceries')).to_be_visible()
      expect(page.locator('.status:visible')).to_have_text('Synced')
      check(page.locator('.row').count() == 75, 'expected 75 rows')
      check(page.locator('.group h2').count() == 12, 'expected 12 aisles, got %d' % page.locator('.group h2').count())
      check(page.locator('.group h2').first.inner_text().lower() == 'produce & deli', 'aisle order')
      expect(page.locator('.titlerow .sub').first).to_have_text('1 needed · est. $7.00'); ok += 1
      page.screenshot(path=os.path.join(HERE, 'shot-list.png'))

      # --- toggle syncs to sheet ---
      page.get_by_role('switch', name='Need Eggs (30 pack)').click()
      expect(page.get_by_role('switch', name='Need Eggs (30 pack)')).to_have_attribute('aria-checked', 'true')
      expect(page.locator('.status:visible')).to_have_text('Synced')
      r = items_rows()['eggs-30-pack']; check(r['need'] is True and r['updated_by'] == 'Dylan', 'eggs synced %r' % r)
      expect(page.locator('.titlerow .sub').first).to_have_text('2 needed · est. $17.19'); ok += 1

      # --- search + needed filter ---
      page.fill('input[type=search]', 'egg'); check(page.locator('.row').count() == 1, 'search egg')
      page.fill('input[type=search]', ''); page.click('text=Needed (2)')
      check(page.locator('.row').count() == 2, 'needed filter'); page.click('.chip >> text=All')

      # --- add item, new aisle ---
      page.click('[aria-label="Add item"]'); page.fill('#f-name', 'Frozen mango'); page.select_option('#f-aisle', '__new'); page.fill('#f-newaisle', 'Frozen fruit')
      page.click('.seg >> text=Each'); page.fill('#f-typical', '$4.99'); page.click('text=Save')
      expect(page.locator('.status:visible')).to_have_text('Synced')
      mango = [v for k, v in items_rows().items() if v['item'] == 'Frozen mango']
      check(len(mango) == 1 and mango[0]['aisle'] == 'Frozen fruit' and mango[0]['typical'] == 4.99 and mango[0]['need'] is True, 'mango %r' % mango)
      check(page.locator('.group h2').last.inner_text().lower() == 'frozen fruit', 'new aisle last')

      # --- duplicate add switches existing on ---
      page.click('[aria-label="Add item"]'); page.fill('#f-name', 'tomato'); page.click('text=Save')
      expect(page.locator('.toast')).to_contain_text('already on the list'); expect(page.locator('.status:visible')).to_have_text('Synced')
      check(items_rows()['tomato']['need'] is True, 'tomato switched on')
      check(sum(1 for v in items_rows().values() if str(v['item']).lower() == 'tomato') == 1, 'no duplicate tomato')

      # --- edit + remove + restore ---
      page.click('.row-main >> text=Onion'); page.fill('#f-note', 'yellow, 3 lb bag'); page.fill('#f-qty', '1'); page.click('text=Save')
      expect(page.locator('.status:visible')).to_have_text('Synced')
      r = items_rows()['onion']; check(r['note'] == 'yellow, 3 lb bag' and r['qty'] == 1, 'onion edit %r' % r)
      page.click('.row-main >> text=Onion'); page.click('text=Remove from list'); expect(page.locator('.status:visible')).to_have_text('Synced')
      check(items_rows()['onion']['archived'] is True and page.locator('.row-main >> text=Onion').count() == 0, 'onion archived')
      page.fill('input[type=search]', 'onion'); expect(page.locator('text=Removed from list')).to_be_visible()
      page.click('.pill >> text=Restore'); expect(page.locator('.status:visible')).to_have_text('Synced')
      check(items_rows()['onion']['archived'] is False, 'onion restored'); page.fill('input[type=search]', '')

      # --- bad number is caught in the form ---
      page.click('.row-main >> text=Carrot'); page.fill('#f-typical', '-3'); page.click('text=Save')
      expect(page.locator('.sheet .error')).to_contain_text('0 or more'); page.click('text=Cancel'); ok += 1

      # --- offline: queue survives a reload, then syncs ---
      offline['on'] = True
      page.get_by_role('switch', name='Need Potatoes').click()
      expect(page.locator('.status:visible')).to_have_text('Offline · 1 waiting')
      page.reload(); wire(page)
      expect(page.get_by_role('switch', name='Need Potatoes')).to_have_attribute('aria-checked', 'true')
      expect(page.locator('.status:visible')).to_contain_text('Offline')
      check(items_rows()['potatoes']['need'] is False, 'not yet on server')
      offline['on'] = False; page.click('.status:visible'); expect(page.locator('.status:visible')).to_have_text('Synced')
      check(items_rows()['potatoes']['need'] is True, 'potatoes synced after reconnect')

      # --- app shell loads with no network at all (service worker) ---
      page.wait_for_function('navigator.serviceWorker && navigator.serviceWorker.controller !== null', timeout=10000)
      ctx.set_offline(True); offline['on'] = True
      page.reload(); expect(page.get_by_role('heading', name='Groceries')).to_be_visible()
      check(page.locator('.row').count() == 76, 'cached list offline')
      ctx.set_offline(False); offline['on'] = False

      # --- second phone (Lina) sees Dylan's changes and vice versa ---
      ctx2 = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
      ctx2.route('https://script.google.com/**', route)
      lina = ctx2.new_page(); wire(lina); lina.goto('http://127.0.0.1:8787/')
      lina.fill('#su-url', EXEC); lina.fill('#su-key', keys['Lina']); lina.click('text=Connect')
      expect(lina.get_by_role('switch', name='Need Potatoes')).to_have_attribute('aria-checked', 'true')
      lina.get_by_role('switch', name='Need Hummus').click(); expect(lina.locator('.status:visible')).to_have_text('Synced')
      check(items_rows()['hummus']['updated_by'] == 'Lina', 'by from key')
      page.click('.status:visible'); expect(page.get_by_role('switch', name='Need Hummus')).to_have_attribute('aria-checked', 'true')

      # --- text from the sheet is never run as HTML ---
      page.click('[aria-label="Add item"]'); page.fill('#f-name', '<img src=x onerror=alert(1)>'); page.click('text=Save')
      expect(page.locator('.status:visible')).to_have_text('Synced')
      expect(page.locator('.name', has_text='<img src=x onerror=alert(1)>')).to_be_visible(); check(page.locator('.row img').count() == 0, 'no img injected')

      # --- formula-looking text stays text ---
      page.click('[aria-label="Add item"]'); page.fill('#f-name', '=HYPERLINK("x")'); page.click('text=Save'); expect(page.locator('.status:visible')).to_have_text('Synced')
      check(any(str(v['item']).startswith("'=") for v in items_rows().values()), 'formula guarded')

        # --- shopping mode ---
      page.click('.tab >> text=Shop'); expect(page.get_by_role('heading', name='Shopping')).to_be_visible()
      expect(page.locator('#shop-store')).to_have_value('Maxi')
      n_shop = page.locator('.shoprowitem').count(); check(n_shop >= 5, 'shopping list has needed items (%d)' % n_shop)
      page.fill('[aria-label="Price paid for Eggs (30 pack)"]', '7.49')
      expect(page.get_by_role('checkbox', name='In cart: Eggs (30 pack)')).to_have_attribute('aria-checked', 'true')
      expect(page.locator('.tag.good')).to_have_text('Best price or better')
      page.get_by_role('checkbox', name='In cart: Tomato').click()
      page.fill('#shop-quick', 'Birthday candles'); page.click('.quickadd >> text=Add')
      expect(page.locator('.shoprowitem .name', has_text='Birthday candles')).to_be_visible()
      page.fill('[aria-label="Price paid for Birthday candles"]', '3')
      expect(page.locator('.total')).to_have_text('$10.49'); ok += 1
      page.fill('[aria-label="Price paid for Valerie Greek Yogurt"]', '9.50')
      expect(page.locator('.tag.high')).to_have_text('Above typical')
      page.get_by_role('checkbox', name='In cart: Valerie Greek Yogurt').click()   # changed mind: not bought
      expect(page.locator('.total')).to_have_text('$10.49'); ok += 1
      page.screenshot(path=os.path.join(HERE, 'shot-shop.png'))
      # trip survives closing the app
      page.reload(); wire(page)
      expect(page.get_by_role('heading', name='Shopping')).to_be_visible()
      expect(page.locator('[aria-label="Price paid for Eggs (30 pack)"]')).to_have_value('7.49'); expect(page.locator('.total')).to_have_text('$10.49'); ok += 1
      # a sync while typing doesn't wipe what you're typing
      page.click('[aria-label="Price paid for Hummus"]'); page.keyboard.type('6.')
      page.evaluate('Store.sync()'); page.wait_for_timeout(600); page.keyboard.type('99')
      expect(page.locator('[aria-label="Price paid for Hummus"]')).to_have_value('6.99'); expect(page.locator('.total')).to_have_text('$17.48'); ok += 1
      page.click('.finish'); expect(page.locator('.bigtotal')).to_have_text('$17.48')
      page.screenshot(path=os.path.join(HERE, 'shot-finish.png'))
      page.get_by_role('switch', name='Keep Birthday candles on the list').click()
      page.click('text=Save trip'); expect(page.locator('.toast')).to_contain_text('Trip saved'); expect(page.locator('.status:visible')).to_have_text('Synced')
      st = get('/state')['sheets']; trips = st['Trips'][1:]; ti = st['TripItems'][1:]
      check(len(trips) == 1 and trips[0][2] == 'Maxi' and trips[0][3] == 17.48 and trips[0][5] == 'Dylan', 'trip row %r' % trips)
      check(len(ti) == n_shop + 1, 'one line per shopping item (%d vs %d)' % (len(ti), n_shop + 1))
      rows = items_rows()
      check(rows['eggs-30-pack']['need'] is False and rows['tomato']['need'] is False and rows['hummus']['need'] is False, 'bought switched off')
      check(rows['valerie-greek-yogurt']['need'] is True, 'not bought stays on')
      cand = [v for v in rows.values() if v['item'] == 'Birthday candles'][0]
      check(cand['archived'] is True, 'one-off not kept')
      eggs_line = [r for r in ti if r[2] == 'eggs-30-pack'][0]; check(eggs_line[3] is True and eggs_line[4] == 7.49, 'eggs line %r' % eggs_line)
      vy = [r for r in ti if r[2] == 'valerie-greek-yogurt'][0]; check(vy[3] is False and vy[4] == '', 'unbought line has no price %r' % vy)
      expect(page.get_by_role('heading', name='Groceries')).to_be_visible()

      # --- finishing a trip with no signal, then reconnecting ---
      page.get_by_role('switch', name='Need Carrot').click(); expect(page.locator('.status:visible')).to_have_text('Synced')
      offline['on'] = True
      page.click('.tab >> text=Shop'); page.fill('[aria-label="Price paid for Carrot"]', '2.10')
      page.click('#shop-store'); page.select_option('#shop-store', '__new'); page.fill('#shop-newstore', 'Costco'); page.press('#shop-newstore', 'Enter')
      page.click('.finish'); page.click('text=Save trip')
      expect(page.locator('.status:visible')).to_contain_text('Offline')
      check(page.get_by_role('switch', name='Need Carrot').get_attribute('aria-checked') == 'false', 'switched off locally while offline')
      offline['on'] = False; page.click('.status:visible'); expect(page.locator('.status:visible')).to_have_text('Synced')
      st = get('/state')['sheets']; check(len(st['Trips']) == 3 and st['Trips'][2][2] == 'Costco' and st['Trips'][2][3] == 2.1, 'offline trip synced %r' % st['Trips'])
      check(any(r[0] == 'Costco' for r in st['Stores']), 'new store saved')

      # --- settings + disconnect ---
      page.click('[aria-label=Settings]'); expect(page.locator('.facts')).to_contain_text('Connected')
      page.screenshot(path=os.path.join(HERE, 'shot-settings.png'))
      page.click('text=Disconnect this phone'); page.click('text=Tap again to disconnect')
      expect(page.get_by_role('heading', name='Set up Groceries')).to_be_visible()
      check(page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('gro.')).length") == 0, 'storage cleared')

      lina.click('[aria-label="Add item"]'); lina.wait_for_timeout(300); lina.screenshot(path=os.path.join(HERE, 'shot-add.png')); lina.click('text=Cancel')
      page.close(); lina.close(); browser.close()

finally:
    backend.terminate(); static.shutdown()
bad = [e for e in errors if 'internetdisconnected' not in e and 'Failed to fetch' not in e and 'ERR_INTERNET_DISCONNECTED' not in e]
if bad: raise AssertionError('console errors: %r' % bad)
print('APP TESTS PASSED (%d checks, %d backend calls)' % (ok, calls['n']))
