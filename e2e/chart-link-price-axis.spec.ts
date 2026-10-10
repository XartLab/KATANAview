import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 链接价格轴（#233）：测试台里并排两张图（harness 是第一张、harness2 是第二张），同组。
// 断言用户看得到的：拖第一张的价格轴（真实鼠标）以后，另一张价格轴上各处的价格（顶、中、底）是不是跟着变成一样。

const A = 'harness'
const B = 'harness2'
const SIM2 = 'SIM2USDT.P@sim'

async function openPair(page: Page, options: { a?: boolean; b?: boolean; peerSymbol?: string | null } = {}) {
  const { a = true, b = true, peerSymbol } = options
  await page.setViewportSize({ width: 900, height: 360 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    group: 'A',
    width: 420,
    height: 300,
    settings: { timeframe: 'M1', linkPriceAxis: a },
    peer: {
      ...(peerSymbol === undefined ? {} : { symbol: peerSymbol }),
      settings: { timeframe: 'M1', linkPriceAxis: b },
    },
  })
  await page.waitForFunction(
    ([x, y]) => [x, y].every((id) => (window.panelHarness.chart(id)?.mainSeries().bars().length ?? 0) > 40),
    [A, B],
    { timeout: 20_000 },
  )
  await settle(page)
}

const settle = (page: Page) => page.evaluate(() => window.panelHarness.settle())

/** id 那张价格轴上顶、中、底三处的价格（用户看到的轴刻度由它决定）。 */
const axisPrices = (page: Page, id: string) =>
  page.evaluate((id) => {
    const chart = window.panelHarness.chart(id)!
    const height = chart.panes()[0].height
    return [0, height / 2, height].map((y) => chart.coordinateToPrice(y)!)
  }, id)

/** 真实鼠标在 id 那张图的价格轴上往下拖 dy 像素。 */
async function dragAxis(page: Page, id: string, dy: number) {
  const box = await page.evaluate((id) => {
    const rect = window.panelHarness.chart(id)!.element.getBoundingClientRect()
    return { x: rect.left + rect.width - 30, y: rect.top + 120 }
  }, id)
  await page.mouse.move(box.x, box.y)
  await page.mouse.down()
  await page.mouse.move(box.x, box.y + dy, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  await settle(page)
}

const close = (a: number[], b: number[]) => a.every((value, k) => Math.abs(value - b[k]) / Math.abs(value) < 1e-6)

test('两张同组同品种的图都开了：拖一张的价格轴，另一张的价格轴跟着一样', async ({ page }) => {
  await openPair(page)
  const before = await axisPrices(page, B)
  await dragAxis(page, A, 100)
  const dragged = await axisPrices(page, A)
  expect(close(dragged, before)).toBe(false)
  await expect.poll(async () => close(await axisPrices(page, B), dragged)).toBe(true)

  // 反过来拖第二张，第一张跟着。
  await dragAxis(page, B, -80)
  const second = await axisPrices(page, B)
  expect(close(second, dragged)).toBe(false)
  await expect.poll(async () => close(await axisPrices(page, A), second)).toBe(true)
})

test('另一张没开：不联动；自己没开：拖了也不带动别人', async ({ page }) => {
  await openPair(page, { b: false })
  const before = await axisPrices(page, B)
  await dragAxis(page, A, 100)
  expect(close(await axisPrices(page, A), before)).toBe(false)
  expect(close(await axisPrices(page, B), before)).toBe(true)
  await dragAxis(page, B, 60)
  const moved = await axisPrices(page, B)
  expect(close(moved, before)).toBe(false)
  expect(close(await axisPrices(page, A), moved)).toBe(false)
})

test('品种不同：不联动', async ({ page }) => {
  await openPair(page, { peerSymbol: SIM2 })
  const before = await axisPrices(page, B)
  await dragAxis(page, A, 100)
  expect(close(await axisPrices(page, A), before)).toBe(false)
  expect(close(await axisPrices(page, B), before)).toBe(true)
})
