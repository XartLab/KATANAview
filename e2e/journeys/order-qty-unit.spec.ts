// SPDX-License-Identifier: AGPL-3.0-only
import { chart } from './app'
import { addPanelInDepthCell, connectOkx, expect, openApp, openDefaultPerp, test } from './okx'

// 永续按「张」填的数，换到现货单位成了「币」：数量要重新填，不许把 2 张当成 2 个币（#3460）。一张 0.01 BTC。

test('换品种把单位从张换成币：数量清空、写明、买卖点不动，重填才能下', async ({ page, rig }) => {
  test.setTimeout(120_000)
  const orders = () => rig.fake.account.writes().filter((item) => item.path === '/api/v5/trade/order')
  const pick = async (search: string, name: RegExp) => {
    await chart(page)
      .getByRole('button', { name: /^品种：/ })
      .click()
    await page.getByRole('textbox', { name: '搜索品种' }).fill(search)
    await page.getByRole('dialog', { name: '品种搜索' }).getByRole('button', { name }).first().click()
  }
  await openApp(page)
  await connectOkx(page, rig)
  await openDefaultPerp(page)
  await addPanelInDepthCell(page, '下单面板')
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  const qty = ticket.getByLabel('数量', { exact: true })
  const unit = ticket.getByRole('combobox', { name: '数量单位' })
  await expect(unit).toContainText('张')
  await qty.fill('2')

  await pick('BTCUSDT', /^BTCUSDT OKX 现货/)
  await expect(unit).toContainText('BTC')
  await expect(qty).toHaveValue('')
  await expect(ticket.getByText('单位已换成 BTC，请重新填数量')).toBeVisible()
  // 填好价格也不放行：缺的是数量。
  await ticket.getByRole('button', { name: /^买入/ }).first().click()
  await expect(ticket.getByText('填数量').first()).toBeVisible()
  expect(orders()).toHaveLength(0)

  await qty.fill('0.5')
  await expect(ticket.getByText(/请重新填数量/)).toBeHidden()

  // 单位没被换掉：数量照旧留着。
  await pick('BTCUSDT', /^BTCUSDT\.P OKX 永续/)
  await expect(unit).toContainText('BTC')
  await expect(qty).toHaveValue('0.5')
})
