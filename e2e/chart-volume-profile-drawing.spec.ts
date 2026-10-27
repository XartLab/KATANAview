// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openChart, steady } from './chart-pixels'

// 固定范围成交量分布画图工具（#679）：绘图栏拿起工具，在图上点两个锚点，两点之间的柱合成一个分布，从左边的锚点往右画横向的柱，
// POC 画一条横贯两锚点之间的线。看用户看到的：主层画布上出现一行一行长短不一的柱（默认涨青、跌粉，半透明），和一行几乎占满
// 两锚点之间的浅灰 POC 线（#DBDBDB，2px）。默认颜色照参考的 VbPFixed（packages/chart/src/drawings/specs.ts）。

const LEFT = 150
const RIGHT = 450

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

/**
 * 主层画布上两锚点之间：每一行（CSS 像素）从左锚点往右连着几个分布色的像素（柱的长度），以及最像 POC 线的那一行占了几成浅灰。
 * 柱是半透明的，底下的 K 线（影线、实体）透上来会变成别的颜色，只认涨青、跌粉会在每根 K 线处把一行截断（量到的柱长随 K 线的位置变）；
 * 所以柱的像素按「跟画之前同一处比，颜色明显变了、而且不是 POC 的灰」认：keep 为真时先记下这一刻的画面当「画之前」，之后再读就跟它比。
 */
const read = (page: Page, keep = false) =>
  page.evaluate(
    ({ left, right, keep }) => {
      const canvas = document.querySelectorAll<HTMLCanvasElement>('#pane .kc-live-chart canvas')[0]
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const ctx = canvas.getContext('2d')!
      const store = window as unknown as { vbpBefore?: Uint8ClampedArray }
      const whole = ctx.getImageData(0, 0, canvas.width, canvas.height)
      if (keep) store.vbpBefore = whole.data
      const before = store.vbpBefore
      const height = Math.floor(canvas.height / scale)
      const x0 = Math.round((left + 3) * scale)
      const width = Math.round((right - left - 6) * scale)
      const lengths: number[] = []
      let poc = 0
      for (let y = 0; y < height; y++) {
        const rowAt = Math.round((y + 0.5) * scale)
        const row = ctx.getImageData(x0, rowAt, width, 1).data
        let run = 0
        for (let at = 0; at < row.length; at += 4) {
          const [r, g, b] = [row[at], row[at + 1], row[at + 2]]
          const was = (rowAt * canvas.width + x0) * 4 + at
          const changed = !before || [0, 1, 2].some((c) => Math.abs(row[at + c] - before[was + c]) >= 40)
          const gray = Math.max(r, g, b) - Math.min(r, g, b) < 30
          if (!changed || gray) break
          run++
        }
        lengths.push(Math.round(run / scale))
        let gray = 0
        for (let at = 0; at < row.length; at += 4) {
          const [r, g, b] = [row[at], row[at + 1], row[at + 2]]
          if (Math.min(r, g, b) > 170 && Math.max(r, g, b) - Math.min(r, g, b) < 30) gray++
        }
        poc = Math.max(poc, gray / (row.length / 4))
      }
      const bars = lengths.filter((length) => length >= 2)
      return { rows: bars.length, distinct: new Set(bars).size, longest: Math.max(0, ...bars), poc }
    },
    { left: LEFT, right: RIGHT, keep },
  )

test('chart-volume-profile-drawing-fixed-range', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  const before = await read(page, true)
  expect(before.rows).toBe(0)
  expect(before.poc).toBeLessThan(0.5)

  await page
    .getByRole('button', { name: /^预测 · 成交量 · 区间：/ })
    .first()
    .hover()
  await page.getByRole('menuitem', { name: /^固定范围成交量分布(\s|$)/ }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toContainText('单击图表落点')
  await plotClick(page, LEFT, 250)
  await plotClick(page, RIGHT, 120)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  // 指针挪出图表：十字线不压在画布上。
  await page.mouse.move(0, 0)
  await steady(page)

  const after = await read(page)
  // 一行一行的横向柱：很多行有柱，长短不一，最长的约占两锚点之间的 30%（默认宽度）。
  expect(after.rows).toBeGreaterThan(20)
  expect(after.distinct).toBeGreaterThan(5)
  expect(after.longest).toBeGreaterThan((RIGHT - LEFT) * 0.2)
  expect(after.longest).toBeLessThan((RIGHT - LEFT) * 0.4)
  // POC 线：有一行几乎从左锚点画到右锚点。
  expect(after.poc).toBeGreaterThan(0.9)
})
