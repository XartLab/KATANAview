// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { fakeDay, FAKE_SECURITIES, startFakeAshare, type FakeAshare } from '../packages/service/src/dev/fake-ashare.ts'
import { openViaService, startService, type TestService } from './service-feed-support'

// A 股公开数据经本机服务的浏览器测试（#462）：真的服务进程（开发 / 测试入口，A 股连接器指向本机的假上游）、真的 WebSocket、真的图。
// 假上游（dev/fake-ashare.ts）的日线是交易日序号的正弦，收盘价由 fakeDay 算得出来，所以断言能认出每一根是不是对的。
// 沙箱连不上腾讯、东方财富、通达信，真连接由用户在自己电脑上验证（PR 里写了步骤）。每个用例自己起服务与假上游，在 dpr-1 里串行跑一遍。

test.describe.configure({ mode: 'serial' })

let service: TestService | null = null
let fake: FakeAshare | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
})

async function start() {
  fake = await startFakeAshare()
  service = await startService({ KATANA_ASHARE: JSON.stringify({ endpoints: fake.endpoints }) })
  return fake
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
const chartOf = (symbol: string) =>
  ({ kind: 'chart', symbol, settings: { timeframe: 'D' }, connections: ['service:ashare'] }) as const
const security = (prefix: string, code: string) =>
  FAKE_SECURITIES.find((item) => item.prefix === prefix && item.code === code)!
const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10)

test('沪市股票的日线：每一根都来自上游（腾讯）的不复权 K 线，时间是交易日的 UTC 0 点', async ({ page }) => {
  const upstream = await start()
  await openViaService(page, () => service!.main(), chartOf('600519.XSHG'))
  await loaded(page)
  const shown = await bars(page)
  expect(shown.length).toBeGreaterThan(100)
  const moutai = security('sh', '600519')
  expect(shown.every((bar) => bar.time % 86_400_000 === 0)).toBe(true)
  expect(shown.every((bar) => bar.close === fakeDay(moutai, dateOf(bar.time)).close)).toBe(true)
  expect(
    upstream.requests.some((path) => path.startsWith('/tencent/appstock/app/fqkline/get?param=sh600519,day')),
  ).toBe(true)
})

test('北交所的日线走东方财富', async ({ page }) => {
  const upstream = await start()
  await openViaService(page, () => service!.main(), chartOf('920992.BJSE'))
  await loaded(page)
  const bse = security('bj', '920992')
  expect((await bars(page)).every((bar) => bar.close === fakeDay(bse, dateOf(bar.time)).close)).toBe(true)
  expect(upstream.requests.some((path) => path.includes('secid=0.920992'))).toBe(true)
})

test('上游都拒绝时：面板写明真实原因，不放样本数据', async ({ page }) => {
  const upstream = await start()
  upstream.fail('tencent', 403)
  upstream.fail('eastmoney', 403)
  await openViaService(page, () => service!.main(), chartOf('600519.XSHG'))
  await expect(page.locator('#pane')).toContainText('403', { timeout: 20_000 })
  expect(await bars(page)).toEqual([])
})
