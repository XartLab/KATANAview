// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import type { ChartOptions, DeepPartial } from '../src'
import { LINE } from './harness/heatmap-scene'
import { open } from './support'

// 截图对比：图型、极值标注、价格轴最高 / 最低、指标与副图。数据是录下的真实行情，倒计时与脉冲关掉。
// 热力图 GPU 层另有一张：喂的是一组已知的挂单量（e2e/harness/heatmap-scene.ts），看热力、底色、气泡的样子。
const SCENES: [string, DeepPartial<ChartOptions>, { spacing?: number }][] = [
  ['candles', {}, {}],
  ['candles-zoomed', {}, { spacing: 30 }],
  ['hollow-zoomed', { seriesType: 'hollow' }, { spacing: 30 }],
  ['line', { seriesType: 'line' }, {}],
  ['high-low', { highLow: 'both' }, {}],
  ['swing', { maxima: 'advanced' }, {}],
]

for (const [name, options, setup] of SCENES) {
  test(name, async ({ page }) => {
    await open(page, options, setup)
    await expect(page).toHaveScreenshot(`${name}.png`)
  })
}

test('studies', async ({ page }) => {
  await open(page)
  await page.evaluate(() =>
    window.harness.chart!.setStudies([
      { id: 'ema', type: 'ema' },
      { id: 'rsi', type: 'rsi' },
    ]),
  )
  await expect(page).toHaveScreenshot('studies.png')
})

// 隐藏图型：主图不画价格，只剩 EMA、成交量和价格轴（价格轴仍按 K 线的高低缩放）。
test('hidden', async ({ page }) => {
  await open(page, { seriesType: 'hidden' })
  await page.evaluate(() => window.harness.chart!.setStudies([{ id: 'ema', type: 'ema' }]))
  await expect(page).toHaveScreenshot('hidden.png')
})

test('price-lines', async ({ page }) => {
  await open(page)
  await page.evaluate(async () => {
    const chart = window.harness.chart!
    const close = window.harness.history.at(-1)!.close
    chart.createPriceLine({ price: close - 120, color: '#4fa3ff', title: '委托', lineStyle: 'dashed' })
    chart.createPriceLine({ price: close - 250, color: '#ffc03a', title: '持仓', lineStyle: 'solid', lineWidth: 2 })
    chart.createPriceLine({ price: close + 40, color: '#ff5a5a', title: '告警', lineStyle: 'dotted' })
    await window.harness.frames(3)
  })
  await expect(page).toHaveScreenshot('price-lines.png')
})

test('heatmap-layer', async ({ page }) => {
  await page.goto('/heatmap.html')
  await page.evaluate(async () => {
    await window.heat.draw()
  })
  await expect(page.locator('#stage')).toHaveScreenshot('heatmap-layer.png')
})

test('heatmap-terrain', async ({ page }) => {
  await page.goto('/heatmap.html')
  // 一个气泡浮在墙前的空地上（档 97），一个浮在最高那堵墙上（档 100）；一条线沿档 100 的墙顶走、在 20 秒跨到档 101 再走、
  // 30 秒以后虚线延伸到右边；「现在」在 30 秒。
  const bubbles = [
    { time: 25_000, level: 97, radius: 15, sell: 0.5 },
    { time: 12_000, level: 100, radius: 12, sell: 0.2 },
  ]
  const points = [
    { time: 2_000, level: 100 },
    { time: 20_000, level: 100 },
    { time: 20_000, level: 101 },
    { time: 30_000, level: 101 },
  ]
  const paths = [
    { points, color: LINE, alpha: 1 },
    {
      points: [
        { time: 30_000, level: 101 },
        { time: 40_000, level: 101 },
      ],
      color: LINE,
      alpha: 0.9,
      dash: [7, 4.5] as [number, number],
    },
  ]
  await page.evaluate(
    async ([bubbles, paths]) => {
      await window.heat.draw({
        rects: [],
        bubbles,
        paths,
        now: { time: 30_000, color: '#9a9aa2' },
        camera: { yaw: 0.5, pitch: 0.6, distance: 1.1, target: { x: 0.6, z: 0.5 } },
      })
    },
    [bubbles, paths] as const,
  )
  await expect(page.locator('#stage')).toHaveScreenshot('heatmap-terrain.png')
})

test('compare-percent', async ({ page }) => {
  // 比较（照 TradingView）：百分比坐标，同一份行情合成的 5 分钟柱画成线，跟主序列从同一个 0% 起。
  await open(page, { priceScale: { mode: 'percent' } })
  await page.evaluate(async () => {
    window.harness.chart!.addSeries('line', { color: '#4fa3ff' }).setData(window.harness.fiveMinute)
    await window.harness.frames(3)
  })
  await expect(page).toHaveScreenshot('compare-percent.png')
})

test('overlay-scale', async ({ page }) => {
  // 叠加轴：累计 Delta 画成面积，自己缩放，不改主图价格轴，价格轴上不标。
  await open(page)
  await page.evaluate(async () => {
    window.harness.chart!.addSeries('area', { color: '#4fa3ff', priceScaleId: 'cvd' }).setData(window.harness.cvd)
    await window.harness.frames(3)
  })
  await expect(page).toHaveScreenshot('overlay-scale.png')
})

test('left-axis', async ({ page }) => {
  // 左价格轴：累计 Delta 画成线放在左轴上，左轴有刻度与最新值标签；主序列在右轴上不变。
  await open(page)
  await page.evaluate(async () => {
    window.harness.chart!.addSeries('line', { color: '#4fa3ff', priceScaleId: 'left' }).setData(window.harness.cvd)
    await window.harness.frames(3)
  })
  await page.waitForTimeout(800)
  await expect(page).toHaveScreenshot('left-axis.png')
})
