// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  FAKE_ALPACA_KEY,
  FAKE_ALPACA_SECRET,
  createFakeAlpaca,
  type FakeAlpaca,
  type FakeBar,
} from '../packages/service/src/dev/fake-alpaca.ts'
import { UP_BODY, scan } from './chart-pixels'
import { openViaService, startService, type TestService } from './service-feed-support'

// 美股 Alpaca 行情经本机服务的浏览器测试（#1995）：真的服务进程（连接器指向本机的假 Alpaca）、真的 WebSocket、真的图。
// 密钥走「连接」用的那个接口（PUT /connections/<id>，保险箱），连上后才有行情；没配置就是空态，没有假数据。
// 假 Alpaca（dev/fake-alpaca.ts）的形状读自 2026-11-15 的 Alpaca 文档；K 线是合成的：一分钟一根，收盘价 = 100 + 第几根，
// 每根开盘低于收盘（都是涨柱），所以断言认得出每一根，也认得出涨色的实体。沙箱连不上 Alpaca，真连接由用户在自己电脑上验证（PR 里写了步骤）。

const MINUTE = 60_000
const COUNT = 60
const TUNING = {
  backoff: { baseMs: 50, maxMs: 300 },
  idleMs: 8000,
  stableMs: 500,
  syncMs: 20,
  timeoutMs: 3000,
  defaultPauseMs: 500,
  quotesIntervalMs: 200,
}
const OPEN = {
  kind: 'chart',
  symbol: 'AAPL.XNAS',
  settings: { timeframe: 'M1' },
  connections: ['service:alpaca'],
  width: 640,
  height: 360,
} as const

let service: TestService | null = null
let fake: FakeAlpaca | null = null
let directory: string | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
  if (directory) rmSync(directory, { recursive: true, force: true })
  directory = null
})

/** 合成的历史：最后一根是当前这一分钟的前一分钟。 */
function history(now: number): FakeBar[] {
  const base = Math.floor(now / MINUTE) * MINUTE - COUNT * MINUTE
  return Array.from({ length: COUNT }, (_, index) => {
    const close = 100 + index
    return {
      t: new Date(base + index * MINUTE).toISOString().replace('.000Z', 'Z'),
      o: close - 0.8,
      h: close + 0.5,
      l: close - 1,
      c: close,
      v: 1000,
      n: 10,
      vw: close,
    }
  })
}

async function start(testInfo: { project: { name: string }; parallelIndex: number }) {
  const exchange = (fake = await createFakeAlpaca())
  exchange.setBars('AAPL', '1Min', history(Date.now()))
  directory = mkdtempSync(join(tmpdir(), 'katana-e2e-alpaca-'))
  service = await startService({
    KATANA_ALPACA: JSON.stringify({ endpoints: exchange.endpoints, tuning: TUNING }),
    // 两个缩放项目各自起服务，交接文件不能共用
    KATANA_SERVICE_HANDOFF: join(directory, `${testInfo.project.name}-${testInfo.parallelIndex}.json`),
  })
  return exchange
}

/** 经服务的连接接口配密钥、连上（页面里发：服务只认允许的页面来源）；返回各一步的状态码。 */
async function connect(page: Page, svc: TestService, keys: { apiKey: string; apiSecret: string }) {
  return page.evaluate(
    async ({ url, token, keys }) => {
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      const saved = await fetch(`${url}/connections/us`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ provider: 'alpaca', env: 'demo', ...keys }),
      })
      const body = await saved.text()
      const on = saved.ok ? await fetch(`${url}/connections/us/connect`, { method: 'POST', headers }) : null
      return { saved: saved.status, body, connected: on?.status ?? null }
    },
    { ...svc.main(), keys },
  )
}

const bars = (page: Page) =>
  page.evaluate(
    () =>
      window.panelHarness
        .chart()
        ?.mainSeries()
        .bars()
        .map((bar) => ({ time: bar.time, close: bar.close })) ?? [],
  )
const loaded = (page: Page) =>
  page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })

/** 第 index 根柱的中心横坐标（CSS 像素）。 */
const columnOf = (page: Page, time: number) =>
  page.evaluate((time) => {
    const chart = window.panelHarness.chart()!
    const list = chart.mainSeries().bars()
    const index = list.findIndex((bar) => bar.time === time)
    return index < 0 ? null : chart.logicalToCoordinate(index)
  }, time)

test('没配密钥：面板说还没配置，不出一根柱', async ({ page }, testInfo) => {
  const exchange = await start(testInfo)
  await openViaService(page, () => service!.main(), OPEN)
  await expect(page.locator('#pane')).toContainText('Alpaca', { timeout: 20_000 })
  expect(await bars(page)).toEqual([])
  // 一个请求也没往 Alpaca 发
  expect(exchange.requests).toHaveLength(0)
})

test('配密钥、连上后：K 线从 Alpaca 来、画出涨色实体；成交推来后新的一根出现', async ({ page }, testInfo) => {
  const exchange = await start(testInfo)
  await openViaService(page, () => service!.main(), OPEN)
  const done = await connect(page, service!, { apiKey: FAKE_ALPACA_KEY, apiSecret: FAKE_ALPACA_SECRET })
  expect(done).toMatchObject({ saved: 200, connected: 200 })
  // 保存的回答里没有密钥
  expect(done.body).not.toContain(FAKE_ALPACA_SECRET)
  await loaded(page)
  const first = await bars(page)
  expect(first.at(-1)!.close).toBe(100 + COUNT - 1)
  expect(first.every((bar, index) => bar.close === 100 + COUNT - first.length + index)).toBe(true)
  await page.evaluate(() => window.panelHarness.settle())
  // 看得见的：整张图里有涨色的实体
  await expect.poll(async () => (await scan(page, 0, null, UP_BODY)).hits, { timeout: 10_000 }).toBeGreaterThan(200)

  // 实时：假 Alpaca 的流上订了 AAPL 的成交，推一笔当前这一分钟的成交
  await expect.poll(() => exchange.sockets()[0]?.channels.trades.has('AAPL')).toBe(true)
  const last = first.at(-1)!
  const next = last.time + MINUTE
  const column = (await columnOf(page, last.time))!
  expect(await columnOf(page, next)).toBeNull()
  const tradeAt = (id: number, price: number, offset: number) =>
    exchange.push({
      T: 't',
      S: 'AAPL',
      i: id,
      x: 'V',
      p: price,
      s: 100,
      c: ['@'],
      t: new Date(next + offset).toISOString(),
      z: 'C',
    })
  tradeAt(1, 175.5, 1000)
  await expect.poll(async () => (await bars(page)).at(-1), { timeout: 10_000 }).toEqual({ time: next, close: 175.5 })
  // 第二笔更高：这一根开 175.5、收 180，是涨色的实体
  tradeAt(2, 180, 2000)
  await expect.poll(async () => (await bars(page)).at(-1), { timeout: 10_000 }).toEqual({ time: next, close: 180 })
  await page.evaluate(() => window.panelHarness.settle())
  const after = (await columnOf(page, next))!
  // 新的一根进来，图向左挪了一格：上一根的位置在原来那根的左边
  expect((await columnOf(page, last.time))!).toBeLessThan(column)
  await expect
    .poll(async () => (await scan(page, 0, { x0: after - 3, y0: 0, x1: after + 3, y1: 360 }, UP_BODY)).hits)
    .toBeGreaterThan(20)
})

test('密钥不对：保存被拒，回话里没有密钥，也没存下', async ({ page }, testInfo) => {
  const exchange = await start(testInfo)
  await openViaService(page, () => service!.main(), OPEN)
  const done = await connect(page, service!, { apiKey: FAKE_ALPACA_KEY, apiSecret: 'definitelywrongsecret0000' })
  expect(done.saved).toBe(422)
  expect(done.body).not.toContain('definitelywrongsecret0000')
  expect(done.connected).toBeNull()
  expect(exchange.requests.length).toBeGreaterThan(0)
  expect(await bars(page)).toEqual([])
})
