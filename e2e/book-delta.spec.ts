// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { expectPanel, openPanel } from './support'

// 订单簿 Delta：2026-10-07 21:48 UTC 这一刻，SIM1 每个价位的挂单比时段起点（1 小时是 20:50 那一本）多了还是少了。
// 挑这一刻是因为这一小时价格几乎回到原处：模拟盘口每侧只铺到最优价外 4000 个价位（SIM1 是 400 美元），价格走远了，
// 两本都覆盖到的价位就少（范围外不出柱）；回到原处时满屏都有增有减。时间固定时模拟盘口不动，画面每次一样。

const AT = Date.UTC(2026, 9, 7, 21, 48)
const ROW = 20
/** 画布上最新价那一条的高度。 */
const HEAD = 2 * ROW

async function ready(page: Page) {
  await expect(page.locator('.kc-book-delta-canvas')).toBeVisible()
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
}

/** 画布上一点（CSS 像素，原点在画布左上）换成页面坐标。 */
async function at(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-book-delta-rows').boundingBox())!
  return { x: box.x + x, y: box.y + y }
}

test('book-delta', async ({ page }) => {
  await openPanel(page, { kind: 'bookDelta', time: AT, height: 480 })
  await ready(page)
  await expectPanel(page, 'book-delta.png')
})

test('book-delta-histogram', async ({ page }) => {
  // 点开买一上面第三行，看它这一小时逐段的变化；指针停在倒数第二段上，柱边写着数。
  await openPanel(page, { kind: 'bookDelta', time: AT, height: 480 })
  await ready(page)
  // 正面证明：点的那一行下面那块（直方图要占的地方）点之前、点之后不一样。指针先移出画布，免得指针下的行铺底色混进来；
  // 时间固定时数据不动，点了没展开的话这一块一个像素都不会变。
  const box = (await page.locator('.kc-book-delta-rows').boundingBox())!
  const below = { x: box.x, y: box.y + HEAD + 8 * ROW, width: box.width, height: 7 * ROW }
  const away = async () => {
    await page.mouse.move(box.x + 10, box.y - 10)
    await page.evaluate(() => window.panelHarness.settle())
  }
  await away()
  const closed = await page.screenshot({ clip: below })
  const row = await at(page, 120, HEAD + 7 * ROW + ROW / 2)
  await page.mouse.click(row.x, row.y)
  await away()
  expect(Buffer.compare(closed, await page.screenshot({ clip: below }))).not.toBe(0)
  const bar = await at(page, (box.width * 10.5) / 12, HEAD + 9 * ROW + 50)
  await page.mouse.move(bar.x, bar.y)
  await expectPanel(page, 'book-delta-histogram.png')
})

test('book-delta-usd-4h', async ({ page }) => {
  await openPanel(page, {
    kind: 'bookDelta',
    time: AT,
    height: 480,
    settings: { units: 'usd', period: '4h', grouping: 200 },
  })
  await ready(page)
  await expectPanel(page, 'book-delta-usd-4h.png')
})

test('book-delta-uncovered', async ({ page }) => {
  // 1 天：价格比起点那一刻走远了，起点那本没铺到现价附近，这些价位价格写淡，上面一行说明。
  await openPanel(page, { kind: 'bookDelta', time: AT, height: 480, settings: { period: '1d' } })
  await ready(page)
  await expect(page.getByRole('status')).toContainText('没铺到现价附近')
  await expectPanel(page, 'book-delta-uncovered.png')
})

test('book-delta-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'bookDelta', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
  await expectPanel(page, 'book-delta-disconnected.png')
})
