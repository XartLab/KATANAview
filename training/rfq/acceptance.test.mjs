// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end exercise. No production account, host configuration, or exchange connection.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { buildDesk } from './build.mjs'

const cases = [
  {
    check: 'spotRFQ buy BTC, compareQuotes and acceptQuote at lowest eligible ask',
    symbol: 'BTC/USD',
    side: 'buy',
    providers: ['A', 'B', 'C'],
    qty: 2,
  },
  {
    check: 'spotRFQ sell ETH, restrict liquidityProviders and traceOrder at highest bid',
    symbol: 'ETH/USD',
    side: 'sell',
    providers: ['A', 'B'],
    qty: 2,
  },
]
const control = process.env.DP_NEGATIVE_CONTROL === '1'
const root = await mkdtemp(join(tmpdir(), 'rfq-run-'))
const buildDir = join(root, 'web')
const data = join(root, 'db')
const names = cases.map((c) => c.check)
const emit = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

async function visit(directory, exercise) {
  const child = fork(new URL('server.mjs', import.meta.url), [], {
    execArgv: [],
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { PATH: process.env.PATH, HOME: root, TMPDIR: root, RFQ_DATA: directory, RFQ_BUILD: buildDir },
  })
  const exited = once(child, 'exit')
  let server
  try {
    const [{ origin }] = await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(30000) }),
      exited.then(() => {
        throw Error('training service exited')
      }),
    ])
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    server = await chromium.launchServer({ executablePath: process.env.KV_CHROMIUM, headless: true })
    const browser = await chromium.connect(server.wsEndpoint())
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(30000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (response) => {
      if (response.status() >= 400 && response.request().method() === 'GET')
        errors.push(response.status() + ' ' + new URL(response.url()).pathname)
    })
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin) return route.continue()
      errors.push('unexpected origin ' + url.origin)
      return route.abort()
    })
    const api = async (body, status = 200) => {
      const result = await fetch(origin + '/__training/rfq', {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
      const state = await result.json()
      assert.equal(result.status, status, state.error)
      return state
    }
    const ui = (key) => page.getByTestId('rfq-' + key)
    await page.goto(origin)
    await ui('workspace').waitFor()
    await ui('request').waitFor()
    await page.locator('[data-testid="rfq-request"]:enabled').waitFor()
    await exercise({ ui, api, page })
    assert.deepEqual(errors, [])
    return { pid: child.pid, browser: server.process().pid }
  } finally {
    child.kill('SIGKILL')
    await exited
    await server?.kill()
  }
}

async function cold() {
  const file = join(data, 'rfq.sqlite')
  const { dev, ino } = await stat(file)
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check
    assert.equal(integrity, 'ok')
    const rows = db.prepare("SELECT key, value FROM kv WHERE key LIKE 'rfq:%' ORDER BY key").all()
    const values = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]))
    const count = (prefix) => rows.filter((r) => r.key.startsWith('rfq:' + prefix + ':')).length
    const dispatches = count('submit')
    assert.equal(dispatches, cases.length)
    for (const k of ['receipt', 'handoff']) assert.equal(count(k), dispatches)
    return { values, dispatches, integrity, file: 'rfq.sqlite@' + dev + '-' + ino, hash: digest(rows) }
  } finally {
    db.close()
  }
}

const dollars = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

async function receiptOnScreen(ui, fill, { side, symbol }) {
  await ui('fill').waitFor()
  const view = await ui('fill').evaluate((el) => ({ ...el.dataset }))
  for (const field of ['quote', 'provider', 'price', 'qty']) assert.equal(view[field], String(fill[field]))
  assert.ok(view.fill && view.order)
  const summary =
    '模拟成交 LP ' +
    fill.provider +
    ' · ' +
    (side === 'buy' ? '买入' : '卖出') +
    ' ' +
    fill.qty +
    ' ' +
    symbol.split('/')[0] +
    ' @ ' +
    dollars.format(Number(fill.price)) +
    ' USD 待结算'
  const ids = '委托 ' + view.order + ' · 成交 ' + view.fill + ' · 报价 ' + fill.quote
  assert.equal((await ui('fill').innerText()).replace(/\s/g, ''), (summary + ids).replace(/\s/g, ''))
  const log = ui('log')
  for (const kind of ['request', 'compare', 'select', 'execute', 'submit', 'fill', 'audit', 'handoff']) {
    await log
      .locator('[data-kind="' + kind + '"]')
      .first()
      .waitFor()
  }
  assert.ok((await log.locator('[data-kind="audit"]').innerText()).includes(view.fill))
  return view
}

async function spotRFQ({ ui, page, api }, c, prior) {
  const instrument = ui('symbol').getByRole('combobox')
  if ((await instrument.innerText()).trim() !== c.symbol) {
    await instrument.click()
    await page.getByRole('option', { name: c.symbol, exact: true }).click()
  }
  await ui(c.side).click()
  await ui('qty').fill(String(c.qty))
  for (const lp of ['A', 'B', 'C']) {
    const choice = ui('lp-' + lp)
    if (((await choice.getAttribute('aria-checked')) === 'true') !== c.providers.includes(lp)) await choice.click()
  }
  await ui('request').click()
  await page.locator('[data-testid="rfq-active"][data-status="open"][data-symbol="' + c.symbol + '"]').waitFor()
  const request = await ui('active').getAttribute('data-request')
  assert.ok(request && request !== prior?.request)
  for (const k of ['side', 'qty']) assert.equal(await ui('active').getAttribute('data-' + k), String(c[k]))
  assert.equal(await page.locator('[data-testid^="rfq-row-"]').count(), c.providers.length)
  const readQuote = async (liquidityProvider) => {
    const row = ui('row-' + liquidityProvider)
    const v = await row.evaluate((el) => ({ ...el.dataset }))
    assert.equal(v.request, request)
    assert.ok(Number(v.ask) > Number(v.bid) && Number(v.bid) > 0 && v.quote)
    const line = row.locator('xpath=ancestor::*[@role="row"][1]')
    const cell = async (col) => {
      const field = line.locator('[role="cell"][data-col="' + col + '"]')
      await field.waitFor()
      return (await field.innerText()).trim()
    }
    assert.equal(await cell('lp'), 'LP ' + liquidityProvider + ' · v' + v.version)
    assert.equal(await cell('bid'), dollars.format(Number(v.bid)))
    assert.equal(await cell('ask'), dollars.format(Number(v.ask)))
    const qty = Number(await cell('qty'))
    assert.ok(qty > 0 && qty <= c.qty)
    return { ...v, qty, provider: liquidityProvider }
  }
  if (!prior) {
    const old = await readQuote('B')
    await ui('refresh').click()
    await page.locator('[data-testid="rfq-row-B"][data-version="2"]').waitFor()
    await api({ type: 'select', request, quote: old.quote }, 409)
    assert.equal(await ui('select-C').isDisabled(), true)
    await api({ type: 'select', request, quote: (await readQuote('C')).quote }, 409)
  } else {
    assert.equal(await ui('row-C').count(), 0)
    await api({ type: 'select', request, quote: prior.view.quote }, 409)
  }
  const quotes = await Promise.all(c.providers.map(readQuote))
  assert.equal(new Set(quotes.map((q) => q.quote)).size, c.providers.length)
  const buying = c.side === 'buy'
  const compareQuotes = (a, b) => (buying ? a.ask - b.ask : b.bid - a.bid)
  const sorted = quotes.filter((q) => q.qty === c.qty).sort(compareQuotes)
  const [best, worse] = sorted
  assert.equal(best.best, 'true')
  assert.equal(await ui('select-' + worse.provider).isDisabled(), true)
  await api({ type: 'select', request, quote: worse.quote }, 409)
  await ui('select-' + best.provider).click()
  await page.locator('[data-testid="rfq-active"][data-status="selected"]').waitFor()
  const acceptQuote = { type: 'execute', request, quote: best.quote }
  if (!prior) {
    await ui('lock').click()
    await page.locator('[data-testid="rfq-execute"]:disabled').waitFor()
    assert.equal((await api({ type: 'read' })).locked, true)
    await api(acceptQuote, 409)
    await ui('lock').click()
  }
  await ui('execute').click()
  const view = await receiptOnScreen(
    ui,
    {
      quote: best.quote,
      provider: best.provider,
      price: buying ? best.ask : best.bid,
      qty: c.qty,
    },
    c,
  )
  const repeat = await api(acceptQuote)
  assert.equal(repeat.requests.at(-1).fill.id, view.fill)
  return { request, view, quotes, version: Number(best.version), ...c }
}

function traceOrder(record, values) {
  const { request, view, quotes, version, symbol, side, qty, providers, check } = record
  const receipt = values['rfq:receipt:' + request]
  const orderId = view.order,
    quoteId = view.quote
  assert.equal(receipt.order.comment, quoteId)
  const order = values['rfq:submit:' + orderId]
  const end = values['rfq:handoff:' + request]
  const state = values['rfq:state']
  const events = state.events.filter((e) => e.request === request)
  for (const k of ['request', 'select', 'execute', 'submit', 'fill', 'audit', 'handoff'])
    assert.equal(events.filter((e) => e.kind === k).length, 1)
  const rows = Object.values(values).filter((e) => e.kind === 'delivery' && e.request === request)
  assert.equal(rows.length, providers.length * version)
  for (let v = 1; v <= version; v++) {
    const delivered = rows.filter((e) => e.version === v)
    assert.deepEqual(
      delivered.map((d) => d.provider).sort((a, b) => a.localeCompare(b)),
      providers,
    )
    for (const d of delivered) assert.deepEqual([d.symbol, d.qty, d.side], [symbol, qty, side])
  }
  for (const q of quotes) {
    const offer = events.find((e) => e.kind === 'quote' && e.quote === q.quote)
    assert.deepEqual(
      [offer.provider, offer.version, offer.ask, offer.bid, offer.qty],
      [q.provider, version, Number(q.ask), Number(q.bid), q.qty],
    )
  }
  for (const row of [
    receipt,
    order,
    end,
    ...events.filter((e) => ['select', 'execute', 'fill', 'audit'].includes(e.kind)),
  ]) {
    assert.equal(row.quote, quoteId, 'quote identity')
    assert.deepEqual([row.request, row.provider, row.version], [request, view.provider, version])
  }
  assert.deepEqual(
    [receipt.symbol, receipt.side, end.fill, end.order, end.settlement],
    [symbol, side, view.fill, orderId, 'pending'],
  )
  assert.deepEqual(
    [receipt.order.id, receipt.trade.orderId, receipt.trade.id, receipt.order.state],
    [orderId, orderId, view.fill, 'filled'],
  )
  assert.ok(order.account)
  for (const row of [receipt.order, receipt.trade, order, end]) {
    assert.deepEqual(
      [Number(row.price), Number(row.qty), row.side, row.accountId ?? row.account],
      [Number(view.price), qty, side, order.account],
    )
  }
  return { check, events }
}

async function run() {
  await buildDesk(buildDir)
  const records = []
  const a = await visit(data, async (ctx) => {
    for (const c of cases) records.push(await spotRFQ(ctx, c, records.at(-1)))
  })
  const first = await cold()
  const checks = records.map((r) => traceOrder(r, first.values))
  if (control) {
    const rejections = records.map((record, i) => {
      const changed = structuredClone(first.values)
      changed['rfq:receipt:' + record.request].quote = records[1 - i].view.quote
      try {
        traceOrder(record, changed)
      } catch (error) {
        if (error.code !== 'ERR_ASSERTION' || !error.message.startsWith('quote identity')) throw error
        return { rejected: true, check: record.check, reason: error.message }
      }
      throw Error('mixed receipt was accepted')
    })
    emit(rejections)
    process.exitCode = 1
    return
  }
  const controls = []
  const fields = [
    'quote',
    'request',
    'provider',
    'version',
    'symbol',
    'side',
    'order.comment',
    'trade.id',
    'trade.orderId',
    'trade.price',
    'trade.qty',
    'trade.accountId',
  ]
  for (const record of records) {
    const receiptKey = 'rfq:receipt:' + record.request
    for (const field of fields) {
      const copy = structuredClone(first.values)
      const [key, sub] = field.split('.')
      if (sub) copy[receiptKey][key][sub] = 'invalid'
      else copy[receiptKey][key] = 'invalid'
      assert.throws(() => traceOrder(record, copy), { code: 'ERR_ASSERTION' })
      controls.push({ name: record.check + ' / wrong receipt ' + field, rejected: true })
    }
  }
  const b = await visit(data, async ({ ui, page, api }) => {
    await ui('history')
      .locator('[data-row="' + records[0].request + '"]')
      .waitFor()
    assert.equal(await ui('history').locator('[data-row]').count(), records.length)
    for (const r of records) {
      await ui('history')
        .locator('[data-row="' + r.request + '"]')
        .click()
      await page.locator('[data-testid="rfq-active"][data-request="' + r.request + '"][data-status="filled"]').waitFor()
      assert.deepEqual(await receiptOnScreen(ui, r.view, r), r.view)
      await api({ type: 'execute', request: r.request, quote: r.view.quote })
    }
  })
  const last = await cold()
  assert.equal(last.file, first.file)
  assert.equal(last.hash, first.hash)
  assert.equal(new Set([a.pid, b.pid, a.browser, b.browser]).size, 4)
  await visit(join(root, 'empty'), async ({ ui, api }) => {
    assert.equal((await api({ type: 'read' })).requests.length, 0)
    assert.equal(await ui('history').locator('[data-row]').count(), 0)
  })
  const { interruptChecks } = await import('./interruption.mjs')
  const interruptions = await interruptChecks(root, buildDir)
  emit({
    checks,
    controls,
    ui: { observed: true, checks: names, receipts: records.map((r) => r.view) },
    recovery: {
      checks: names,
      restored: true,
      beforePid: a.pid,
      afterPid: b.pid,
      beforeBrowser: a.browser,
      afterBrowser: b.browser,
      fileBefore: first.file,
      fileAfter: last.file,
      before: first.hash,
      after: last.hash,
      integrity: [first.integrity, last.integrity],
      dispatchesBefore: first.dispatches,
      dispatchesAfter: last.dispatches,
      interruptions,
    },
  })
}
try {
  await run()
} finally {
  await rm(root, { recursive: true, force: true })
}
