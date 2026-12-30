// SPDX-License-Identifier: AGPL-3.0-only
import { chartBar } from './app'
import { addPanelInDepthCell, connectOkx, expect, openApp, openDefaultPerp, test } from './okx'

// 永续按「张」填的数，换到现货单位成了「币」：数量要重新填，不许把 2 张当成 2 个币（#3460）。一张 0.01 BTC。

test('换品种把单位从张换成币：数量清空、写明、买卖点不动，重填才能下', async ({ page, rig }) => {
  test.setTimeout(120_000)
  const orders = () => rig.fake.account.writes().filter((item) => item.path === '/api/v5/trade/order')
  const pick = async (search: string, name: RegExp) => {
    await chartBar(page)
      .getByRole('button', { name: /^品种：/ })
      .click()
    await page.getByRole('textbox', { name: '搜索品种' }).fill(search)
    await page.getByRole('dialog', { name: '品种搜索' }).getByRole('button', { name }).first().click()
  }
  await openApp(page)
  await connectOkx(page)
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

  // 只切单位不算重填：不许拿默认数量顶上（没重填就下单、单切单位，都是审查找到的路）。
  const setUnit = async (name: string | RegExp) => {
    await unit.click()
    await page.getByRole('option', { name }).click()
  }
  await setUnit(/^名义价值/)
  await expect(qty).toHaveValue('')
  await expect(ticket.getByText(/^单位已换成 名义价值.*请重新填数量$/)).toBeVisible()
  await setUnit(/^BTC/)
  await expect(ticket.getByText('单位已换成 BTC，请重新填数量')).toBeVisible()

  await qty.fill('0.5')
  await expect(ticket.getByText(/请重新填数量/)).toBeHidden()

  // 填着数切单位：不按价格换算，清空；切回原来的单位也要重填。
  await setUnit(/^名义价值/)
  await expect(qty).toHaveValue('')
  await setUnit(/^BTC/)
  await expect(qty).toHaveValue('')
  await ticket.getByRole('button', { name: /^买入/ }).first().click()
  await expect(ticket.getByText('填数量').first()).toBeVisible()
  expect(orders()).toHaveLength(0)
  await qty.fill('0.5')

  // 单位没被换掉：数量照旧留着。
  await pick('BTCUSDT', /^BTCUSDT\.P OKX 永续/)
  await expect(unit).toContainText('BTC')
  await expect(qty).toHaveValue('0.5')
})

test('双向持仓：开仓、平仓两页共用单位，一页换了单位，另一页填的数要重填', async ({ page, rig }) => {
  test.setTimeout(120_000)
  rig.fake.account.setConfig({ posMode: 'long_short_mode' })
  await openApp(page)
  await connectOkx(page)
  await openDefaultPerp(page)
  await addPanelInDepthCell(page, '下单面板')
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  const qty = ticket.getByLabel('数量', { exact: true })
  const setUnit = async (name: string | RegExp) => {
    await ticket.getByRole('combobox', { name: '数量单位' }).click()
    await page.getByRole('option', { name }).click()
  }
  await qty.fill('2')
  const side = ticket.getByRole('group', { name: '开仓或平仓' })
  await side.getByRole('button', { name: '平仓' }).click()
  await setUnit(/^BTC/)
  await side.getByRole('button', { name: '开仓' }).click()
  await expect(qty).toHaveValue('')
  await expect(ticket.getByText('单位已换成 BTC，请重新填数量')).toBeVisible()
  // 反过来：平仓页填的数，在开仓页换了单位再回来，不许当成「全部平掉」。
  await setUnit('张')
  await side.getByRole('button', { name: '平仓' }).click()
  await qty.fill('2')
  await side.getByRole('button', { name: '开仓' }).click()
  await setUnit(/^BTC/)
  await side.getByRole('button', { name: '平仓' }).click()
  await expect(qty).toHaveValue('')
  await expect(ticket.getByText('单位已换成 BTC，请重新填数量')).toBeVisible()
  await expect(qty).not.toHaveAttribute('placeholder', /全部/)
  // 从面板设置里来回切也一样：两页都清空；重填了平仓页，开仓页仍要填。
  await qty.fill('1')
  await side.getByRole('button', { name: '开仓' }).click()
  await qty.fill('1')
  await side.getByRole('button', { name: '平仓' }).click()
  await ticket.getByRole('button', { name: '面板菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  // 设置栏开在面板旁边。
  const picker = page.getByRole('complementary', { name: '设置' }).getByRole('combobox', { name: '数量单位' })
  for (const name of ['张', /^币|^BTC/]) {
    await picker.click()
    await page.getByRole('option', { name }).click()
  }
  await page.getByRole('button', { name: '关闭设置', exact: true }).click()
  await expect(qty).toHaveValue('')
  await qty.fill('1')
  await side.getByRole('button', { name: '开仓' }).click()
  await expect(qty).toHaveValue('')
  await expect(ticket.getByText('单位已换成 BTC，请重新填数量')).toBeVisible()
  // 开仓按名义价值填、平仓页显示的是 BTC：在平仓页重选 BTC 不算换单位，两页的数都留着。
  await setUnit(/^名义价值/)
  await qty.fill('100')
  await side.getByRole('button', { name: '平仓' }).click()
  await qty.fill('0.5')
  await setUnit(/^BTC/)
  await expect(qty).toHaveValue('0.5')
  await side.getByRole('button', { name: '开仓' }).click()
  await expect(qty).toHaveValue('100')
  expect(rig.fake.account.writes().filter((item) => item.path === '/api/v5/trade/order')).toHaveLength(0)
})
