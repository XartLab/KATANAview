// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

// 涨跌停标记（#2842）：录下的 BTCUSDT 1 分钟行情（e2e/fixtures/btcusdt-1m.ts）当日 K 喂（intervalMs 给一天），涨跌幅给 0.1%
// （1 分钟里收盘涨跌够得到 85 美元上下的那几根就算「涨停 / 跌停」，金样例之外只为在真实行情上看画法）。按画布像素断言：
// 1. 收在「涨停」的那根高点之上有涨色的徽标（字框或点），离高点留空（不压影线）。这段录像里最大的一分钟跌幅只有 0.07%，
//    够不到最小能给的 0.1%（涨跌幅只认一位小数，同市场包 limitPrices），跌停一侧的位置与颜色由单测（limit-board.test.ts、bar-badges.test.ts）守；
// 2. 红涨绿跌（涨色纯红）时涨停徽标是红的，换成绿涨红跌后同一处变绿；
// 3. 撤掉指标后那一处没有徽标（功能不在就红）；
// 4. 悬停命中徽标，说明写判定价。

type Probe = {
  up: number | null
  down: number | null
  upGap: number[]
  upHit: number[] | null
  downHit: number[] | null
  tip: string | null
}

const PERCENT = 0.1

async function probe(page: import('@playwright/test').Page, study: boolean): Promise<Probe> {
  return page.evaluate(
    async ({ study, percent }): Promise<Probe> => {
      const chart = window.harness.chart!
      chart.setStudies(study ? [{ id: 'lb', type: 'limit-board' }] : [])
      await window.harness.frames(4)
      const canvas = document.querySelectorAll('canvas')[0]
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const g = canvas.getContext('2d')!
      const bars = window.harness.history
      const range = chart.visibleLogicalRange()!
      // 跟实现同一口径找「涨停 / 跌停」的那根：前收 ×（1 ± 0.1%）取整到 0.01，收盘差不到半个价位就算。
      const limit = (prev: number, sign: number) => Math.round(prev * (1 + (sign * percent) / 100) * 100) / 100
      let up: number | null = null
      let down: number | null = null
      for (
        let k = Math.max(1, Math.ceil(range.from) + 2);
        k <= Math.min(bars.length - 1, Math.floor(range.to)) - 1;
        k++
      ) {
        const prev = bars[k - 1].close
        if (up === null && bars[k].close >= limit(prev, 1) - 0.005) up = k
        if (down === null && bars[k].close <= limit(prev, -1) + 0.005) down = k
      }
      const pixel = (x: number, y: number) => [
        ...g.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data,
      ]
      /** 从 y0 往 dir 方向走 40 像素，找第一个「纯涨色 / 跌色」像素（红或绿通道 > 150、另两个 < 80）。 */
      const scan = (index: number, y0: number, dir: number) => {
        const x = chart.logicalToCoordinate(index)!
        for (let d = 2; d <= 40; d++) {
          const rgba = pixel(x, y0 + dir * d)
          const red = rgba[0] > 150 && rgba[1] < 80 && rgba[2] < 80
          const green = rgba[1] > 150 && rgba[0] < 80 && rgba[2] < 80
          if (red || green) return [d, ...rgba.slice(0, 3)]
        }
        return null
      }
      const upHigh = up === null ? 0 : chart.priceToCoordinate(bars[up].high)!
      const downLow = down === null ? 0 : chart.priceToCoordinate(bars[down].low)!
      let tip: string | null = null
      if (study && up !== null) {
        const hit = scan(up, upHigh, -1)
        if (hit) {
          const id = chart.hitAt(chart.logicalToCoordinate(up)!, upHigh - hit[0] - 2)
          tip = id ? (chart.hitInfo(id)?.tooltip ?? null) : null
        }
      }
      return {
        up,
        down,
        // 高点之上 1 像素：留给影线与徽标之间的空，不该是徽标的颜色。
        upGap: up === null ? [] : pixel(chart.logicalToCoordinate(up)!, upHigh - 1.5).slice(0, 3),
        upHit: up === null ? null : scan(up, upHigh, -1),
        downHit: down === null ? null : scan(down, downLow, 1),
        tip,
      }
    },
    { study, percent: PERCENT },
  )
}

const options = (up: string, down: string) => ({
  precision: 2,
  intervalMs: 86_400_000,
  colors: { up, down, upWick: up, downWick: down, upBorder: up, downBorder: down },
  market: { priceLimitPercent: PERCENT, timeZone: 'Asia/Shanghai', tradingSessions: [], tickSize: 0.01 },
})

test('chart-limit-board 涨停徽标在高点之上、留空、跟涨色，悬停写判定价', async ({ page }) => {
  await open(page, options('#ff0000', '#00ff00'), { spacing: 6 })
  const red = await probe(page, true)
  expect(red.up, '可见范围里有一根「涨停」').not.toBeNull()
  // 涨停：高点之上找到纯红；离高点至少 3 像素（GAP 4，取整与抗锯齿留 1）。
  expect(red.upHit).not.toBeNull()
  expect(red.upHit![0]).toBeGreaterThanOrEqual(3)
  expect(red.upHit![1]).toBeGreaterThan(150)
  expect(red.tip).toMatch(/close ≥ \d+\.\d{3}/)

  // 绿涨红跌：同一根的徽标变绿。
  await open(page, options('#00ff00', '#ff0000'), { spacing: 6 })
  const green = await probe(page, true)
  expect(green.up).toBe(red.up)
  expect(green.upHit).not.toBeNull()
  expect(green.upHit![2]).toBeGreaterThan(150)
  expect(green.upHit![1]).toBeLessThan(80)

  // 撤掉指标：高点之上 40 像素内没有纯涨色。
  const none = await probe(page, false)
  expect(none.upHit).toBeNull()
})
