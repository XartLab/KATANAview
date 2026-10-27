// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { paneHits, paneScan } from './pane-pixels'
import { openPanel } from './support'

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
  await page.evaluate(() => window.panelHarness.settle())
  // 增加的挂单画绿柱（从零线往左），减少的画红柱（往右）：绿色都在红色的左边，两边在零线上相接。
  await expect.poll(() => paneHits(page, 'fillUp')).toBeGreaterThan(1500)
  const green = await paneScan(page, 'fillUp')
  const red = await paneScan(page, 'fillDown')
  expect(red.hits).toBeGreaterThan(2500)
  expect(green.x1).toBeLessThanOrEqual(red.x0 + 3)
  expect(red.x0 - green.x1).toBeLessThan(8)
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
  const region = { x0: 0, x1: box.width, y0: HEAD + 8 * ROW, y1: HEAD + 15 * ROW }
  const tallest = async () =>
    Math.max(
      (await paneScan(page, 'fillUp', { selector: '.kc-book-delta-canvas', box: region })).run,
      (await paneScan(page, 'fillDown', { selector: '.kc-book-delta-canvas', box: region })).run,
    )
  expect(await tallest()).toBeLessThanOrEqual(ROW + 2)
  const closed = await page.screenshot({ clip: below })
  const row = await at(page, 120, HEAD + 7 * ROW + ROW / 2)
  await page.mouse.click(row.x, row.y)
  await away()
  expect(Buffer.compare(closed, await page.screenshot({ clip: below }))).not.toBe(0)
  const bar = await at(page, (box.width * 10.5) / 12, HEAD + 9 * ROW + 50)
  await page.mouse.move(bar.x, bar.y)
  // 直方图的柱比一行（20px）高得多：展开后那一块里有连续 40px 以上的红或绿，展开之前最高的只有一行高。
  await expect.poll(tallest).toBeGreaterThan(40)
})

test('book-delta-usd-4h', async ({ page }) => {
  await openPanel(page, {
    kind: 'bookDelta',
    time: AT,
    height: 480,
    settings: { units: 'usd', period: '4h', grouping: 200 },
  })
  await ready(page)
  await page.evaluate(() => window.panelHarness.settle())
  await expect.poll(() => paneHits(page, 'fillUp')).toBeGreaterThan(3000)
  expect(await paneHits(page, 'fillDown')).toBeGreaterThan(700)
})

test('book-delta-uncovered', async ({ page }) => {
  // 1 天：价格比起点那一刻走远了，起点那本没铺到现价附近，这些价位价格写淡，上面一行说明。
  await openPanel(page, { kind: 'bookDelta', time: AT, height: 480, settings: { period: '1d' } })
  await ready(page)
  await expect(page.getByRole('status')).toContainText('没铺到现价附近')
  // 起点那本没铺到现价附近：这些价位不出柱（同一时刻 1 小时的图满屏红绿柱，这里一根也没有），只剩价格。
  await page.evaluate(() => window.panelHarness.settle())
  // 先等价格列画出来（有字的像素），再数红绿柱，免得画布还空着时「没有柱」也成立。
  await expect.poll(() => paneHits(page, 'ink', { selector: '.kc-book-delta-canvas' })).toBeGreaterThan(500)
  expect(await paneHits(page, 'fillUp', { selector: '.kc-book-delta-canvas' })).toBe(0)
  expect(await paneHits(page, 'fillDown', { selector: '.kc-book-delta-canvas' })).toBe(0)
})
