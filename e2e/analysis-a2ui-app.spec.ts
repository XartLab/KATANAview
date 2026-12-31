// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openAndConnect, test } from './journeys/app'

test(
  'A2UI 目录：真实自选、A 股快照和当前品种共用一张对比表',
  { tag: '@feature:A2UI 行情对比' },
  async ({ page, lane: _lane }) => {
    test.setTimeout(120000)
    await page.setViewportSize({ width: 1580, height: 960 })
    await openAndConnect(page)
    const watch = page.getByRole('region', { name: /^自选/ })
    await watch.getByRole('row').filter({ hasText: '605990' }).click()
    const create = page.getByRole('navigation', { name: '工作区' }).getByRole('button', { name: '新建', exact: true })
    await create.click()
    await page.getByRole('menuitem', { name: /^新面板/ }).hover()
    await page.getByPlaceholder('搜索面板').fill('同业对比')
    await page.getByRole('menuitem', { name: '同业对比 · A2UI', exact: true }).click()
    const table = page.locator('.kc-an-view').filter({ has: page.locator('[data-slot="comps-subject"]') })
    await expect(table).toContainText('同业中位数', { timeout: 30000 })
    const pinned = table.locator('[data-subject="true"]')
    await expect(pinned).toContainText('605990')
    await expect(pinned).toContainText(/%/)
    await page.getByRole('button', { name: 'A2UI 组件目录' }).click()
    for (const name of ['财务报表', '一致预期', '交易执行'])
      await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible()
    await page.getByRole('menuitem', { name: '打开 A 股横向对比' }).click()
    await expect(table).toContainText('样本中位数')
    await expect(table).toContainText('量比')
    await expect(pinned).toContainText('605990')
    await expect(pinned).toContainText(/%/)
    if (process.env.SHOTS)
      await page.screenshot({ path: process.env.SHOTS + '/a2ui-peers.png', animations: 'disabled' })
  },
)
