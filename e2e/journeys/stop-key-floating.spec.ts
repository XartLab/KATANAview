// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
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

  const holdV = async (target: Page, keys = target) => {
    const before = sent().length
    const row = target.locator('.kc-order-book .kc-ob-row[data-ticks]').last()
    await row.hover()
    await keys.keyboard.down('v')
    await row.click()
    await keys.keyboard.up('v')
    await expect.poll(() => sent().length).toBe(before + 1)
    expect(sent().at(-1)).toEqual({ path: 'order-algo', side: 'sell' })
  }
  await holdV(page)
  const opened = page.waitForEvent('popup')
  await slot.getByRole('button', { name: '移到浮窗', exact: true }).click()
  const popup = await opened
  // 刚移出去，键盘焦点还在主窗口：鼠标在浮窗上也要认；点过以后焦点跟到浮窗
  await holdV(popup, page)
  await holdV(popup)
  await popup.close()
  await holdV(page)
})
