// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { expect, openApp, test } from './journeys/okx'

// 回测页「图先行」：1600×900 默认面板高度下，不滚动就能看到关键指标和完整的权益 + 回撤图；
// 页头一行，「运行详情」里点「成本口径」才有全文；纵轴贴着线、不带 0；回撤是实心面积；
// 点回撤列出期间持仓，点一笔主图定位；「表现 › 已平仓明细」的净盈亏图在三种窗口下都铺满，不被挤成一条窄带。

const shot = (page: Page, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve()

/** 元素整个落在面板可见区里（不用滚动就看得到）。 */
async function fullyVisibleIn(inner: Locator, outer: Locator) {
  const [a, b] = await Promise.all([inner.boundingBox(), outer.boundingBox()])
  expect(a, '图有尺寸').not.toBeNull()
  expect(b, '面板有尺寸').not.toBeNull()
  expect(a!.y).toBeGreaterThanOrEqual(b!.y - 1)
  expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + b!.height + 1)
}

test('backtest-figures', async ({ page, rig: _rig }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1600, height: 900 })
  await openApp(page)
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '量化研究' }).click()
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: /回测时间序列动量|并回测/ }).click()
  await expect(report.locator('[data-cost="basis"]')).toHaveText('已重算', { timeout: 60_000 })

  // 1. 首屏：关键指标和权益 + 回撤图完整落在面板里，不用滚。
  await shot(page, 'figures-1600')
  const body = report.locator('.kc-backtest')
  const stats = report.getByRole('group', { name: '关键指标' })
  await expect(stats).toBeVisible()
  await expect(stats.locator('[data-stat="net"]')).toContainText('净利润')
  await expect(stats.locator('[data-stat="winRate"]')).toContainText(/胜率.*\d+ 胜 \/ \d+ 负/)
  for (const name of ['最大回撤', '盈亏比']) await expect(stats).toContainText(name)
  const svg = report.locator('.kc-eq > svg')
  await expect(svg).toBeVisible()
  await fullyVisibleIn(svg, body)
  await fullyVisibleIn(stats, body)
  expect((await svg.boundingBox())!.height, '图不能被压扁').toBeGreaterThan(130)
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBe(0)

  // 页头一行：策略标签和运行详情入口在第一行。
  const head = report.locator('.kc-tester-head')
  expect((await head.boundingBox())!.height, '页头最多一行半').toBeLessThan(60)

  // 成本口径收起时全文不占位，点开才看得见。
  const details = head.getByRole('button', { name: '运行详情' })
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await details.click()
  const costs = report.getByRole('button', { name: '成本口径', exact: true })
  await expect(report.locator('[data-costs]')).toBeHidden()
  await costs.click()
  await expect(report.locator('[data-costs]')).toBeVisible()
  await costs.click()
  await expect(report.locator('[data-costs]')).toBeHidden()
  for (const name of ['回测参数', '存下来比', '导出 CSV', '选择策略'])
    await expect(report.getByRole('button', { name, exact: true })).toBeVisible()
  await details.click()
  await expect(report.getByRole('region', { name: '运行详情' })).toBeHidden()

  // 2. 纵轴贴着线、不带 0；起始资金一条虚线；回撤是实心面积。
  const axis = await report.locator('.kc-eq-axis text').allTextContents()
  // 权益区的刻度写两位小数（回撤区的 0 线写「0」）：范围贴着线时，最低的刻度离 0 很远。
  const equityTicks = axis.filter((text) => /^\d+\.\d{2}$/.test(text)).map(Number)
  expect(equityTicks.length).toBeGreaterThan(1)
  expect(Math.min(...equityTicks), '权益纵轴不带 0').toBeGreaterThan(100)
  await expect(report.locator('.kc-eq-base')).toHaveCount(1)
  const fill = await report
    .locator('.kc-eq-dd')
    .first()
    .evaluate((node) => getComputedStyle(node).fill)
  expect(fill).not.toMatch(/url\(/)
  expect(fill).not.toBe('none')

  // 3. 点回撤区：列出那段持仓，图还在旁边；点一笔，主图定位并标出这笔。
  const plot = report.locator('.kc-eq-hit')
  const box = (await plot.boundingBox())!
  await plot.hover()
  await expect(report.getByRole('status').filter({ hasText: /最深.*→/ })).toBeVisible()
  await head.hover()
  await expect(report.getByText(/^最深/)).toBeHidden()
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height - 8)
  const listed = report.locator('[data-dd-trades]')
  await expect(listed).toBeVisible()
  const rows = listed.locator('[role="row"][data-row]')
  await expect(rows.first()).toBeVisible()
  await fullyVisibleIn(svg, body)
  await rows.first().click()
  await expect(page.getByText(/交易 #\d+/).first()).toBeVisible()
  await shot(page, 'figures-drawdown')
  await report.locator('[data-dd-trades]').getByRole('button', { name: '收起' }).click()
  await expect(listed).toBeHidden()

  // 点权益线：主图定位到那时持有的那笔。
  await page.mouse.click(box.x + box.width * 0.4, box.y + 20)
  await expect(page.getByText(/交易 #\d+/).first()).toBeVisible()

  // 4. 「表现 › 已平仓明细」的图在三种窗口下都铺满，不被挤成一条窄带；每次都量真实宽度。
  await report.getByRole('button', { name: '表现', exact: true }).click()
  await report.locator('details > summary').filter({ hasText: '已平仓明细' }).click()
  for (const [width, height] of [
    [1600, 900],
    [1100, 800],
    [460, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    const main = report.locator('.k-eq-main')
    await expect(main).toBeVisible()
    await expect
      .poll(async () => {
        const [chart, panel] = await Promise.all([main.boundingBox(), report.locator('.kc-backtest').boundingBox()])
        return chart && panel ? chart.width / (panel.width - 24) : 0
      })
      .toBeGreaterThan(0.7)
    await shot(page, `closed-${width}`)
  }
})
