// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// 订单流指标第一批的主图标注（#105）：模拟行情 03:00 UTC，1 分钟足迹。未完成拍卖、衰竭、堆叠失衡画在主图上，
// Delta 的背离点也画在主图上（Delta 自己在副图）。

test('chart-orderflow-marks', async ({ page }) => {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { timeframe: 'M1', chartType: 'footprint' },
    layers: [
      { id: 'ua', ref: 'unfinished-auction', hidden: false },
      { id: 'ex', ref: 'exhaustion', hidden: false },
      { id: 'delta', ref: 'delta', hidden: false, params: { divergenceDots: true } },
    ],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  // 看用户看到的：看得见的、收完的柱里，最低价那一档两边都有成交（未完成拍卖）的涂蓝，最高价那一档两边都有成交的涂红
  // （取格子左边、数字写不到的地方；价格轴缓动停下后）。
  const sample = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      const canvas = chart.screenshot()
      const scale = canvas.width / chart.element.clientWidth
      const pixel = (index: number, price: number) => {
        const [r, , b] = canvas
          .getContext('2d')!
          .getImageData(
            Math.round((chart.logicalToCoordinate(index) - 34) * scale),
            Math.round(chart.priceToCoordinate(price)! * scale),
            1,
            1,
          ).data
        return { r, b }
      }
      let checked = 0
      for (
        let index = Math.min(bars.length - 2, Math.floor(range.to));
        index >= Math.max(0, Math.ceil(range.from));
        index--
      ) {
        const rows = bars[index].priceVolumes!
        const top = rows.length - 5
        if (rows[3] > 0 && rows[4] > 0) {
          const { r, b } = pixel(index, rows[0])
          if (!(b - r > 40)) return false
          checked++
        }
        if (rows[top + 3] > 0 && rows[top + 4] > 0) {
          const { r, b } = pixel(index, rows[top])
          if (!(r - b > 40)) return false
          checked++
        }
      }
      return checked > 0
    })
  await expect.poll(sample, { timeout: 5_000 }).toBe(true)
  // 叠加在主图的图例里写名字；Delta 在自己的副图。
  await expect(page.locator('.kc-legend').first()).toContainText('未完成拍卖')
  await expect(page.locator('.kc-legend').first()).toContainText('衰竭')
  await expectPanel(page, 'chart-orderflow-marks.png')
})
