import { expect, test } from '@playwright/test'
import { open, range, span, wheel } from './support'

// 操作手感（照 OpenMarket）与导航（照 TradingView）。在 1.75 倍（用户屏幕）跑。

test.beforeEach(async ({ page }) => {
  await open(page)
  await page.evaluate(() => window.harness.chart!.zoom(3))
  await page.waitForTimeout(600)
})

test('鼠标滚轮：往下滚缩小，看到更多 K 线', async ({ page }) => {
  const before = await range(page)
  for (let k = 0; k < 3; k++) await wheel(page, { deltaY: 300 })
  await page.waitForTimeout(600)
  expect(span(await range(page))).toBeGreaterThan(span(before))
})

test('触控板捏合（带 Ctrl、没按 Ctrl 键）比同样增量的滚轮缩得多；真按着 Ctrl 按普通滚轮算', async ({ page }) => {
  const start = span(await range(page))
  await wheel(page, { deltaY: 20, ctrlKey: true })
  await page.waitForTimeout(600)
  const pinched = span(await range(page)) - start
  await page.evaluate(() => window.harness.chart!.resetView())
  await page.evaluate(() => window.harness.chart!.zoom(3))
  await page.waitForTimeout(800)
  const again = span(await range(page))
  await page.keyboard.down('Control')
  await wheel(page, { deltaY: 20, ctrlKey: true })
  await page.keyboard.up('Control')
  await page.waitForTimeout(600)
  const held = span(await range(page)) - again
  expect(pinched).toBeGreaterThan(3)
  expect(held).toBeLessThan(pinched)
})

test('触控板横滑：平移到更早的 K 线', async ({ page }) => {
  const before = await range(page)
  await wheel(page, { deltaX: -120 })
  await page.waitForTimeout(300)
  expect((await range(page)).to).toBeLessThan(before.to)
})

test('慢慢横拖时价格轴基本不动（包络）；松手后回到贴合', async ({ page }) => {
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  const y = box.y + box.height * 0.4
  let x = box.x + box.width * 0.2
  await page.evaluate(() => {
    const prices: number[] = []
    Object.assign(window, { prices })
    window.harness.chart!.subscribeCrosshair((event) => { if (event.price !== null) prices.push(event.price) })
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.evaluate(() => { (window as unknown as { prices: number[] }).prices.length = 0 })
  for (let k = 0; k < 120; k++) { x += 4; await page.mouse.move(x, y); await page.waitForTimeout(16) }
  const prices = await page.evaluate(() => (window as unknown as { prices: number[] }).prices)
  const changes = prices.slice(1).filter((price, index) => Math.abs(price - prices[index]) > 1e-6).length
  // 这段录制数据上实测：不带包络 120 帧里约 34 帧价格轴在变，带包络约 9 帧（只在出界时扩）。
  expect(changes).toBeLessThan(prices.length * 0.2)
  await page.waitForTimeout(250)
  const held = prices.at(-1)!
  await page.mouse.up()
  await page.waitForTimeout(800)
  await page.mouse.move(x, y + 1)
  await page.mouse.move(x, y)
  const settled = await page.evaluate(() => (window as unknown as { prices: number[] }).prices.at(-1)!)
  expect(settled).not.toBeCloseTo(held, 6)
})

test('翻到历史出现「回到最新」，点了平滑滚回去、按钮收起', async ({ page }) => {
  const button = page.getByRole('button', { name: '回到最新' })
  await expect(button).toHaveCSS('opacity', '0')
  await wheel(page, { deltaX: -600 })
  await page.waitForTimeout(400)
  await expect(button).toHaveCSS('opacity', '1')
  const count = (await range(page)).count
  await button.click()
  await page.waitForTimeout(700)
  expect((await range(page)).to).toBe(count - 1)
  await expect(button).toHaveCSS('opacity', '0')
})

test('看历史时来新 K 线，画面不被推走（照 TradingView）', async ({ page }) => {
  await wheel(page, { deltaX: -600 })
  await page.waitForTimeout(400)
  const before = await range(page)
  await page.evaluate(() => {
    const { chart, history } = window.harness
    const last = history[history.length - 1]
    chart!.mainSeries().update({ ...last, time: last.time + 60_000, open: last.close, high: last.close, low: last.close, volume: 1 })
  })
  await page.waitForTimeout(300)
  const after = await range(page)
  expect([after.from, after.to]).toEqual([before.from, before.to])
  expect(after.count).toBe(before.count + 1)
})
