// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel, SIM1 } from './support'

// 题材升温退潮（#3145）：测试车道的模拟涨停原因（两只票，题材「模拟题材 A」「模拟题材 B」每天各 2 只、1 只），2026-09-30（周三）20:00 北京时间。
// 断言用户看得见的：矩阵是按 A 股交易日历往前数的 5 天（09-25 中秋休市，跳过）；读数有当日题材数、最热题材、交易日；
// 每行有行首记号与行尾走势（真画出来、有尺寸）；悬停一格读数换成这个题材、那一天的列头点亮；点题材名聚焦，别的行真的变淡（算出来的不透明度），
// 图下换成当日成员与龙头，点龙头同组图表换到它；Esc 退出聚焦回到图下答案。没连行情写原因，不画样本。
// 模拟数据天天一样，判定都是持平、换序次序不变：升温 / 退潮 / 新晋与排序的口径由市场包的金样例（cn-theme-trend.test.ts）管。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')

test('题材升温退潮：读数、记号与走势、悬停换读数、聚焦压暗与成员、龙头联动', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1400, height: 900 })
  await openPanel(page, {
    kind: 'cnThemeHeat',
    symbol: null,
    group: 'A',
    width: 900,
    height: 760,
    time: EVENING,
    peer: { kind: 'chart', symbol: SIM1, settings: {} },
  })
  const root = page.locator('.kc-cth')
  const readout = root.getByRole('status').first()
  // 读数格：涨停题材 2（较前 1 日 0）、最热模拟题材 A；交易日在排序开关那一行。
  const tiles = readout.locator('.kc-cth-tile')
  await expect(tiles.first()).toContainText('涨停题材', { timeout: 30_000 })
  await expect(tiles.first().locator('.kc-cth-tile-value')).toHaveText('2')
  await expect(tiles.first()).toContainText('较前 1 日 0')
  await expect(tiles.nth(1).locator('.kc-cth-scope')).toHaveText('模拟题材 A')
  await expect(root.locator('.kc-cth-bar .kc-cth-asof')).toHaveText('交易日 2026-09-30')
  // 读数格的数是大号字（不小于 24px）。
  await expect
    .poll(() =>
      tiles
        .first()
        .locator('.kc-cth-tile-value')
        .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
    )
    .toBeGreaterThanOrEqual(24)

  // 5 个交易日：09-25（中秋）休市，往前数跳过它。
  await expect(root.locator('.k-theme-heat-date')).toHaveText(['09-23', '09-24', '09-28', '09-29', '09-30'])
  const rows = root.locator('.k-theme-heat-row[data-theme]')
  await expect(rows).toHaveCount(2)
  // 行首记号与行尾走势挂进了件的每一行：持平记号、走势有线有末点，宽高不为零。
  const first = rows.first()
  await expect(first.locator('.kc-cth-mark')).toHaveAttribute('data-verdict', 'flat')
  const spark = first.locator('.kc-cth-spark')
  const box = (await spark.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(64)
  expect(box.height).toBeGreaterThanOrEqual(16)
  // 末点旁写当日只数。
  await expect(first.locator('.kc-cth-trail-count')).toHaveText('2')
  // 热度面积有色相（顺序色阶是信息蓝），不是灰：当日那一格的底色蓝通道明显高于红通道。
  const fill = await first
    .locator('.k-theme-heat-cell')
    .last()
    .evaluate((cell) => getComputedStyle(cell).backgroundColor)
  // color-mix 算出来的颜色读回来是 color(srgb r g b)（0–1），普通颜色是 rgb(…)（0–255）。
  const scale = fill.startsWith('color(') ? 255 : 1
  const [red, , blue] = fill
    .replace(/^color\(srgb/, '')
    .match(/[\d.]+/g)!
    .map((part) => Number(part) * scale)
  expect(blue! - red!).toBeGreaterThan(40)
  await expect(spark.locator('line')).toHaveCount(4)
  await expect(spark.locator('.kc-cth-spark-end')).toHaveCount(1)
  // 走势在当日那一格的右边（行尾），记号在题材名左边（行首）。
  const lastCell = (await first.locator('.k-theme-heat-cell').last().boundingBox())!
  expect(box.x).toBeGreaterThan(lastCell.x + lastCell.width - 1)
  const mark = (await first.locator('.kc-cth-mark').boundingBox())!
  const name = (await first.locator('.k-theme-heat-name').boundingBox())!
  expect(mark.x + mark.width).toBeLessThanOrEqual(name.x + 1)

  // 图下答案：模拟数据没有升温、退潮、新晋，写明没有。
  await expect(root.getByRole('region', { name: '升温最快' })).toContainText('没有升温的题材')
  await expect(root.getByRole('region', { name: '今日新晋' })).toContainText('没有新晋的题材')

  // 悬停模拟题材 B 的第一天：读数换成它的 5 日只数与判定，那一天的列头点亮，A 那一行变淡。
  const b = root.locator('.k-theme-heat-row[data-theme="模拟题材 B"]')
  await b.locator('.k-theme-heat-cell').first().hover()
  await expect(readout.locator('.kc-cth-scope')).toHaveText('模拟题材 B')
  await expect(readout).toContainText('持平')
  await expect(readout).toContainText('悬停 2026-09-23')
  await expect(root.locator('.k-theme-heat-date[data-kc-col]')).toHaveText('09-23')

  // 点 A 的题材名聚焦：B 那一行算出来的不透明度降到一半以下，A 不变；图下换成 A 的当日成员与龙头。
  await root.locator('.k-theme-heat-row[data-theme="模拟题材 A"] .k-theme-heat-name').click()
  await page.mouse.move(5, 5)
  const opacity = (theme: string) =>
    root.locator(`.k-theme-heat-row[data-theme="${theme}"]`).evaluate((row) => Number(getComputedStyle(row).opacity))
  await expect.poll(() => opacity('模拟题材 B')).toBeLessThan(0.5)
  expect(await opacity('模拟题材 A')).toBe(1)
  await expect(readout.locator('.kc-cth-scope')).toHaveText('模拟题材 A')
  const detail = root.getByRole('region', { name: '模拟题材 A的当日成员' })
  await expect(detail).toContainText('当日涨停 2 只')
  await expect(root.getByRole('region', { name: '升温最快' })).toHaveCount(0)

  // 点龙头：同组的图表换到它（六位代码的 A 股）。
  await detail.getByRole('button', { name: /^联动龙头/ }).click()
  const chart = page.locator('#pane2')
  await expect(chart.getByRole('group', { name: /^\d{6} 图表$/ })).toBeVisible()
  await expect(chart.getByRole('group', { name: /SIM1/ })).toHaveCount(0)

  // Esc 退出聚焦：B 回到不淡，图下回到答案。
  await root.locator('.kc-cth-close').focus()
  await page.keyboard.press('Escape')
  await expect(root.getByRole('region', { name: '升温最快' })).toBeVisible()
  await expect.poll(() => opacity('模拟题材 B')).toBe(1)

  // 换排序：开关记住所选，矩阵还在、行没有少。
  const total = root.getByRole('button', { name: '5 日合计', exact: true })
  await total.click()
  await expect(total).toHaveAttribute('aria-pressed', 'true')
  await expect(rows).toHaveCount(2)
  expect(errors).toEqual([])
})

test('题材升温退潮：没连行情写原因，不画样本', async ({ page }) => {
  await openPanel(page, { kind: 'cnThemeHeat', symbol: null, connect: false, width: 800, height: 600 })
  await expect(page.getByText('取不到题材轮动矩阵')).toBeVisible()
  await expect(page.locator('[data-slot="theme-heat-matrix"]')).toHaveCount(0)
})
