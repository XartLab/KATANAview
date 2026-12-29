// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openAndConnect, test } from './journeys/app'

// 两行头部比一行多出来的高度，要正好等于图表收工具时补回去的量（#2357，#2365 审查）：差 1px，图高卡在 200 上下的
// 格子就收起、展开来回跳。
test('pane-head-stable: 窗口停在收工具的分界高度上，格子头部不来回换行', async ({ page, lane: _lane }) => {
  await page.setViewportSize({ width: 1800, height: 900 })
  await openAndConnect(page)
  await page.getByRole('tab', { name: /^市场深度/ }).click()
  await page.getByRole('button', { name: '新建', exact: true }).press('Enter')
  await page.getByRole('menuitem', { name: '新面板' }).hover()
  await page.getByRole('menuitem', { name: '图表', exact: true }).click()
  const pane = page.locator('.kc-pane').filter({ has: page.getByRole('tab', { name: /^市场深度/ }) })
  await expect(pane.locator('.kc-chart-plot canvas').first()).toBeVisible()
  await page.setViewportSize({ width: 1800, height: 688 })
  const heights = await pane.locator('.kc-panel-header').evaluate(async (header) => {
    const frame = () => new Promise((done) => requestAnimationFrame(done))
    for (let i = 0; i < 12; i++) await frame()
    const seen: number[] = []
    for (let i = 0; i < 30; i++) {
      await frame()
      seen.push((header as HTMLElement).offsetHeight)
    }
    return seen
  })
  expect(new Set(heights).size, heights.join()).toBe(1)
})
