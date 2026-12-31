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

      # --- rows typed into the sheet: odd aisle spelling, a row with its name cleared ---
      def addrow(r): urllib.request.urlopen(urllib.request.Request(MOCK + '/addrow', data=json.dumps(r).encode(), method='POST'))
      addrow(['', 'Oat bars', ' other ', True]); addrow(['blank-row', '', 'Pantry', True])
      page.click('.status:visible'); expect(page.locator('.status:visible')).to_have_text('Synced')
      check(page.locator('.row .name:text-is("")').count() == 0, 'row with a cleared name is hidden')
      # --- shopping mode ---
      page.click('.tab >> text=Shop'); expect(page.get_by_role('heading', name='Shopping')).to_be_visible()
      expect(page.locator('#shop-store')).to_have_value('Maxi'); expect(page.locator('.totalbox .sub')).to_have_text('Before tax')
      n_shop = page.locator('.shoprowitem').count(); check(n_shop >= 5, 'shopping list has needed items (%d)' % n_shop)
      page.fill('[aria-label="Price per item for Eggs (30 pack)"]', '7.49')
      expect(page.get_by_role('checkbox', name='In cart: Eggs (30 pack)')).to_have_attribute('aria-checked', 'true')
      expect(page.locator('.tag.good').first).to_have_text('Best price or better')
      check(page.locator('.group.cart').count() == 0, 'row does not jump while you are still typing')
      page.get_by_role('checkbox', name='In cart: Tomato').click()          # tapping the circle moves it right away
      expect(page.locator('.group.cart h2')).to_have_text('In cart (2)')    # eggs moved too once you left its field
      check(page.locator('.shop .group').last.get_attribute('class') == 'group cart', 'In cart is the last section')
      page.fill('#shop-quick', 'Birthday candles'); page.click('.quickadd >> text=Add')
      check(page.locator('.shop .group h2').first.text_content() == 'No aisle', 'no-aisle items come first')
      check(page.locator('.shop .group').first.locator('.name', has_text='Oat bars').count() == 1, 'aisle typed as " other " counts as no aisle')
      page.fill('[aria-label="Price per item for Birthday candles"]', '3')
      expect(page.locator('.total')).to_have_text('$10.49'); ok += 1
      # quantity multiplies the per-item price
      page.click('[aria-label="Eggs (30 pack), show quantity and unit price"]')
      page.click('[aria-label="One more Eggs (30 pack)"]')
      expect(page.locator('.calc', has_text='2 \u00d7 $7.49 = $14.98')).to_be_visible()
      expect(page.locator('.total')).to_have_text('$17.98'); ok += 1
      page.click('[aria-label="One more Eggs (30 pack)"]'); page.click('[aria-label="One less Eggs (30 pack)"]')
      page.click('[aria-label="One less Eggs (30 pack)"]'); page.click('[aria-label="One less Eggs (30 pack)"]')  # can't go below 1
      expect(page.locator('.total')).to_have_text('$10.49'); page.click('[aria-label="One more Eggs (30 pack)"]')
      expect(page.locator('.total')).to_have_text('$17.98'); ok += 1
      expect(page.locator('.hist', has_text='No price history yet')).to_be_visible()
      page.fill('[aria-label="Unit price for Eggs (30 pack)"]', '0.25'); page.select_option('[aria-label="Unit for Eggs (30 pack)"]', 'each')
      page.fill('[aria-label="Price per item for Valerie Greek Yogurt"]', '9.50')
      expect(page.locator('.tag.high').first).to_have_text('Above typical')
      page.get_by_role('checkbox', name='In cart: Valerie Greek Yogurt').click()   # changed mind: not bought
      expect(page.locator('.total')).to_have_text('$17.98'); ok += 1
      page.screenshot(path=os.path.join(HERE, 'shot-shop.png'))
      # trip survives closing the app (quantity and unit price too)
      page.reload(); wire(page)
      expect(page.get_by_role('heading', name='Shopping')).to_be_visible()
      expect(page.locator('[aria-label="Price per item for Eggs (30 pack)"]')).to_have_value('7.49'); expect(page.locator('.total')).to_have_text('$17.98')
      page.click('[aria-label="Eggs (30 pack), show quantity and unit price"]')
      expect(page.locator('[aria-label="Unit price for Eggs (30 pack)"]')).to_have_value('0.25'); expect(page.locator('.qtyval')).to_have_text('2'); ok += 1
      # a sync while typing doesn't wipe what you're typing
      page.click('[aria-label="Price per item for Hummus"]'); page.keyboard.type('6.')
      page.evaluate('Store.sync()'); page.wait_for_timeout(600); page.keyboard.type('99')
      expect(page.locator('[aria-label="Price per item for Hummus"]')).to_have_value('6.99'); expect(page.locator('.total')).to_have_text('$24.97'); ok += 1
      page.click('.finish'); expect(page.locator('.bigtotal')).to_have_text('$24.97')
      page.fill('#f-receipt', 'abc'); page.click('text=Save trip'); expect(page.locator('.sheet .error')).to_contain_text('receipt total'); ok += 1
      page.fill('#f-receipt', '26.00'); expect(page.locator('.sheet p', has_text='Tax and fees: $1.03')).to_be_visible()
      page.screenshot(path=os.path.join(HERE, 'shot-finish.png'))
      page.get_by_role('switch', name='Keep Birthday candles on the list').click()
      page.click('text=Save trip'); expect(page.locator('.toast')).to_contain_text('Trip saved \u00b7 $26.00'); expect(page.locator('.status:visible')).to_have_text('Synced')
      st = get('/state')['sheets']; th = st['Trips'][0]; trips = [dict(zip(th, r)) for r in st['Trips'][1:]]
      ih = st['TripItems'][0]; ti = [dict(zip(ih, r)) for r in st['TripItems'][1:]]
      check(len(trips) == 1 and trips[0]['store'] == 'Maxi' and trips[0]['total'] == 24.97 and trips[0]['receipt_total'] == 26 and trips[0]['by'] == 'Dylan', 'trip row %r' % trips)
      check(len(ti) == n_shop + 1, 'one line per shopping item (%d vs %d)' % (len(ti), n_shop + 1))
      rows = items_rows()
      check(rows['eggs-30-pack']['need'] is False and rows['tomato']['need'] is False and rows['hummus']['need'] is False, 'bought switched off')
      check(rows['valerie-greek-yogurt']['need'] is True, 'not bought stays on')
      cand = [v for v in rows.values() if v['item'] == 'Birthday candles'][0]
      check(cand['archived'] is True, 'one-off not kept')
      check(rows['hummus']['typical'] == 7.29 and rows['hummus']['best'] == 6.99, 'paid less than typical with no best: becomes best %r' % rows['hummus'])
      check(rows['eggs-30-pack']['typical'] == 10.19 and rows['eggs-30-pack']['best'] == 7.49, 'paying the best price changes nothing')
      check(cand['typical'] == 3, 'first price paid fills a blank typical')
      e = [r for r in ti if r['item_id'] == 'eggs-30-pack'][0]
      check(e['bought'] is True and e['price'] == 7.49 and e['qty'] == 2 and e['line_total'] == 14.98 and e['unit_price'] == 0.25 and e['price_unit'] == 'each', 'eggs line %r' % e)
      vy = [r for r in ti if r['item_id'] == 'valerie-greek-yogurt'][0]; check(vy['bought'] is False and vy['price'] == '' and vy['line_total'] == '', 'unbought line %r' % vy)
      expect(page.get_by_role('heading', name='Groceries')).to_be_visible()

      # --- next trip: history shows up, unit price compared; finished with no signal ---
      page.get_by_role('switch', name='Need Carrot').click(); page.get_by_role('switch', name='Need Eggs (30 pack)').click()
      expect(page.locator('.status:visible')).to_have_text('Synced')
      offline['on'] = True
      page.click('.tab >> text=Shop'); page.fill('[aria-label="Price per item for Carrot"]', '2.10')
      page.click('[aria-label="Eggs (30 pack), show quantity and unit price"]')
      expect(page.locator('.hist')).to_contain_text('Last paid $7.49'); expect(page.locator('.hist')).to_contain_text('best $0.25/each')
      expect(page.locator('[aria-label="Unit for Eggs (30 pack)"]')).to_have_value('each')
      page.fill('[aria-label="Unit price for Eggs (30 pack)"]', '0.24'); expect(page.locator('.details .tag')).to_have_text('Best unit price yet')
      page.fill('[aria-label="Unit price for Eggs (30 pack)"]', '0.30'); expect(page.locator('.details .tag')).to_have_text('Pricier than last time'); ok += 1
      page.fill('[aria-label="Price per item for Eggs (30 pack)"]', '8.99')
      page.fill('#shop-quick', 'Cocoa powder'); page.click('.quickadd >> text=Add')
      page.fill('[aria-label="Price per item for Cocoa powder"]', '5.50')
      page.click('#shop-store'); page.select_option('#shop-store', '__new'); page.fill('#shop-newstore', 'Costco'); page.press('#shop-newstore', 'Enter')
      page.click('.finish'); page.click('text=Save trip')
      expect(page.locator('.status:visible')).to_contain_text('Offline')
      check(page.get_by_role('switch', name='Need Carrot').get_attribute('aria-checked') == 'false', 'switched off locally while offline')
      offline['on'] = False; page.click('.status:visible'); expect(page.locator('.status:visible')).to_have_text('Synced')
      st = get('/state')['sheets']; t2 = dict(zip(st['Trips'][0], st['Trips'][2]))
      check(len(st['Trips']) == 3 and t2['store'] == 'Costco' and t2['total'] == 16.59 and t2['receipt_total'] == '', 'offline trip synced %r' % t2)
      check(any(r[0] == 'Costco' for r in st['Stores']), 'new store saved')
      rows = items_rows(); cocoa = [v for v in rows.values() if v['item'] == 'Cocoa powder'][0]
      check(cocoa['typical'] == 5.5 and cocoa['archived'] is not True, 'new item kept with its price as typical %r' % cocoa)
      check(rows['eggs-30-pack']['best'] == 7.49, 'paying more never changes best')
      page.fill('input[type=search]', 'cocoa'); expect(page.locator('.row .meta', has_text='last paid $5.50')).to_be_visible()
      page.fill('input[type=search]', 'eggs (30'); expect(page.locator('.row .meta', has_text='last paid $8.99')).to_be_visible(); page.fill('input[type=search]', '')

      # --- 1.3.0: priced item stays put while its details are open (the cart-jump bug) ---
      page.get_by_role('switch', name='Need Tomato').click(); page.get_by_role('switch', name='Need Onion').click()
      expect(page.locator('.status:visible')).to_have_text('Synced')
      page.click('.tab >> text=Shop')
      page.fill('[aria-label="Price per item for Tomato"]', '2.49')
      page.click('[aria-label="Tomato, show quantity and unit price"]')       # open details right after typing the price
      page.wait_for_timeout(900)
      check(page.locator('.group.cart [data-id="tomato"]').count() == 0, 'priced row stays out of the cart while details are open')
      page.click('[aria-label="One more Tomato"]'); page.wait_for_timeout(900)
      check(page.locator('.group.cart [data-id="tomato"]').count() == 0, 'still in place after changing quantity')
      expect(page.locator('.calc', has_text='2 \u00d7 $2.49 = $4.98')).to_be_visible()
      page.click('[aria-label="Price per item for Onion"]')                  # starting on another item closes Tomato's details
      page.keyboard.type('1.99'); page.locator('#shop-quick').click(); page.wait_for_timeout(900)
      check(page.locator('.group.cart [data-id="tomato"]').count() == 1, 'moves to In cart once you start another item')
      page.click('[aria-label="Onion, show quantity and unit price"]'); page.wait_for_timeout(500)
      check(page.locator('.group.cart [data-id="onion"]').count() == 0, 'opening details pulls it back out to edit')
      page.click('[aria-label="Onion, show quantity and unit price"]'); page.wait_for_timeout(500)
      check(page.locator('.group.cart [data-id="onion"]').count() == 1, 'closing details sends it to the cart')
      page.click('.discard-link' if page.locator('.discard-link').count() else 'text=Discard trip'); page.click('text=Tap again to discard')
      page.click('.tab >> text=List')

      # --- 1.3.0: aisles in Settings ---
      page.click('[aria-label=Settings]'); page.click('.sheet >> text=Aisles')
      expect(page.locator('.aisle-row').first).to_contain_text('Produce & deli')
      n_hh = sum(1 for v in items_rows().values() if v['aisle'] == 'Health & household')
      page.click('[aria-label="Rename Health & household"]'); page.fill('.aisle-edit', 'Toiletries'); page.click('.aisle-row.editing >> text=Save')
      expect(page.locator('.toast')).to_contain_text('on %d items' % n_hh)
      page.click('[aria-label="Move Frozen up"]')
      page.click('[aria-label="Delete Plant milk"]'); page.click('[aria-label="Delete Plant milk"]')
      page.fill('#aisle-new', 'other'); page.click('.quickrow >> text=Add'); expect(page.locator('.sheet .error')).to_contain_text('no aisle')
      page.fill('#aisle-new', 'Baby'); page.click('.quickrow >> text=Add')
      page.screenshot(path=os.path.join(HERE, 'shot-aisles.png'))
      page.click('.sheet >> text=Done'); expect(page.locator('.status:visible')).to_have_text('Synced')
      rows = items_rows()
      check(sum(1 for v in rows.values() if v['aisle'] == 'Toiletries') == n_hh and not any(v['aisle'] == 'Health & household' for v in rows.values()), 'rename applied to every item')
      check(not any(v['aisle'] == 'Plant milk' for v in rows.values()), 'deleted aisle emptied')
      al = [r[0] for r in get('/state')['sheets']['Aisles'][1:] if r and r[0]]
      check('Toiletries' in al and 'Health & household' not in al and 'Plant milk' not in al and al[-1] == 'Baby', 'Aisles tab %r' % al)
      check(al.index('Frozen') < al.index('Dairy & eggs'), 'Frozen moved up')
      heads = [h.inner_text().lower() for h in page.locator('.list .group h2').all()]
      check('toiletries' in heads and heads.index('frozen') < heads.index('dairy & eggs'), 'List follows the new order %r' % heads)
      # Lina's phone picks it all up
      lina.click('.status:visible'); expect(lina.locator('.status:visible')).to_have_text('Synced')
      check('toiletries' in [h.inner_text().lower() for h in lina.locator('.list .group h2').all()], "Lina sees the rename")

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
