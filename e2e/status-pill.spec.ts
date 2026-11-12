// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { createFakeBinance, type FakeBinance } from '../packages/service/src/dev/fake-binance.ts'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { startServiceFor, type TestService } from './service-feed-support'
import { FIXED_TIME } from './support'

// 顶栏状态药丸汇总所有连接（#1651，规格 #1648 实现决定 2）：整个应用，本机服务是自己起的测试车道，币安指向本机的假币安，
// 品种目录请求回 451（地区限制）。断言用户看到的：药丸的文字与灯的颜色、弹层里每个连接一行、点一行落到那一行的设置、断开后文字跟着变。
test.describe.configure({ mode: 'serial' })
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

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

async function start(blocked: boolean) {
  const exchange = (fake = await createFakeBinance())
  const spot = fixture('spot-rest.json')
  const futures = fixture('futures-rest.json')
  const info = (body: unknown) => () => (blocked ? { status: 451, body: {} } : { body })
  exchange.on('spot', '/api/v3/exchangeInfo', info(spot.spot_exchangeInfo_BTCUSDT))
  exchange.on('perp', '/fapi/v1/exchangeInfo', info(futures.fut_exchangeInfo_BTCUSDT))
  exchange.on('spot', '/api/v3/ticker/24hr', { body: [spot.spot_ticker24hr] })
  exchange.on('perp', '/fapi/v1/ticker/24hr', { body: [futures.fut_ticker24hr] })
  service = await startServiceFor(APP_ORIGIN, { KATANA_BINANCE: JSON.stringify({ endpoints: exchange.endpoints }) })
  const lane = await service.lane(FIXED_TIME)
  return lane
}

async function openWorkspace(page: Page, lane: Awaited<ReturnType<typeof start>>) {
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await openApp(page)
}

const pill = (page: Page) => page.locator('.kc-service-status')
const pillColor = (page: Page) =>
  pill(page)
    .locator('.k-led')
    .evaluate((el) => getComputedStyle(el).backgroundColor)
/** 一个状态灯的颜色：灯是渐变的，读到连续两次一样才算走完。 */
async function settledPillColor(page: Page): Promise<string> {
  let last = await pillColor(page)
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(100)
    const next = await pillColor(page)
    if (next === last) return next
    last = next
  }
  return last
}
const colorOf = (page: Page, variable: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, variable)

test('币安出错：药丸写「出错」、灯不是绿色；弹层列出每个连接，点币安那一行落到它的设置；断开后文字变', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const lane = await start(true)
  await openWorkspace(page, lane)

  await expect(pill(page)).toContainText('出错', { timeout: 20_000 })
  await expect(pill(page)).toHaveText('1 个连接 · 1 个出错')
  const color = await settledPillColor(page)
  expect(color).not.toBe(await colorOf(page, '--signal-green'))
  expect(color).toBe(await colorOf(page, '--signal-red'))

  // 弹层：每个连接一行，写名字与状态。
  await pill(page).click()
  const pop = page.getByRole('dialog', { name: '本机服务' })
  const row = pop.getByRole('button', { name: /币安 公开行情：出错/ })
  await expect(row).toBeVisible()
  await expect(row).toContainText('451')
  // 点一行：连接窗打开，落在这一行的设置上（设置表单展开）。
  await row.click()
  const dialog = page.getByRole('dialog', { name: '连接' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('form', { name: /设置|币安/ }).first()).toBeVisible()

  // 断开所有连接：药丸的字跟着变，不再写「出错」。
  await dialog.getByRole('button', { name: /^断开 币安/ }).click()
  await expect(pill(page)).toHaveText('1 个连接 · 全部未连接')
  expect(await settledPillColor(page)).not.toBe(color)
  expect(errors).toEqual([])
})

test('币安正常：药丸只写个数（灯是绿的已经说了「全部已连接」，悬停是整句）', async ({ page }) => {
  const lane = await start(false)
  await openWorkspace(page, lane)
  await expect(pill(page)).toHaveText('1 个连接', { timeout: 20_000 })
  await expect(pill(page)).toHaveAttribute('title', '1 个连接 · 全部已连接')
  expect(await settledPillColor(page)).toBe(await colorOf(page, '--signal-green'))
})
