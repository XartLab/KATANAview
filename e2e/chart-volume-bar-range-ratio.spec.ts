// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 量程比（#614）：模拟行情 1 分钟蜡烛图上，从指标库加上「量程比」，副图里画出每根柱的量 ÷ 幅度（高 − 低）。
// 断言的是用户看到的：图上那条线的值跟柱子的量、高低对得上，画布上那个位置真的有这条线的颜色。

/** 指标线的颜色（VIOLET）。 */
const COLOR = [154, 111, 224]

test('chart-volume-bar-range-ratio: 从指标库加上「量程比」，副图里是每根柱的量 ÷ 幅度', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.setViewportSize({ width: 680, height: 620 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 600,
    settings: { timeframe: 'M1' },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 50, undefined, {
    timeout: 20_000,
  })
  const previousStudyIds = await page.evaluate(() =>
    window.panelHarness
      .chart()!
      .studyData()
      .map((item) => item.id),
  )

  // 走真实的指标库入口：图上按 / 打开指标库，搜「量程比」、回车添加。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('/')
  await page.getByRole('textbox', { name: '搜索指标' }).fill('量程比')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status').filter({ hasText: '已添加' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.panelHarness.settle())

  // 副图出来了，图例上写着「量程比」。
  await expect(page.locator('.kc-legend.is-pane')).toHaveCount(1)
  await expect(page.locator('.kc-legend.is-pane')).toContainText('量程比')
  expect(
    await page.evaluate(() =>
      window.panelHarness.actions.filter((action) => action.type === 'addLayer').map((action) => action.ref),
    ),
  ).toEqual(['volume-bar-range-ratio'])
  const addedStudyIds = await page.evaluate(
    (previous) =>
      window.panelHarness
        .chart()!
        .studyData()
        .filter((item) => !previous.includes(item.id))
        .map((item) => item.id),
    previousStudyIds,
  )
  expect(addedStudyIds).toHaveLength(1)
  const studyId = addedStudyIds[0]

  // 看用户看到的：副图里那根柱上的值 = 这根柱的量 ÷ 幅度（高 − 低），画布上那个位置是这条线的颜色。
  const sample = () =>
    page.evaluate(
      ({ color, id }) => {
        const chart = window.panelHarness.chart()!
        const bars = chart.mainSeries().bars()
        const data = chart.studyData().find((item) => item.id === id)
        if (!data) return 'no data'
        const pane = chart.panes().find((item) => item.id === data.id)
        if (!pane) return 'no pane'
        const values = data.plots[0].values
        // 找一根看得见、幅度不为 0 的柱（幅度为 0 的柱照源码继承上一根的值，不拿它当参照）。
        const range = chart.visibleLogicalRange()!
        const from = Math.max(1, Math.ceil(range.from))
        let index = Math.min(bars.length - 1, Math.floor(range.to)) - 1
        while (index >= from && bars[index].high === bars[index].low) index--
        if (index < from) return 'no visible bar with a nonzero range'
        const bar = bars[index]
        const value = values[index]
        if (typeof value !== 'number' || !Number.isFinite(value)) return `no finite value at ${index}`
        const expected = bar.volume / (bar.high - bar.low)
        if (!Number.isFinite(expected)) return `no finite reference at ${index}`
        if (Math.abs(value - expected) > Math.abs(expected) * 1e-9 + 1e-9) return `value ${value} is not ${expected}`
        const x = chart.logicalToCoordinate(index)
        const paneY = chart.priceToCoordinate(value, data.id)
        if (x === null || !Number.isFinite(x) || paneY === null || !Number.isFinite(paneY) || pane.height <= 0)
          return 'no visible line coordinates'
        const y = pane.top + paneY
        const canvas = chart.screenshot()
        const scale = canvas.width / chart.element.clientWidth
        const ctx = canvas.getContext('2d')!
        // 线宽 1.5 像素，位置差一点就落在邻近的像素上：看 5×5 里有没有这条线的颜色。
        for (let dx = -2; dx <= 2; dx++)
          for (let dy = -2; dy <= 2; dy++) {
            const at = ctx.getImageData(Math.round(x * scale) + dx, Math.round(y * scale) + dy, 1, 1).data
            if (Math.abs(at[0] - color[0]) <= 8 && Math.abs(at[1] - color[1]) <= 8 && Math.abs(at[2] - color[2]) <= 8)
              return 'ok'
          }
        return `no color at ${index}`
      },
      { color: COLOR, id: studyId },
    )
  await expect.poll(sample, { timeout: 10_000 }).toBe('ok')
  expect(errors).toEqual([])
})
