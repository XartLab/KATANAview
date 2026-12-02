// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { waitFrames, open, range, span, stable, wheel } from './support'
import type { Page } from '@playwright/test'

/** 可见时间范围停稳（缓动走完）。 */
const settledRange = (page: Page) => stable(page, () => range(page))
/** 画布内容停稳（价格轴的自动缩放缓动走完）。 */
const settledCanvas = (page: Page) =>
  stable(page, () => page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => c.toDataURL()).join('|')))

// 操作手感（照 OpenMarket）与导航（照 TradingView）。在 1.75 倍（用户屏幕）跑。

test.beforeEach(async ({ page }) => {
  await open(page)
  await page.evaluate(() => window.harness.chart!.zoom(3))
  await settledRange(page)
})

test('鼠标滚轮：往下滚缩小，看到更多 K 线', async ({ page }) => {
  const before = await range(page)
  for (let k = 0; k < 3; k++) await wheel(page, { deltaY: 300 })
  await expect.poll(async () => span(await range(page))).toBeGreaterThan(span(before))
})

test('触控板捏合（带 Ctrl、没按 Ctrl 键）比同样增量的滚轮缩得多；真按着 Ctrl 按普通滚轮算', async ({ page }) => {
  const start = span(await range(page))
  await wheel(page, { deltaY: 20, ctrlKey: true })
  await settledRange(page)
  const pinched = span(await range(page)) - start
  await page.evaluate(() => window.harness.chart!.resetView())
  await page.evaluate(() => window.harness.chart!.zoom(3))
  await settledRange(page)
  const again = span(await range(page))
  await page.keyboard.down('Control')
  await wheel(page, { deltaY: 20, ctrlKey: true })
  await page.keyboard.up('Control')
  await settledRange(page)
  const held = span(await range(page)) - again
  expect(pinched).toBeGreaterThan(3)
  expect(held).toBeLessThan(pinched)
})

test('resetTimeScale：间距和右侧留白回默认，价格轴不跟着回自动', async ({ page }) => {
  const fitted = span(await range(page))
  await page.evaluate(() => {
    const chart = window.harness.chart!
    const range = chart.visiblePriceRange()!
    chart.setVisiblePriceRange({ low: range.low, high: range.high - (range.high - range.low) / 4 })
    chart.scrollBars(-30)
  })
  expect(await page.evaluate(() => window.harness.chart!.autoScale())).toBe(false)
  await page.evaluate(() => window.harness.chart!.resetTimeScale())
  // 缩放（zoom 3 之后）的间距回到默认，比放大着时看到的更多根；价格轴仍是手动。
  await expect.poll(async () => span(await range(page))).toBeGreaterThan(fitted)
  expect(await page.evaluate(() => window.harness.chart!.autoScale())).toBe(false)
  await page.evaluate(() => window.harness.chart!.resetView())
  await expect.poll(() => page.evaluate(() => window.harness.chart!.autoScale())).toBe(true)
})

test('触控板横滑：平移到更早的 K 线', async ({ page }) => {
  const before = await range(page)
  await wheel(page, { deltaX: -120 })
  await expect.poll(async () => (await range(page)).to).toBeLessThan(before.to)
})

test('慢慢横拖时价格轴基本不动（包络）；松手后回到贴合', async ({ page }) => {
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  const y = box.y + box.height * 0.4
  let x = box.x + box.width * 0.2
  await page.evaluate(() => {
    const prices: number[] = []
    Object.assign(window, { prices })
    window.harness.chart!.subscribeCrosshair((event) => {
      if (event.price !== null) prices.push(event.price)
    })
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.evaluate(() => {
    ;(window as unknown as { prices: number[] }).prices.length = 0
  })
  for (let k = 0; k < 120; k++) {
    x += 4
    await page.mouse.move(x, y)
    await waitFrames(page, 1)
  }
  const prices = await page.evaluate(() => (window as unknown as { prices: number[] }).prices)
  const changes = prices.slice(1).filter((price, index) => Math.abs(price - prices[index]) > 1e-6).length
  // 这段录制数据上实测：不带包络 120 帧里约 34 帧价格轴在变，带包络约 9 帧（只在出界时扩）。
  expect(changes).toBeLessThan(prices.length * 0.2)
  const lastPrice = () => page.evaluate(() => (window as unknown as { prices: number[] }).prices.at(-1)!)
  const held = await stable(page, lastPrice)
  await page.mouse.up()
  await stable(page, () => page.evaluate(() => window.harness.chart!.visiblePriceRange()))
  await page.mouse.move(x, y + 1)
  await page.mouse.move(x, y)
  const settled = await page.evaluate(() => (window as unknown as { prices: number[] }).prices.at(-1)!)
  expect(settled).not.toBeCloseTo(held, 6)
})

test('翻到历史出现「回到最新」，点了平滑滚回去、按钮收起', async ({ page }) => {
  const button = page.getByRole('button', { name: 'Scroll to latest bar' })
  await expect(button).toHaveCSS('opacity', '0')
  await wheel(page, { deltaX: -600 })
  await expect(button).toHaveCSS('opacity', '1')
  const count = (await range(page)).count
  await button.click()
  await expect.poll(async () => (await range(page)).to).toBe(count - 1)
  await expect(button).toHaveCSS('opacity', '0')
})

test('看历史时来新 K 线，画面不被推走（照 TradingView）', async ({ page }) => {
  await wheel(page, { deltaX: -600 })
  const before = await settledRange(page)
  await page.evaluate(() => {
    const { chart, history } = window.harness
    const last = history[history.length - 1]
    chart!
      .mainSeries()
      .update({ ...last, time: last.time + 60_000, open: last.close, high: last.close, low: last.close, volume: 1 })
  })
  await expect.poll(async () => (await range(page)).count).toBe(before.count + 1)
  const after = await settledRange(page)
  expect([after.from, after.to]).toEqual([before.from, before.to])
})

test('左价格轴：上下拖拉伸、双击回自动；拖动只改左轴上的序列，主序列不动', async ({ page }) => {
  await page.evaluate(async () => {
    window.harness.chart!.addSeries('line', { color: '#4fa3ff', priceScaleId: 'left' }).setData(window.harness.cvd)
    await window.harness.frames(3)
  })
  // 左轴出来时绘图区变窄、可见的那段变了，自动缩放要缓动一会儿。
  await settledCanvas(page)
  /** 主层画布上序列颜色（#4fa3ff）的像素占的竖向范围（设备像素）。 */
  const extent = () =>
    page.evaluate(() => {
      const canvas = document.querySelectorAll('canvas')[0]
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let top = Infinity
      let bottom = -Infinity
      for (let at = 0; at < data.length; at += 4) {
        if (Math.abs(data[at] - 0x4f) < 8 && Math.abs(data[at + 1] - 0xa3) < 8 && Math.abs(data[at + 2] - 0xff) < 8) {
          const y = Math.floor(at / 4 / canvas.width)
          top = Math.min(top, y)
          bottom = Math.max(bottom, y)
        }
      }
      return bottom - top
    })
  const main = () => page.evaluate(() => window.harness.chart!.priceToCoordinate(window.harness.history.at(-1)!.close))
  const before = await extent()
  const mainBefore = await main()
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  const left = await page.evaluate(() => window.harness.chart!.panes()[0].left)
  expect(left).toBeGreaterThan(40)
  // 在左轴中间往下拖：范围拉大，左轴上的线变矮（跟右轴一样）。
  await page.mouse.move(box.x + left / 2, box.y + 150)
  await page.mouse.down()
  await page.mouse.move(box.x + left / 2, box.y + 250, { steps: 10 })
  await page.mouse.up()
  await settledCanvas(page)
  const stretched = await extent()
  expect(stretched).toBeLessThan(before * 0.8)
  expect(await main()).toBeCloseTo(mainBefore!, 0)
  await page.mouse.dblclick(box.x + left / 2, box.y + 150)
  await expect.poll(async () => Math.abs((await extent()) - before)).toBeLessThan(4)
})

test('主图价格轴的自动缩放变了就通知宿主：拖价格轴转手动，双击回自动，宿主改选项也通知', async ({ page }) => {
  await page.evaluate(() => {
    const seen: boolean[] = []
    Object.assign(window, { seen })
    window.harness.chart!.subscribeAutoScale((on) => seen.push(on))
  })
  const state = () =>
    page.evaluate(() => ({
      now: window.harness.chart!.autoScale(),
      seen: (window as unknown as { seen: boolean[] }).seen,
    }))
  expect(await state()).toEqual({ now: true, seen: [] })
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  const axisX = box.x + box.width - 25
  // 在价格轴上往下拖：转手动，发一次 false。
  await page.mouse.move(axisX, box.y + 150)
  await page.mouse.down()
  await page.mouse.move(axisX, box.y + 250, { steps: 10 })
  await page.mouse.up()
  await expect.poll(state).toEqual({ now: false, seen: [false] })
  // 双击价格轴：回自动，发一次 true。
  await page.mouse.dblclick(axisX, box.y + 150)
  await expect.poll(state).toEqual({ now: true, seen: [false, true] })
  // 竖直拖图也转手动。
  await page.mouse.move(box.x + 200, box.y + 150)
  await page.mouse.down()
  await page.mouse.move(box.x + 200, box.y + 260, { steps: 10 })
  await page.mouse.up()
  await expect.poll(state).toEqual({ now: false, seen: [false, true, false] })
  // 宿主用选项改：同样通知（宿主拿自己存的值比，一样就不用理）。
  await page.evaluate(() => window.harness.chart!.applyOptions({ priceScale: { autoScale: true } }))
  await expect.poll(state).toEqual({ now: true, seen: [false, true, false, true] })
})

test('有左价格轴时坐标相对绘图区：单击事件的 x、序号 → x 都从左轴右边量起', async ({ page }) => {
  await page.evaluate(async () => {
    window.harness.chart!.addSeries('line', { priceScaleId: 'left' }).setData(window.harness.cvd)
    await window.harness.frames(3)
  })
  const left = await page.evaluate(() => window.harness.chart!.panes()[0].left)
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await page.evaluate(() => {
    ;(window as unknown as { clicks: unknown[] }).clicks = []
    window.harness.chart!.subscribeClick((event) => (window as unknown as { clicks: unknown[] }).clicks.push(event))
  })
  await page.mouse.click(box.x + left + 100, box.y + 100)
  const result = await page.evaluate(() => {
    const event = (window as unknown as { clicks: { x: number; logical: number }[] }).clicks[0]
    return { x: event.x, back: window.harness.chart!.logicalToCoordinate(event.logical) }
  })
  expect(result.x).toBeCloseTo(100, 0)
  expect(result.back).toBeCloseTo(100, 0)
})
