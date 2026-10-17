// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open } from './support'

// 现价标签关着、只给了名字时，价格轴上现价那一行画一块只写名字的标签（#294，照 TradingView 商品代码里单选「名称」）。
// 断言用户看到的：把画布上画的每一段字连同位置记下来，看名字画在价格轴上、现价那一行，价格没有画；名字与标签都开时名字仍在标签上、价格也在。

const NAME = 'SIM1USDT.P'

type Drawn = { text: string; x: number; y: number }

/** 记下之后画布上画的每一段字（位置是画布坐标，除以 dpr 是 CSS 像素）。 */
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

/** 清掉已记的，等几帧（先让引擎按现在的选项重画一遍），读出这之后画的字。 */
async function drawn(page: Page, action: () => Promise<void>): Promise<Drawn[]> {
  await action()
  await page.evaluate(async () => {
    window.harness.chart!.applyOptions({})
    await window.harness.frames(3)
    ;(window as unknown as { drawnText: unknown[] }).drawnText.length = 0
    window.harness.chart!.applyOptions({})
    await window.harness.frames(3)
  })
  return page.evaluate(() => [...(window as unknown as { drawnText: Drawn[] }).drawnText])
}

const geometry = (page: Page) =>
  page.evaluate(() => {
    const chart = window.harness.chart!
    const close = window.harness.history.at(-1)!.close
    const pane = chart.panes()[0]
    return {
      close,
      y: pane.top + (chart.priceToCoordinate(close) ?? NaN),
      axisX: chart.element.clientWidth - pane.right,
      price: chart
        .mainSeries()
        .bars()
        .at(-1)!
        .close.toFixed(chart.options().precision ?? 2),
    }
  })

test.beforeEach(async ({ page }) => {
  await open(page, { maxima: 'off', lastPrice: { line: true, label: 'off', name: null } })
  await spy(page)
})

test('现价标签关着、给了名字：价格轴上现价那一行写名字，不写价格', async ({ page }) => {
  const set = (patch: object) => async () => page.evaluate((next) => window.harness.chart!.applyOptions(next), patch)
  const before = await drawn(page, set({ lastPrice: { name: null } }))
  expect(before.map((item) => item.text)).not.toContain(NAME)
  const after = await drawn(page, set({ lastPrice: { name: NAME } }))
  const { y, axisX, price } = await geometry(page)
  const name = after.filter((item) => item.text === NAME)
  expect(name).toHaveLength(1)
  // 画在价格轴那一列里（右边），竖向在现价那一行（标签高 18px 左右，可能被让位，留半个标签再多一点）。
  expect(name[0].x).toBeGreaterThan(axisX - 2)
  expect(Math.abs(name[0].y - y)).toBeLessThan(14)
  // 价格不写在标签上（价格轴的刻度是整齐的价位，不会正好是最新价）。
  expect(after.map((item) => item.text)).not.toContain(price)
  // 'line' 模式（只开横线）同样。
  const lineOnly = await drawn(page, set({ lastPrice: { name: NAME, label: 'line', line: true } }))
  expect(lineOnly.filter((item) => item.text === NAME)).toHaveLength(1)
})

test('名字和标签都开：名字仍在标签上，价格也在；名字清掉就只剩价格', async ({ page }) => {
  const set = (patch: object) => async () => page.evaluate((next) => window.harness.chart!.applyOptions(next), patch)
  const both = await drawn(page, set({ lastPrice: { label: 'both', name: NAME } }))
  const { price } = await geometry(page)
  expect(both.map((item) => item.text)).toEqual(expect.arrayContaining([NAME, price]))
  const noName = await drawn(page, set({ lastPrice: { label: 'both', name: null } }))
  expect(noName.map((item) => item.text)).toContain(price)
  expect(noName.map((item) => item.text)).not.toContain(NAME)
})

test('名字标签的颜色跟现价标签一样，价格轴按名字放宽', async ({ page }) => {
  const labelColor = (patch: object) =>
    page.evaluate(async (next) => {
      window.harness.chart!.applyOptions(next)
      await window.harness.frames(3)
      const chart = window.harness.chart!
      const canvas = document.querySelectorAll('canvas')[0]
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const pane = chart.panes()[0]
      const y = pane.top + (chart.priceToCoordinate(window.harness.history.at(-1)!.close) ?? 0)
      const x = chart.element.clientWidth - pane.right + 10
      const [r, g, b] = canvas.getContext('2d')!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
      return { color: [r, g, b], width: pane.right }
    }, patch)
  const priceLabel = await labelColor({ lastPrice: { label: 'label', name: null } })
  const nameLabel = await labelColor({ lastPrice: { label: 'off', name: NAME } })
  expect(nameLabel.color).toEqual(priceLabel.color)
  // 名字比价格长：只开名字时轴放得下它。
  expect(nameLabel.width).toBeGreaterThan(priceLabel.width)
})
