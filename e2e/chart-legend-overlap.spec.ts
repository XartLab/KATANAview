import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图例与图上的东西不重叠（#218）：窄面板里图例不伸进右边的价格轴。
// 不拍截图：量用户看到的位置——图例各行在页面里的矩形（DOM），价格轴从哪里开始（引擎报的右价格轴宽）。
// 模拟行情下固定在 2026-10-08 03:00 UTC。

async function openChart(page: Page, width: number, settings: Record<string, unknown> = {}) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width, height: 360, settings })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

/** 图（引擎画布）在页面里的矩形、右价格轴的宽，和主图例各行的矩形（页面坐标）。 */
const layoutOf = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const frame = chart.element.getBoundingClientRect()
    const rows = [...document.querySelectorAll('.kc-legend:not(.is-pane) .kc-legend-row')].map((row) => {
      const box = row.getBoundingClientRect()
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
    })
    return { frame: { left: frame.left, top: frame.top, right: frame.right }, axis: chart.panes()[0].right, rows }
  })

test('窄面板：图例各行都在右价格轴的左边，写不下就换行', async ({ page }) => {
  await openChart(page, 420)
  // 价格轴的宽随字体到齐、刻度变，图例跟着它的宽重排（React 更新晚一两帧），所以等它们对上。
  await expect
    .poll(async () => {
      const { frame, axis, rows } = await layoutOf(page)
      return axis > 40 && rows.length > 0 && rows.every((row) => row.right <= frame.right - axis)
    })
    .toBe(true)
  // 一行写不下：品种行换成了不止一行（一行是 18px 高）。
  const { rows } = await layoutOf(page)
  expect(rows[0].bottom - rows[0].top).toBeGreaterThan(18)
  // 宽的面板里还是一行。
  await openChart(page, 900)
  const wide = await layoutOf(page)
  expect(wide.rows[0].bottom - wide.rows[0].top).toBe(18)
})
