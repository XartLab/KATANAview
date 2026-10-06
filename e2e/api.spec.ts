import { expect, test } from '@playwright/test'
import { open, range } from './support'

// 坐标与范围接口，语义照 lightweight-charts：y 相对窗格顶边，x 相对图表左边（CSS 像素）；逻辑序号可带小数、可超出数据。

test.beforeEach(async ({ page }) => { await open(page) })

test('价格 ↔ y：互为反函数；高价在上；没有的窗格返回 null', async ({ page }) => {
  const result = await page.evaluate(() => {
    const chart = window.harness.chart!
    const close = window.harness.history.at(-1)!.close
    const y = chart.priceToCoordinate(close)!
    return { y, back: chart.coordinateToPrice(y), top: chart.coordinateToPrice(0)!, bottom: chart.coordinateToPrice(300)!, close, missing: chart.priceToCoordinate(close, 'nope') }
  })
  expect(result.back).toBeCloseTo(result.close, 6)
  expect(result.top).toBeGreaterThan(result.bottom)
  expect(result.missing).toBeNull()
})

test('副图用自己的价格轴：坐标落在那格高度以内', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const chart = window.harness.chart!
    chart.setStudies([{ id: 'rsi', type: 'rsi' }])
    await window.harness.frames(3)
    const pane = chart.panes().find((item) => item.id === 'rsi')!
    return { y: chart.priceToCoordinate(50, 'rsi')!, height: pane.height }
  })
  expect(result.y).toBeGreaterThan(0)
  expect(result.y).toBeLessThan(result.height)
})

test('序号 / 时间 ↔ x：互为反函数；时间要正好是某根的开盘时间，否则 null；未来区域也有序号', async ({ page }) => {
  const result = await page.evaluate(() => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    const index = bars.length - 10
    const x = chart.timeToCoordinate(bars[index].time)!
    return {
      x, logicalX: chart.logicalToCoordinate(index), back: chart.coordinateToLogical(x), time: chart.coordinateToTime(x), expected: bars[index].time,
      between: chart.timeToCoordinate(bars[index].time + 1), future: chart.coordinateToLogical(chart.logicalToCoordinate(bars.length + 2)), count: bars.length,
    }
  })
  expect(result.x).toBeCloseTo(result.logicalX, 6)
  expect(result.back).toBeCloseTo(result.count - 10, 6)
  expect(result.time).toBe(result.expected)
  expect(result.between).toBeNull()
  expect(result.future).toBeCloseTo(result.count + 2, 6)
})

test('设可见范围（序号）：读回来一样，可见的整根也对', async ({ page }) => {
  const logical = await page.evaluate(async () => {
    const chart = window.harness.chart!
    chart.setVisibleLogicalRange({ from: 50.5, to: 100.5 })
    await window.harness.frames(2)
    return chart.visibleLogicalRange()!
  })
  expect(logical.from).toBeCloseTo(50.5, 6)
  expect(logical.to).toBeCloseTo(100.5, 6)
  const visible = await range(page)
  expect([visible.from, visible.to]).toEqual([51, 100])
})

test('设可见范围（时间）：第一根到最后一根正好是给的那两根', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    chart.setVisibleTimeRange({ from: bars[20].time, to: bars[60].time })
    await window.harness.frames(2)
    return { range: chart.visibleTimeRange(), expected: { from: bars[20].time, to: bars[60].time } }
  })
  expect(result.range).toEqual(result.expected)
})

test('单击 / 双击事件：给出那根 K 线、窗格和价格；拖过的不算单击', async ({ page }) => {
  await page.evaluate(() => {
    const events: unknown[] = []
    Object.assign(window, { events })
    const chart = window.harness.chart!
    chart.subscribeClick((event) => events.push({ kind: 'click', ...event }))
    chart.subscribeDblClick((event) => events.push({ kind: 'dbl', ...event }))
  })
  const target = await page.evaluate(() => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    const bar = bars[bars.length - 20]
    return { x: chart.timeToCoordinate(bar.time)!, y: chart.priceToCoordinate(bar.close)!, time: bar.time, price: bar.close }
  })
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await page.mouse.click(box.x + target.x, box.y + target.y)
  await page.mouse.move(box.x + 200, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 260, box.y + 210, { steps: 5 })
  await page.mouse.up()
  await page.mouse.dblclick(box.x + target.x, box.y + target.y)
  const events = await page.evaluate(() => (window as unknown as { events: { kind: string; time: number; pane: string; price: number }[] }).events)
  expect(events.map((event) => event.kind)).toEqual(['click', 'click', 'click', 'dbl'])
  const first = events[0]
  expect(first.time).toBe(target.time)
  expect(first.pane).toBe('main')
  expect(Math.abs(first.price - target.price)).toBeLessThan(1)
})
