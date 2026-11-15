// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { ENGULFING_BEAR, ENGULFING_BULL } from '../src/analysis/script/examples'
import { SIM1, openPanel } from './support'

// 脚本输出的标记（M3，#1993）：指标库「示例」里加「吞没形态」，标记打在形态成立那一根（看涨在低点下方、看跌在高点上方）；
// 悬停出写着脚本名、输出名与值的说明牌，右键「对这个条件挂告警…」打开建提醒窗、价位填标记的价。
// 形态成立的根由页面里按定义另算一遍（不读脚本的输出），行情是本机服务测试车道的模拟行情。

type Rgb = [number, number, number]
const hexRgb = (color: string): Rgb => {
  const value = Number.parseInt(color.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

async function addEngulfing(page: Page) {
  await page.setViewportSize({ width: 1000, height: 600 })
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 960, height: 540 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('/')
  const library = page.getByRole('dialog', { name: '指标' })
  await library.getByRole('group', { name: '来源' }).getByRole('button', { name: '示例' }).click()
  await library.getByRole('option', { name: '吞没形态' }).click()
  await expect(library.getByRole('status')).toHaveText('已添加 吞没形态')
  await page.keyboard.press('Escape')
  // 编译器第一次要下载，给足时间。
  await page.waitForFunction(() => window.panelHarness.chart()!.studyData().length > 0, undefined, { timeout: 30_000 })
}

/** 可见范围里第一根看涨吞没、第一根看跌吞没（按定义另算）：序号、高低点、像素位置。 */
const find = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const range = chart.visibleLogicalRange()!
    const out: Record<
      'bull' | 'bear',
      null | { index: number; low: number; high: number; x: number; lowY: number; highY: number }
    > = {
      bull: null,
      bear: null,
    }
    for (let index = Math.max(1, Math.ceil(range.from) + 2); index < Math.min(bars.length, range.to - 2); index++) {
      const previous = bars[index - 1]
      const bar = bars[index]
      const bull =
        previous.close < previous.open &&
        bar.close > bar.open &&
        bar.open <= previous.close &&
        bar.close >= previous.open
      const bear =
        previous.close > previous.open &&
        bar.close < bar.open &&
        bar.open >= previous.close &&
        bar.close <= previous.open
      const at = {
        index,
        low: bar.low,
        high: bar.high,
        x: chart.logicalToCoordinate(index),
        lowY: chart.priceToCoordinate(bar.low)!,
        highY: chart.priceToCoordinate(bar.high)!,
      }
      if (bull && !out.bull) out.bull = at
      // 图例（左上角）与最高价标注是半透明的，盖在它下面的三角颜色会变：看跌取不在那一块里的。
      if (bear && !out.bear && at.x > 300 && at.highY > 90) out.bear = at
    }
    return out
  })

/** 合成后的画面里，竖条（x ± half，y 从 from 到 to，CSS 像素）里有几个像素是这个颜色（每个通道差 ≤ 6）。 */
const count = (page: Page, rgb: Rgb, region: { x: number; from: number; to: number; half: number }) =>
  page.evaluate(
    ({ rgb, region }) => {
      const chart = window.panelHarness.chart()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const data = canvas
        .getContext('2d')!
        .getImageData(
          Math.round((region.x - region.half) * scale),
          Math.max(0, Math.round(Math.min(region.from, region.to) * scale)),
          Math.round(region.half * 2 * scale),
          Math.max(1, Math.round(Math.abs(region.to - region.from) * scale)),
        ).data
      let hits = 0
      for (let at = 0; at < data.length; at += 4)
        if (rgb.every((value, channel) => Math.abs(data[at + channel] - value) <= 6)) hits++
      return hits
    },
    { rgb, region },
  )

test('chart-script-markers-engulfing', async ({ page }) => {
  await addEngulfing(page)
  const first = await find(page)
  expect(first.bull, '样本里要有看涨吞没').not.toBeNull()
  const bullColor = hexRgb(ENGULFING_BULL)
  const bearColor = hexRgb(ENGULFING_BEAR)
  // 脚本是异步算的，价格轴也随指标加入重新贴合：每次取证都重新取位置，等到看涨的三角出现在形态那一根的低点下方。
  // 看跌（高点上方）的位置由 chart-script.spec.ts 的 chart-script-shapes 断言，这里不重复。
  await expect
    .poll(
      async () => {
        const at = (await find(page)).bull!
        return count(page, bullColor, { x: at.x, from: at.lowY + 3, to: at.lowY + 14, half: 6 })
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(20)
  await page.evaluate(() => window.panelHarness.settle())
  const { bull, bear } = await find(page)
  expect(bear, '样本里要有看跌吞没').not.toBeNull()
  // 三角在形态那一根的低点下方；同一根高点上方没有它的颜色，也没有看跌色的三角。
  expect(
    await count(page, bullColor, { x: bull!.x, from: bull!.lowY + 3, to: bull!.lowY + 14, half: 6 }),
  ).toBeGreaterThan(20)
  await expect
    .poll(() => count(page, bearColor, { x: bull!.x, from: bull!.lowY + 3, to: bull!.lowY + 14, half: 6 }))
    .toBe(0)
  // 看跌：三角在形态那一根的高点上方 4 到 12px，下方（低点之下）没有。
  await expect
    .poll(async () => {
      const at = (await find(page)).bear!
      return count(page, bearColor, { x: at.x, from: at.highY - 14, to: at.highY - 3, half: 6 })
    })
    .toBeGreaterThan(20)
  const low = (await find(page)).bear!
  await expect.poll(() => count(page, bearColor, { x: low.x, from: low.lowY + 3, to: low.lowY + 14, half: 6 })).toBe(0)
})

test('chart-script-markers-hover-and-alert', async ({ page }) => {
  await addEngulfing(page)
  const { bull } = await find(page)
  expect(bull, '样本里要有看涨吞没').not.toBeNull()
  const bullColor = hexRgb(ENGULFING_BULL)
  await expect
    .poll(() => count(page, bullColor, { x: bull!.x, from: bull!.lowY + 3, to: bull!.lowY + 14, half: 6 }), {
      timeout: 30_000,
    })
    .toBeGreaterThan(20)
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  const marker = { x: bull!.x, y: bull!.lowY + 8 }
  // 说明牌：指针在标记上与在标记右边（同一高度）的画面比，差出一块说明牌。
  const region = { x: marker.x, from: bull!.lowY - 70, to: bull!.lowY + 10 }
  const snapshot = (key: string) =>
    page.evaluate(
      ([key, region]) => {
        const chart = window.panelHarness.chart()!
        const canvas = chart.screenshot()
        const scale = canvas.width / chart.element.clientWidth
        const image = canvas
          .getContext('2d')!
          .getImageData(
            Math.round((region.x - 80) * scale),
            Math.round(region.from * scale),
            Math.round(160 * scale),
            Math.round((region.to - region.from) * scale),
          )
        ;(window as unknown as Record<string, ImageData>)[key as string] = image
      },
      [key, region] as const,
    )
  await page.mouse.move(box.x + marker.x + 90, box.y + marker.y)
  await page.evaluate(() => window.panelHarness.settle())
  await snapshot('away')
  await page.mouse.move(box.x + marker.x, box.y + marker.y)
  await page.evaluate(() => window.panelHarness.settle())
  await snapshot('on')
  const hit = await page.evaluate(([x, y]) => window.panelHarness.chart()!.hitAt(x, y), [marker.x, marker.y])
  expect(hit).toMatch(/^mark:study:.+:0:\d+$/)
  const tooltip = `Engulfing · Bullish · ${Number(bull!.low.toPrecision(6))}`
  await expect.poll(() => page.evaluate((id) => window.panelHarness.chart()!.hitInfo(id)?.tooltip, hit!)).toBe(tooltip)
  await expect(page.locator('.kc-live-chart canvas').nth(1)).toHaveCSS('cursor', 'pointer')
  // 差出的像素：说明牌大约 160 × 22 CSS 像素，十字线的竖线只有 1 × 70；按 CSS 像素折算后要远多于十字线。
  const changed = await page.evaluate(() => {
    const w = window as unknown as Record<string, ImageData>
    let diff = 0
    for (let at = 0; at < w.on.data.length; at += 4)
      if (Math.abs(w.on.data[at] - w.away.data[at]) + Math.abs(w.on.data[at + 1] - w.away.data[at + 1]) > 12) diff++
    const scale = w.on.width / 160
    return diff / (scale * scale)
  })
  expect(changed, '悬停出一块说明牌').toBeGreaterThan(600)

  // 右键标记：菜单最前面有「对这个条件挂告警…」，点了打开建提醒窗，价位填那一根的低点。
  await page.mouse.click(box.x + marker.x, box.y + marker.y, { button: 'right' })
  const item = page.getByRole('menuitem', { name: /^对这个条件挂告警…/ })
  await expect(item).toBeVisible()
  await item.click()
  await expect
    .poll(() => page.evaluate(() => window.panelHarness.dialogs))
    .toEqual([{ type: 'alert', symbol: SIM1, price: bull!.low }])
})
