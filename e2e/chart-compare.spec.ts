// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, expectPanel, openPanel } from './support'

// 比较 / 添加品种（#146）：比较的品种是图表的一个图层，品种在参数里。模拟行情下 SIM1 上比较 SIM2，时间固定在 03:00 UTC。
// 品种搜索（外壳的对话框）不在测试台里：那一段在浏览器里走真实流程验过；这里从图层开始。

const SIM2 = 'SIM2USDT.P@sim'
const BLUE = '#3c86d8'

async function openCompare(page: Page, params: Record<string, string>, settings: Record<string, unknown> = {}) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 360,
    settings,
    layers: [{ id: 'c1', ref: 'compare', hidden: false, params: { symbol: SIM2, color: BLUE, ...params } }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
}

/** 主层画布上比较品种颜色（#3c86d8）的像素有多少。 */
const blue = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('.kc-live-chart canvas') as HTMLCanvasElement
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let at = 0; at < data.length; at += 4)
      if (Math.abs(data[at] - 0x3c) < 10 && Math.abs(data[at + 1] - 0x86) < 10 && Math.abs(data[at + 2] - 0xd8) < 10)
        count++
    return count
  })

test('chart-compare', async ({ page }) => {
  // 相同百分比坐标轴：SIM2 画成蓝线叠在 SIM1 上，价格轴是百分比；图例里 SIM2 一行，写它的收盘价。
  await openCompare(page, {}, { priceScale: 'percent' })
  await expect.poll(() => blue(page), { timeout: 10_000 }).toBeGreaterThan(200)
  const row = page.locator('.kc-legend-row.is-compare')
  await expect(row.locator('b')).toHaveText('SIM2USDT.P')
  await expect(row.locator('.kc-legend-kv')).toHaveText(/^\d[\d.]*$/)
  await expect(row.locator('b')).toHaveCSS('color', 'rgb(60, 134, 216)')
  await expectPanel(page, 'chart-compare.png')
  // 隐藏：线没了，图例里还在、变淡；移除：图例里也没了。
  await row.hover()
  await row.getByRole('button', { name: '隐藏' }).click()
  await expect.poll(() => blue(page)).toBe(0)
  await expect(row).toHaveClass(/is-hidden/)
  await row.getByRole('button', { name: '移除' }).click()
  await expect(page.locator('.kc-legend-row.is-compare')).toHaveCount(0)
})

test('chart-compare-scale', async ({ page }) => {
  // 新价格坐标轴：SIM2 放在左价格轴上，左边出来一条价格轴，图例跟着往右挪。
  await openCompare(page, { axis: 'new' })
  await expect.poll(() => blue(page), { timeout: 10_000 }).toBeGreaterThan(200)
  const left = await page.evaluate(() => window.panelHarness.chart()!.panes()[0].left)
  expect(left).toBeGreaterThan(40)
  const legend = await page.locator('.kc-legend').first().boundingBox()
  const pane = await page.locator('#pane').boundingBox()
  expect(legend!.x - pane!.x).toBeGreaterThan(left)
  await expectPanel(page, 'chart-compare-scale.png')
})

test('chart-compare-unknown', async ({ page }) => {
  // 品种认不得：不画、图例里写原因。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 360,
    layers: [{ id: 'c1', ref: 'compare', hidden: false, params: { symbol: 'NOPE@sim' } }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await expect(page.locator('.kc-legend-row.is-compare .kc-legend-note')).toHaveText('无此品种')
})
