// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { createFakeBinance, type FakeBinance } from '../packages/service/src/dev/fake-binance.ts'
import { openViaService, startService, type TestService } from './service-feed-support'

// 品种目录逐源取（#717，决策记录 0037「一格坏了只坏一格」）：连着「币安」和「模拟行情」两个源，币安的品种目录请求被拒（HTTP 451，
// 2026-10-23 实测的现象），品种搜索照样搜得到模拟行情的品种，顶上一行写币安没取到和原因；「重试」只重拉币安。
// 真的服务进程（开发 / 测试入口，带测试车道）、页面用一条车道的 token；币安连接器指向本机的假币安（dev/fake-binance.ts），
// 目录请求的成败由假币安的 exchangeInfo 回什么决定。每个用例自己起服务与假币安，在 dpr-1 里串行跑一遍。

test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 1000, height: 640 } })

const FIXTURES = join(process.cwd(), 'packages/service/src/exchanges/binance/fixtures')
const fixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as Record<string, any>

let service: TestService | null = null
let fake: FakeBinance | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  await fake?.close()
  fake = null
})

/** 假币安：exchangeInfo 现在回 451（地区限制）；allow() 以后回 2026-10-17 抓的真实样本。calls 是 exchangeInfo 被请求的次数。 */
async function start() {
  const exchange = (fake = await createFakeBinance())
  const spot = fixture('spot-rest.json')
  const futures = fixture('futures-rest.json')
  const state = { blocked: true, calls: 0 }
  const info = (body: unknown) => () => {
    state.calls++
    return state.blocked ? { status: 451, body: {} } : { body }
  }
  exchange.on('spot', '/api/v3/exchangeInfo', info(spot.spot_exchangeInfo_BTCUSDT))
  exchange.on('perp', '/fapi/v1/exchangeInfo', info(futures.fut_exchangeInfo_BTCUSDT))
  exchange.on('spot', '/api/v3/ticker/24hr', { body: [spot.spot_ticker24hr] })
  exchange.on('perp', '/fapi/v1/ticker/24hr', { body: [futures.fut_ticker24hr] })
  service = await startService({ KATANA_BINANCE: JSON.stringify({ endpoints: exchange.endpoints }) })
  const lane = await service.lane(Date.now())
  return { state, lane }
}

/** 测试台里放一张带工具条的图，连着两个源；点工具条上的品种块开品种搜索（跟目录取没取到无关，用户总能点开）。 */
async function openSearch(
  page: Page,
  endpoint: Awaited<ReturnType<typeof start>>['lane']['endpoint'],
  connections = ['service:binance', 'service:sim'],
) {
  await openViaService(page, () => endpoint, {
    kind: 'chart',
    symbol: 'SIM1USDT-PERP.SIM',
    connections,
    search: true,
    toolbar: true,
    width: 900,
    height: 560,
  })
  await page.locator('.kc-symbol-block').click()
  await expect(page.locator('.kc-ss')).toBeVisible()
}

const assets = (page: Page) => page.locator('.kc-ss-asset .kc-ss-asset-main b')

test('一个源的品种目录没取到：别的源照样能搜，顶上一行写没取到的源和原因', async ({ page }) => {
  const { lane } = await start()
  await openSearch(page, lane.endpoint)
  const failure = page.locator('.kc-ss .kc-dir-failure')
  await expect(failure).toHaveCount(1)
  await expect(failure).toBeVisible()
  await expect(failure).toContainText('币安：品种目录没取到（')
  await expect(failure).toContainText('451')
  await expect(failure.getByRole('button', { name: '重试币安' })).toBeVisible()
  // 整窗没进「出错」：模拟行情的品种都在，搜得到。
  await expect(page.locator('.kc-ss-list .kc-panel-state')).toHaveCount(0)
  await page.getByLabel('搜索品种').fill('SIM1')
  await expect(assets(page).first()).toHaveText('SIM1')
  // 币安的品种不在（没取到）。
  await page.getByLabel('搜索品种').fill('BTC')
  await expect(assets(page)).toHaveCount(0)
  await expect(page.locator('.kc-ss-list .kc-panel-state')).toContainText('没有匹配的品种')
})

test('英文界面：横幅写排障的那句英文，不带服务的中文原文（#1670）', async ({ page }) => {
  const { lane } = await start()
  await openSearch(page, lane.endpoint)
  await page.evaluate(() => window.panelHarness.setLanguage('en'))
  const failure = page.locator('.kc-ss .kc-dir-failure')
  await expect(failure).toContainText('instrument list unavailable')
  await expect(failure).toContainText("Binance does not allow access from this network's region (HTTP 451)")
  expect(await failure.innerText()).not.toMatch(/[\u4e00-\u9fff]/)
})

test('重试只重拉没取到的那个源：币安恢复后那一行消失、币安的品种搜得到，模拟行情的照旧', async ({ page }) => {
  const { state, lane } = await start()
  await openSearch(page, lane.endpoint)
  const failure = page.locator('.kc-ss .kc-dir-failure')
  await expect(failure).toContainText('币安：品种目录没取到')
  // 还没恢复时重试：又请求了一次币安，那一行还在。
  const before = state.calls
  await failure.getByRole('button', { name: '重试币安' }).click()
  await expect.poll(() => state.calls).toBeGreaterThan(before)
  await expect(failure).toContainText('币安：品种目录没取到')
  // 恢复后重试：那一行没了，币安的 BTC 搜得到，模拟行情的 SIM1 也还在。
  state.blocked = false
  await failure.getByRole('button', { name: '重试币安' }).click()
  await expect(failure).toHaveCount(0)
  await page.getByLabel('搜索品种').fill('BTC')
  await expect(assets(page).first()).toHaveText('BTC')
  await page.getByLabel('搜索品种').fill('SIM1')
  await expect(assets(page).first()).toHaveText('SIM1')
})

test('只连着出错的币安：搜索窗不是整页出错，顶上一条横幅写哪个源和原因，点「去连接修」去连接窗（#1652）', async ({
  page,
}) => {
  const { lane } = await start()
  await openSearch(page, lane.endpoint, ['service:binance'])
  const failure = page.locator('.kc-ss .kc-dir-failure')
  await expect(failure).toContainText('币安：品种目录没取到（')
  await expect(failure).toContainText('451')
  // 列表里没有「出错」标签与重复的原因，只说结果；窗口其余部分（分类、筛选）照常。
  const state = page.locator('.kc-ss-list .kc-panel-state')
  await expect(state).toContainText('品种目录没取到')
  await expect(state).not.toContainText('出错')
  await expect(page.getByLabel('搜索品种')).toBeEnabled()
  await failure.getByRole('button', { name: '去连接修币安' }).click()
  expect(await page.evaluate(() => (window as any).searchConnect)).toEqual({ add: false })
})

test('币安出错、模拟行情在线：搜得到模拟行情的品种，横幅点明币安（#1652）', async ({ page }) => {
  const { lane } = await start()
  await openSearch(page, lane.endpoint)
  await expect(page.locator('.kc-ss .kc-dir-failure')).toContainText('币安')
  await page.getByLabel('搜索品种').fill('SIM1')
  await expect(assets(page).first()).toHaveText('SIM1')
})

test('一个源都没连：空态的主按钮「添加连接」打开添加表单；「无数据源」标签可点（#1652）', async ({ page }) => {
  const { lane } = await start()
  await openSearch(page, lane.endpoint, [])
  const state = page.locator('.kc-ss-list .kc-panel-state')
  await expect(state).toContainText('没有可用的品种')
  await state.getByRole('button', { name: '添加连接' }).click()
  expect(await page.evaluate(() => (window as any).searchConnect)).toEqual({ add: true })
  // 没数据源的视图（A 股）：标签是按钮，点了打开添加表单；本测试里服务没装配 A 股，所以不预选。
  await page.evaluate(() => delete (window as any).searchConnect)
  await page.getByRole('button', { name: /^无数据源，添加连接：A 股/ }).click()
  expect(await page.evaluate(() => (window as any).searchConnect)).toEqual({ add: true })
})
