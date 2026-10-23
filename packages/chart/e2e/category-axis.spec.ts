// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open } from './support'

// 类目轴（#249）：类目按次序编号当 Bar.time，timeFormatter 写类目名，图型 histogram 从零线起画柱。
// 断言用户看到的：横轴文字是类目名、柱的颜色与位置（读画布像素）、悬停时横轴标签写类目名而价格轴标签写这根柱的值。

const NAMES = ['周一', '周二', '周三', '周四', '周五']
const VALUES = [30, -20, 0, 50, -40]
const UP = '#00c853'
const DOWN = '#d50000'

type Drawn = { text: string; x: number; y: number }

/** 记下之后画布上画的每一段字（位置是 CSS 像素）。 */
async function spy(page: Page) {
  await page.evaluate(() => {
    const drawn: { text: string; x: number; y: number }[] = []
    Object.assign(window, { drawnText: drawn })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, ...rest: [number?]) {
      const scale = this.canvas.width / this.canvas.getBoundingClientRect().width
      drawn.push({ text: String(text), x: x / scale, y: y / scale })
      return original.call(this, text, x, y, ...rest)
    }
  })
}

const drawnNow = (page: Page) =>
  page.evaluate(() => [...(window as unknown as { drawnText: { text: string; x: number; y: number }[] }).drawnText])

/** 清掉已记的，等几帧，读出这之后画的字。 */
async function redraw(page: Page): Promise<Drawn[]> {
  await page.evaluate(async () => {
    ;(window as unknown as { drawnText: unknown[] }).drawnText.length = 0
    window.harness.chart!.applyOptions({})
    await window.harness.frames(3)
  })
  return drawnNow(page)
}

async function mountCategories(page: Page, patch: object = {}) {
  await open(page, {
    seriesType: 'histogram',
    maxima: 'off',
    grid: 'horizontal',
    volume: { visible: false },
    lastPrice: { line: false, label: 'off', countdown: false },
    crosshair: { snap: 'strong' },
    timeScale: { rightOffset: 0, maxBarSpacing: 200 },
    colors: { up: UP, down: DOWN },
    ...patch,
  })
  await spy(page)
  await page.evaluate(
    async ({ names, values }) => {
      const chart = window.harness.chart!
      chart.applyOptions({
        timeFormatter: (time) => names[time] ?? '',
        priceFormatter: (value) => `${value} USDT`,
      })
      chart.mainSeries().setData(
        values.map((value, time) => ({
          time,
          open: 0,
          high: Math.max(0, value),
          low: Math.min(0, value),
          close: value,
          volume: 0,
        })),
      )
      chart.fitContent()
      await window.harness.frames(3)
    },
    { names: NAMES, values: VALUES },
  )
}

/** 第 index 根柱中线的 x、值 value 与零线的 y（CSS 像素，相对画布）。 */
const geometry = (page: Page, index: number, value: number) =>
  page.evaluate(
    ({ index, value }) => {
      const chart = window.harness.chart!
      return {
        x: chart.timeToCoordinate(index)!,
        y: chart.priceToCoordinate(value)!,
        zero: chart.priceToCoordinate(0)!,
        paneHeight: chart.panes()[0].height,
      }
    },
    { index, value },
  )

/** 画布 (x, y)（CSS 像素，相对画布）处的像素颜色（十六进制），取主层画布。 */
const pixel = (page: Page, x: number, y: number) =>
  page.evaluate(
    ({ x, y }) => {
      const canvas = document.querySelectorAll('canvas')[0]
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const [r, g, b] = canvas.getContext('2d')!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
      return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
    },
    { x, y },
  )

test('横轴写类目名，不写日期', async ({ page }) => {
  await mountCategories(page)
  const texts = await redraw(page)
  const { paneHeight } = await geometry(page, 0, 0)
  const axis = texts.filter((item) => item.y > paneHeight).map((item) => item.text)
  expect(axis.length).toBeGreaterThan(0)
  expect(axis.every((text) => NAMES.includes(text))).toBe(true)
  expect(axis).toContain('周一')
})

test('柱从零线起：正的往上涨色、负的往下跌色，反方向一侧是空的', async ({ page }) => {
  await mountCategories(page)
  const up = await geometry(page, 0, 30)
  const down = await geometry(page, 1, -20)
  expect(await pixel(page, up.x, (up.y + up.zero) / 2)).toBe(UP)
  expect(await pixel(page, up.x, up.zero + 8)).not.toBe(UP)
  expect(await pixel(page, down.x, (down.y + down.zero) / 2)).toBe(DOWN)
  expect(await pixel(page, down.x, down.zero - 8)).not.toBe(DOWN)
})

test('悬停：横轴标签写类目名，价格轴标签写这根柱的值（十字线吸到柱顶）', async ({ page }) => {
  await mountCategories(page)
  const { x, y, paneHeight } = await geometry(page, 3, 50)
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await page.mouse.move(box.x + x, box.y + y + 6)
  const texts = await redraw(page)
  // 横轴上的标签：类目名；没有「多久之前」那一行。
  const timeLabel = texts.filter((item) => item.y > paneHeight && item.text === '周四')
  expect(timeLabel.length).toBeGreaterThan(0)
  expect(texts.some((item) => /前|ago/.test(item.text))).toBe(false)
  // 价格轴上的标签：这根柱的值（带宿主给的写法）。
  expect(texts.map((item) => item.text)).toContain('50 USDT')
  // 换到负值那根：标签跟着变。
  const low = await geometry(page, 4, -40)
  await page.mouse.move(box.x + low.x, box.y + low.y - 6)
  const after = await redraw(page)
  expect(after.map((item) => item.text)).toEqual(expect.arrayContaining(['周五', '-40 USDT']))
})
