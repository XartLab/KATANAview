// SPDX-License-Identifier: AGPL-3.0-only
import { expect, openApp, test } from './journeys/okx'
import { newFromTemplate } from './new-from-template'

// 「量化研究」打开以后点一行起点：报告、代码、参数地图一起出来，在 1 小时线上。

test('research-start', { tag: '@feature:图表策略放到模拟户跑' }, async ({ page, rig: _rig }) => {
  await openApp(page)
  await newFromTemplate(page, '量化研究')
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: '回测均线交叉策略' }).dblclick()
  await expect(report.locator('.kc-recap-head [data-field="net"]')).toHaveText(/\d/, { timeout: 30_000 })
  await expect(report.getByRole('button', { name: '放到模拟户跑' })).toBeVisible()
  // 连点两下也只加一层。
  await expect(report.getByRole('button', { name: '策略菜单' })).toHaveCount(1)
  await expect(page.getByRole('textbox', { name: 'Pine 脚本' })).toContainText('ta.crossover(fast, slow)')
  await expect(page.getByRole('button', { name: '1h，改时间框架' })).toBeVisible()
  await expect(page.getByRole('region', { name: /^参数地图/ }).getByRole('slider', { name: '快线周期' })).toBeVisible({
    timeout: 60_000,
  })
})
