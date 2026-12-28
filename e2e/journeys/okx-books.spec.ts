// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { setConfirmAbove } from './app'
import { addPanelInDepthCell, connectOkx, expect, openApp, openDefaultPerp, test } from './okx'

// OKX 同一个合约的全仓、逐仓各是一行，各平各的；现货平仓先问卖多少。装配见 ./okx.ts，一张 0.01 BTC。
// KV_SHOTS 给了目录就把每一步截下来，人看版面用。

/** 按钮那一条占的地方：别的行还看得见的，和它上面的小字叠着的，都列出来；空的就是没有重叠。 */
const bleeding = (page: Page) =>
  page.getByRole('region', { name: /^下单面板/ }).evaluate((panel) => {
    const bar = panel.querySelector('.kc-ot-gos')!
    const [, alpha = '1'] = /rgba\(.*,\s*([\d.]+)\)/.exec(getComputedStyle(bar).backgroundColor) ?? []
    const box = bar.getBoundingClientRect()
    const floor = bar.parentElement!.getBoundingClientRect().bottom
    return [...bar.parentElement!.children]
      .filter((row) => row !== bar && row.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING)
      .flatMap((row) => {
        const { top, bottom } = row.getBoundingClientRect()
        const behind = bottom > box.top && top < box.bottom && Number(alpha) < 1
        const below = bottom > box.bottom && box.bottom < floor
        return behind || below ? [row.textContent] : []
      })
  })

test('OKX 全仓多 2、逐仓空 2 逐行平，现货先问卖多少', async ({ page, rig }) => {
  test.setTimeout(180_000)
  const { account } = rig.fake
  const shot = async (name: string, target?: Locator) => {
    const dir = process.env.KV_SHOTS
    if (dir) await (target ?? page).screenshot({ path: `${dir}/${name}.png` })
  }
  const canceled = () =>
    account
      .writes()
      .flatMap((item) => (item.path === '/api/v5/trade/cancel-order' ? [(item.body as { ordId: string }).ordId] : []))
  /** 在 OKX 那边挂一张。 */
  const rest = (ordId: string, instId: string, side: 'buy' | 'sell', sz: string, px: string, tdMode: string) =>
    account.placeOrder({ ordId, instId, side, ordType: 'limit', state: 'live', sz, px, tdMode } as never)
  const orders = () => account.writes().flatMap((item) => (item.path === '/api/v5/trade/order' ? [item.body] : []))
  let count = 0
  const outside = (instId: string, side: 'buy' | 'sell', sz: string, px: string, mode: string) => {
    count += 1
    const ordId = `OUT${count}`
    account.placeOrder({ ordId, instId, side, ordType: 'market', sz, tdMode: mode } as never)
    account.fill(ordId, { tradeId: `OUT-T${count}`, px, sz })
  }

  await openApp(page)
  await openDefaultPerp(page)
  await connectOkx(page)

  const swap = { instId: 'BTC-USDT-SWAP', avgPx: '60000' }
  outside(swap.instId, 'buy', '2', '60000', 'cross')
  account.setPosition({ ...swap, posId: 'P-BTC-USDT-SWAP-net', pos: '2' })
  outside(swap.instId, 'sell', '2', '60000', 'isolated')
  account.setPosition({ ...swap, posId: 'P-BTC-USDT-SWAP-net-isolated', pos: '-2', mgnMode: 'isolated' })
  account.setBalance('ETH', '7')
  outside('ETH-USDT', 'buy', '2', '3000', 'cash')

  const panel = page.getByRole('region', { name: /^仓位/ })
  const strip = page.getByRole('region', { name: /^账户/ })
  await test.step('账户页：抵成零也列两行', async () => {
    await expect(strip.getByRole('row').filter({ hasText: 'BTCUSDT.P 全仓' })).toHaveCount(1)
    await expect(strip.getByRole('row').filter({ hasText: 'BTCUSDT.P 逐仓' })).toHaveCount(1)
    await shot('0-account')
  })
  // 「外部下单」的提示盖着那一格
  await page.getByRole('button', { name: /^全部关掉/ }).click()
  // 点目录里的「仓位」会切到账户页，要拖进来才是独立的仓位表
  await strip.hover()
  const target = (await strip.boundingBox())!
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  const item = page.getByRole('menuitem', { name: '仓位', exact: true })
  await item.hover()
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 20 })
  await page.mouse.up()
  await panel.hover()
  await page.keyboard.press('Alt+Enter')
  const row = (text: string) => panel.getByRole('treegrid').getByRole('row').filter({ hasText: text })
  await test.step('净数是零也列两行', async () => {
    await expect(row('全仓')).toHaveCount(1)
    await expect(row('逐仓')).toHaveCount(1)
    await expect(row('全仓')).toContainText('多 0.02')
    await expect(row('逐仓')).toContainText('空 0.02')
    // browser-practice-allow fixed-wait: 只为截图前等高亮过渡走完
    await page.waitForTimeout(600)
    await shot('1-rows')
  })

  await test.step('平逐仓那一行：只发逐仓买 2，全仓不动', async () => {
    await row('逐仓').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '平仓', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '平仓' })
    if (await dialog.isVisible()) await dialog.getByRole('button', { name: '平仓', exact: true }).click()
    await expect.poll(orders).toHaveLength(1)
    expect(orders()[0]).toMatchObject({ instId: swap.instId, side: 'buy', sz: '2', tdMode: 'isolated' })
    await expect(row('逐仓')).toHaveCount(0)
    // 只剩一份以后品种那一行也写「全仓 3x」（保证金 / 杠杆列）：数账户那一行
    await expect(row('全仓').filter({ hasText: 'OKX 模拟盘' })).toHaveCount(1)
    await shot('2-isolated-closed')
  })

  await test.step('现货：弹框写两个数，不替人填，列出挂着的卖单，卖的就是框里的数', async () => {
    rest('SELL1', 'ETH-USDT', 'sell', '1', '4000', 'cash')
    await row('ETHUSDT').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '平仓', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '平仓' })
    await expect(dialog).toContainText('软件记的是这里买了 2 ETH，OKX 上可用 7 ETH，要卖多少？')
    await expect(dialog.getByLabel('卖出数量')).toHaveValue('')
    await expect(dialog.getByRole('button', { name: '平仓', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('list', { name: '挂着的卖单' })).toHaveText(
      /卖 1.* @ 4.?000.* 限价（不是在这里挂的）/,
    )
    await expect(dialog.getByRole('checkbox', { name: '先撤掉挂着的 1 张卖单' })).toBeChecked()
    await shot('3-spot-ask')
    await dialog.getByRole('checkbox', { name: '先撤掉挂着的 1 张卖单' }).click()
    await expect(dialog).toContainText('它们之后还可能再卖 1 ETH')
    await shot('3-spot-keep')
    await dialog.getByRole('checkbox', { name: '先撤掉挂着的 1 张卖单' }).click()
    await dialog.getByRole('button', { name: '填 2', exact: true }).click()
    await expect(dialog.getByLabel('卖出数量')).toHaveValue('2')
    // 确认的工夫 OKX 上的余额变了：不卖，换成新的数
    account.setBalance('ETH', '1.5')
    await dialog.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(dialog).toContainText('OKX 上可用 1.5 ETH')
    await expect(dialog.getByLabel('卖出数量')).toHaveValue('')
    await shot('4-spot-changed')
    expect(orders()).toHaveLength(1)
    expect(canceled()).toEqual([])
    await dialog.getByRole('button', { name: '填 1.5', exact: true }).click()
    await dialog.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(orders).toHaveLength(2)
    expect(orders()[1]).toMatchObject({ instId: 'ETH-USDT', side: 'sell', sz: '1.5' })
    expect(canceled()).toEqual(['SELL1'])
  })

  await test.step('下单面板：第一份后面注明另一份', async () => {
    account.setPosition({ ...swap, posId: 'P-BTC-USDT-SWAP-net-isolated', pos: '-1', mgnMode: 'isolated' })
    await page.keyboard.press('Alt+Enter')
    await addPanelInDepthCell(page, '下单面板')
    await expect(page.getByRole('region', { name: /^下单面板/ })).toContainText('另有逐仓 空 0.01')
    // 面板装不下时按钮那一条钉在最底下：后面的「只减仓」不能透出来跟按钮下的小字叠在一起
    for (const height of [900, 1200]) {
      await page.setViewportSize({ width: 1600, height })
      await expect.poll(() => bleeding(page)).toEqual([])
      await shot(`5-ticket-${height}`)
    }
    await setConfirmAbove(page, '1')
  })

  await test.step('反手全仓那一行：平 2 再开 2，框里写 0.04', async () => {
    await page.getByRole('tab', { name: '仓位', exact: true }).click()
    await panel.hover()
    await page.keyboard.press('Alt+Enter')
    await expect(row('逐仓')).toHaveCount(1)
    rest('BUY1', swap.instId, 'buy', '2', '50000', 'cross')
    rest('SELL2', swap.instId, 'sell', '1', '70000', 'cross')
    rest('ISO1', swap.instId, 'buy', '1', '51000', 'isolated')
    await row('全仓').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '反手', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: /^反手/ })
    await expect(dialog).toContainText('全仓 多 0.02')
    await expect(dialog).toContainText('市价卖出 0.04')
    await expect(dialog.getByRole('list', { name: '会撤的挂单' }).getByRole('listitem')).toHaveCount(2)
    await expect(dialog).toContainText('会撤掉 2 张挂单')
    await expect(dialog).not.toContainText('51')
    await shot('6-reverse')
    await dialog.getByRole('button', { name: '反手', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const sent = () => orders().slice(2) as { sz: string; side: string; tdMode: string }[]
    await expect.poll(() => sent().reduce((sum, order) => sum + Number(order.sz), 0)).toBe(4)
    expect(sent().every((order) => order.side === 'sell' && order.tdMode === 'cross')).toBe(true)
    expect(canceled().slice(1).sort()).toEqual(['BUY1', 'SELL2'])
  })
})
