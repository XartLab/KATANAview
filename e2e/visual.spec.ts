import { expect, test } from '@playwright/test'
import type { ChartOptions, DeepPartial } from '@katanaview/chart'
import { open } from './support'

// 截图对比：图型、极值标注、价格轴最高 / 最低、指标与副图。数据是录下的真实行情，倒计时与脉冲关掉。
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
  await page.evaluate(() => window.harness.chart!.setStudies([{ id: 'ema', type: 'ema' }, { id: 'rsi', type: 'rsi' }]))
  await expect(page).toHaveScreenshot('studies.png')
})
