// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { openViaService, startService, type Endpoint, type TestService } from './service-feed-support'

// 行情经本机服务的浏览器测试（#324，决策记录 0020）：真的服务进程（开发 / 测试入口，模拟市场）、真的 WebSocket 与票据、
// 真的画图 Worker。验证：主线程（图）和画图 Worker（成交带）都经服务收到行情；服务被杀掉时面板说明断开、页面没有报错；
// 服务回来自己续上；拨车道的时间后新的一根柱到。没有服务时连着它的面板是空态。
// 每个用例自己起、自己杀服务，在 dpr-1 里串行跑一遍（没有截图，不分缩放）。

test.describe.configure({ mode: 'serial' })

const MINUTE = 60_000
const minuteOf = (time: number) => Math.floor(time / MINUTE) * MINUTE

let service: TestService | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
})

/** 页面里没接住的错：主线程的 pageerror（含没接住的 Promise 拒绝）和画图 Worker 的 error。 */
function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  return {
    async all() {
      const inWorker = await page.evaluate(() => window.serviceHarness?.workerErrors ?? [])
      return [...errors, ...inWorker]
    },
  }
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
const linkStatus = (page: Page) => page.evaluate(() => window.serviceHarness!.link.state().status)

const CHART = { kind: 'chart', settings: { timeframe: 'M1' } } as const
const WITH_TAPE = { ...CHART, paintWorker: true, peer: { kind: 'smartTape' } } as const

test('没有服务：连着本机服务数据源的面板是「未连接」空态，页面没有报错', async ({ page }) => {
  const errors = watchErrors(page)
  await openViaService(page, () => null, CHART)
  await expect(page.getByText('没有行情')).toBeVisible()
  expect(await linkStatus(page)).toBe('idle')
  expect(await bars(page)).toEqual([])
  expect(await errors.all()).toEqual([])
})

test('主线程的图和画图 Worker 里的成交带都经服务收到行情，时间是服务车道的时钟', async ({ page }) => {
  service = await startService()
  // 车道比墙钟慢一个半小时又一点：数据是车道那一刻的，不是页面现在的，也不是进程内模拟市场出的。
  const lagged = Date.now() - 90 * MINUTE - 20_000
  const lane = await service.lane(lagged)
  const errors = watchErrors(page)
  await openViaService(page, () => lane.endpoint, WITH_TAPE)
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const got = await bars(page)
  expect(got.at(-1)!.time).toBe(minuteOf(lagged))
  expect(await linkStatus(page)).toBe('up')
  // Worker 自己的链路：成交带的行情只有这一条路（没有进程内的数据源），读数出来就是 Worker 收到了成交。
  await expect(page.locator('#pane2 .kc-canvas-table-status')).toContainText('笔/秒', { timeout: 20_000 })
  await expect(page.locator('#pane2 .kc-panel-state')).toHaveCount(0)
  expect(await errors.all()).toEqual([])
})

test('拨车道的时间：新的一根柱到', async ({ page }) => {
  service = await startService()
  const start = Date.now() - 30 * MINUTE
  const lane = await service.lane(start)
  await openViaService(page, () => lane.endpoint, CHART)
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const before = await bars(page)
  expect(before.at(-1)!.time).toBe(minuteOf(start))
  const later = start + 5 * MINUTE + 10_000
  await service.setTime(lane, later)
  await expect.poll(async () => (await bars(page)).at(-1)?.time, { timeout: 15_000 }).toBe(minuteOf(later))
  const after = await bars(page)
  // 中间那几分钟的柱也补上了，没有断档。
  expect(after.length).toBeGreaterThanOrEqual(before.length + 1)
  expect(after.every((bar, index) => index === 0 || bar.time > after[index - 1].time)).toBe(true)
})

test('连接断了（服务还在、token 没变）：按退避重连，断开期间错过的柱按 since 补上，没有断档', async ({ page }) => {
  service = await startService()
  const start = Date.now() - 30 * MINUTE
  const lane = await service.lane(start)
  // 在浏览器这一侧掐连接：服务还在，同一个 token 重新换票据就能连回来。掐了以后先不让重连上（立刻关掉新的连接），
  // 断着的时候服务那头的时间走了几分钟，放开以后重连、按 since 续上。
  const sockets: WebSocketRoute[] = []
  let blocked = false
  await page.routeWebSocket(/\/ws$/, (route) => {
    if (blocked) return void route.close({ code: 1013 })
    route.connectToServer()
    sockets.push(route)
  })
  const errors = watchErrors(page)
  await openViaService(page, () => lane.endpoint, CHART)
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const before = (await bars(page)).at(-1)!
  expect(before.time).toBe(minuteOf(start))

  blocked = true
  await sockets[0].close({ code: 1006 })
  await expect(page.locator('#pane .kc-chart-badges')).toContainText('本机服务已断开', { timeout: 10_000 })
  expect(await linkStatus(page)).toBe('retrying')
  const later = start + 4 * MINUTE + 10_000
  await service.setTime(lane, later)
  blocked = false
  await expect.poll(async () => (await bars(page)).at(-1)?.time, { timeout: 20_000 }).toBe(minuteOf(later))
  await expect(page.locator('#pane .kc-chart-badges', { hasText: '本机服务已断开' })).toHaveCount(0)
  expect(await linkStatus(page)).toBe('up')
  const tail = (await bars(page)).filter((bar) => bar.time >= before.time)
  // 车道的时间走了 4 分多钟：最后一根在 4 或 5 分钟以后（看起点在分钟里的位置），中间一根不缺。
  const steps = (minuteOf(later) - before.time) / MINUTE
  expect(steps).toBeGreaterThanOrEqual(4)
  expect(tail.map((bar) => bar.time)).toEqual(
    Array.from({ length: steps + 1 }, (_, step) => before.time + step * MINUTE),
  )
  expect(await errors.all()).toEqual([])
})

test('断得比续传上限（2000 根）还久：服务通知整张重取，图上的柱时间连续，中间没有缺口', async ({ page }) => {
  service = await startService()
  const start = Date.now() - 3 * 24 * 60 * MINUTE
  const lane = await service.lane(start)
  const sockets: WebSocketRoute[] = []
  let blocked = false
  await page.routeWebSocket(/\/ws$/, (route) => {
    if (blocked) return void route.close({ code: 1013 })
    route.connectToServer()
    sockets.push(route)
  })
  const errors = watchErrors(page)
  await openViaService(page, () => lane.endpoint, CHART)
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const before = (await bars(page)).at(-1)!
  expect(before.time).toBe(minuteOf(start))

  blocked = true
  await sockets[0].close({ code: 1006 })
  await expect(page.locator('#pane .kc-chart-badges')).toContainText('本机服务已断开', { timeout: 10_000 })
  // 断着的时候服务那头走了 2500 分钟，比续传上限多出 500 根；只靠按 since 补推，中间会缺 500 根。
  const later = start + 2500 * MINUTE + 10_000
  await service.setTime(lane, later)
  blocked = false
  await expect.poll(async () => (await bars(page)).at(-1)?.time, { timeout: 30_000 }).toBe(minuteOf(later))
  await expect(page.locator('#pane .kc-chart-badges', { hasText: '本机服务已断开' })).toHaveCount(0)
  const times = (await bars(page)).map((bar) => bar.time)
  // 整张重取：图上是服务现在的最新一段，不是断线前那段再接上补推的尾巴。
  expect(times.length).toBeGreaterThanOrEqual(500)
  expect(times[0]).toBeGreaterThan(before.time)
  const gaps = times.filter((time, index) => index > 0 && time - times[index - 1] !== MINUTE)
  expect(gaps).toEqual([])
  expect(await errors.all()).toEqual([])
})

test('服务被杀掉：面板说明断开、页面没有报错；服务回来（端口与 token 都变）订阅自己续上', async ({ page }) => {
  service = await startService()
  let current: Endpoint | null = service.main()
  const errors = watchErrors(page)
  await openViaService(page, () => current, WITH_TAPE)
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await expect(page.locator('#pane2 .kc-canvas-table-status')).toContainText('笔/秒', { timeout: 20_000 })
  const first = service.handoff.token

  await service.stop('SIGKILL')
  await expect(page.locator('#pane .kc-chart-badges')).toContainText('本机服务已断开', { timeout: 15_000 })
  expect(await linkStatus(page)).toBe('retrying')
  // 断开时图上已有的柱留着，不清空、不画假数据。
  expect((await bars(page)).length).toBeGreaterThan(0)
  expect(await errors.all()).toEqual([])

  service = await startService()
  expect(service.handoff.token).not.toBe(first)
  current = service.main()
  await expect(page.locator('#pane .kc-chart-badges', { hasText: '本机服务已断开' })).toHaveCount(0, {
    timeout: 20_000,
  })
  expect(await linkStatus(page)).toBe('up')
  // 续上以后行情真的在走：墙钟的车道，最后一根柱在变。
  const seen = JSON.stringify((await bars(page)).at(-1))
  await expect
    .poll(async () => JSON.stringify((await bars(page)).at(-1)), {
      timeout: 20_000,
      message: '续上以后最后一根柱没有再变',
    })
    .not.toBe(seen)
  await expect(page.locator('#pane2 .kc-canvas-table-status')).toContainText('笔/秒')
  expect(await errors.all()).toEqual([])
})
