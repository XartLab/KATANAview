// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { addPanelInDepthCell, connectOkx, expect, openApp, openDefaultPerp, pickBtcPerp, test } from './okx'

// 点击下单时按住 V 挂止损：停靠着、移到浮窗、再停靠回来都要认。漏认会把卖出止损发成同价的买入限价。
test('订单簿在主窗口和浮窗里，按住 V 点买盘行都是卖出止损', async ({ page, rig }) => {
  test.setTimeout(120_000)
  const sent = () =>
    rig.fake.account
      .writes()
      .filter((item) => ['/api/v5/trade/order', '/api/v5/trade/order-algo'].includes(item.path))
      .map((item) => ({ path: item.path.split('/').at(-1), side: (item.body as { side: string }).side }))
  rig.fake.setBook(
    'BTC-USDT-SWAP',
    [
      ['60005', '5'],
      ['60000', '5'],
    ],
    [
      ['60015', '5'],
      ['60020', '5'],
    ],
  )
  await openApp(page)
  await openDefaultPerp(page)
  await connectOkx(page)
  await pickBtcPerp(page)
  await addPanelInDepthCell(page, '订单簿')
  const slot = page.locator('.kc-pane-slot[data-panel-kind="orderBook"]')
  await slot.getByRole('button', { name: '点击下单' }).click()

  const holdV = async (target: Page | Locator) => {
    const before = sent().length
    const row = target.locator('.kc-order-book .kc-ob-row[data-ticks]').last()
    await row.hover()
    await page.keyboard.down('v')
    await row.click()
    await page.keyboard.up('v')
    await expect.poll(() => sent().length).toBe(before + 1)
    expect(sent().at(-1)).toEqual({ path: 'order-algo', side: 'sell' })
  }
  await holdV(page)
  await slot.getByRole('button', { name: '移到浮窗', exact: true }).click()
  // 浮窗是页内的一扇小窗：刚移出去、点过以后都要认。
  const float = page.getByRole('dialog', { name: /^订单簿/ })
  await expect(float).toBeVisible()
  await holdV(float)
  await holdV(float)
  await float.getByRole('button', { name: '停靠回工作区', exact: true }).first().click()
  await expect(float).toBeHidden()
  await holdV(page)
})
