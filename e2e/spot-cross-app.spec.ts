// SPDX-License-Identifier: AGPL-3.0-only
import { chart, chartBar } from './journeys/app'
import { addPanelInDepthCell, connectSim, expect, openApp, openDefaultPerp, test } from './journeys/okx'

test('订单簿 · 两个模拟现货盘口可以双向试算，不提交交易', { tag: '@feature:合成兑换试算' }, async ({ page, rig }) => {
  test.setTimeout(100000)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await openApp(page)
  await openDefaultPerp(page)
  await connectSim(page)
  await chartBar(page)
    .getByRole('button', { name: /^品种：/ })
    .first()
    .click()
  await page.getByRole('textbox', { name: '搜索品种' }).fill('SIM3USDT')
  await page
    .getByRole('dialog', { name: '品种搜索' })
    .getByRole('button', { name: /^SIM3USDT 模拟 现货/ })
    .first()
    .click()
  await expect(chart(page).getByRole('group', { name: 'SIM3USDT 图表' })).toBeVisible()
  await addPanelInDepthCell(page, '订单簿')
  const slot = page.locator('.kc-pane-slot[data-panel-kind="orderBook"]')
  const toggle = slot.getByRole('button', { name: '合成兑换试算' })
  const writes = () => rig.fake.account.writes().filter((row) => row.path.startsWith('/api/v5/trade')).length
  const before = writes()
  await toggle.click()
  const view = slot.getByRole('region', { name: '合成兑换试算' })
  const table = view.getByRole('table', { name: '两段兑换明细' })
  await expect(table).toBeVisible({ timeout: 15000 })
  const row = (text: string) => table.getByRole('row').filter({ hasText: text }).getByRole('cell')
  await expect(row('SIM3 → USDT').nth(3)).toHaveText('1')
  await expect(row('USDT → SIM4').nth(5)).not.toHaveText('0')
  const fee = view.getByRole('spinbutton', { name: '每段假设费用' })
  await fee.fill('5')
  await fee.press('Enter')
  await expect(row('SIM3 → USDT').nth(4)).not.toHaveText('0')
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/spot-cross.png', animations: 'disabled' })
  await view.getByRole('button', { name: '交换方向' }).click()
  const size = view.getByRole('textbox', { name: '换出数量' })
  await expect(size).toHaveValue('')
  await size.fill('1000')
  await expect(row('SIM4 → USDT').first()).toBeVisible()
  await expect(row('USDT → SIM3').nth(5)).not.toHaveText('0')
  await toggle.click()
  await expect(view).toHaveCount(0)
  const book = slot.getByRole('table', { name: '订单簿' })
  for (const side of ['ask', 'bid'])
    await expect(
      book
        .locator('[data-side="' + side + '"]')
        .getByRole('cell')
        .first(),
    ).toBeVisible()
  // data-ticks 只在点击下单时出现，关闭只读试算不得切换交易模式。
  await expect(book.locator('.kc-ob-row[data-ticks]')).toHaveCount(0)
  expect(writes()).toBe(before)
})
