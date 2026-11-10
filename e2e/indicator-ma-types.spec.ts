// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import type { Bar } from '../packages/chart/src/model/types'
import { movingAverage } from '../packages/chart/src/studies/moving-averages'
import { SIM1, openPanel } from './support'

// 均线类型（#674）：在设置栏里把布林带的均线类型从 SMA 改成 WMA，画布上的中轨挪到 WMA 的值上。
// 看用户看到的：挑 SMA 与 WMA 在屏幕上差得最远的几根，中轨颜色的像素先在 SMA 的纵坐标上、改完在 WMA 的纵坐标上，旧位置不再是。
// 值用包里的均线函数在测试这头对着页面里同一份 K 线算；算法对不对由 moving-average-types.test.ts 的手算值管。

const BASIS = '#e85a12'

async function open(page: Page) {
  await page.setViewportSize({ width: 1200, height: 600 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1100,
    height: 500,
    toolbar: true,
    settingsWindow: true,
    settings: { timeframe: 'M1' },
    layers: [{ id: 'bb', ref: 'bollinger', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 120, undefined, {
    timeout: 20_000,
  })
}

/** 每个点 (序号, 价格) 附近 5×5 像素里有没有中轨的颜色，返回命中的比例。 */
const hitRate = (page: Page, points: { index: number; price: number }[]) =>
  page.evaluate(
    ({ points, color }) => {
      const chart = window.panelHarness.chart()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const g = canvas.getContext('2d')!
      const probe = document.createElement('canvas').getContext('2d')!
      probe.fillStyle = color
      probe.fillRect(0, 0, 1, 1)
      const want = [...probe.getImageData(0, 0, 1, 1).data]
      const hits = points.filter((point) => {
        const x = Math.round(chart.logicalToCoordinate(point.index)! * scale)
        const y = Math.round(chart.priceToCoordinate(point.price)! * scale)
        const box = g.getImageData(x - 2, y - 2, 5, 5).data
        for (let p = 0; p < box.length; p += 4)
          if (Math.max(Math.abs(box[p] - want[0]), Math.abs(box[p + 1] - want[1]), Math.abs(box[p + 2] - want[2])) < 40)
            return true
        return false
      })
      return hits.length / points.length
    },
    { points, color: BASIS },
  )

test('indicator-ma-types：布林带均线类型 SMA → WMA，中轨在画布上挪到 WMA 的值上', async ({ page }) => {
  await open(page)
  const bars: readonly Bar[] = await page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars())
  // 中轨 = 收盘价的 20 根均线；直接用均线函数算，不经指标定义：指标定义没读均线类型时，这里的 WMA 照样是 WMA，检查就会失败。
  const basis = (type: string) =>
    movingAverage(
      type,
      bars.map((bar) => bar.close),
      20,
      bars.map((bar) => bar.volume),
    )
  const sma = basis('sma')
  const wma = basis('wma')
  const range = await page.evaluate(() => window.panelHarness.chart()!.visibleLogicalRange()!)
  // 两种均线在屏幕上差得最远的 8 根（彼此隔开），差不到 8px 的不要：离得太近分不出画在哪个上。
  const pixelGap = await page.evaluate(
    ({ pairs }) =>
      pairs.map(([index, a, b]) => {
        const chart = window.panelHarness.chart()!
        return { index, gap: Math.abs(chart.priceToCoordinate(a)! - chart.priceToCoordinate(b)!) }
      }),
    {
      pairs: bars
        .map((_, index) => [index, sma[index], wma[index]] as const)
        .filter(
          ([index, a, b]) =>
            index > Math.ceil(range.from) + 3 && index < Math.floor(range.to) - 3 && a !== null && b !== null,
        ) as [number, number, number][],
    },
  )
  const chosen: number[] = []
  for (const { index } of pixelGap.filter((item) => item.gap >= 8).sort((a, b) => b.gap - a.gap))
    if (chosen.length < 8 && chosen.every((other) => Math.abs(other - index) > 2)) chosen.push(index)
  expect(chosen.length, '可见范围里要有 SMA 与 WMA 分得开的几根').toBeGreaterThanOrEqual(5)
  const at = (values: (number | null)[]) => chosen.map((index) => ({ index, price: values[index]! }))

  await expect.poll(() => hitRate(page, at(sma)), { timeout: 5_000 }).toBeGreaterThan(0.7)
  expect(await hitRate(page, at(wma)), '还是 SMA 时，WMA 的位置上不应有中轨').toBeLessThan(0.3)

  await page.locator('.kc-tool[aria-label="设置"]').click()
  await page.locator('.kc-dock-object.is-menu').click()
  await page
    .getByRole('menu', { name: /设置对象/ })
    .getByRole('menuitemcheckbox', { name: /布林带/ })
    .click()
  await page.locator('.kc-dock').getByRole('combobox', { name: '均线类型' }).click()
  await page.getByRole('option', { name: 'WMA', exact: true }).click()

  await expect.poll(() => hitRate(page, at(wma)), { timeout: 5_000 }).toBeGreaterThan(0.7)
  expect(await hitRate(page, at(sma)), '改成 WMA 后，SMA 的位置上不应再有中轨').toBeLessThan(0.3)
  await expect(page.locator('.kc-legend')).toContainText('BB 20 2 收盘 WMA')
})
