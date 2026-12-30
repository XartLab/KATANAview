// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import Papa from 'papaparse'
import { openTradingStore } from '../../packages/service/src/trading/store'
import { orderProgressRecords } from '../../src/agent/test-order-progress'
import { chart, setConfirmAbove } from './app'
import { addPanelInDepthCell, connectOkx, expect, openApp, openDefaultPerp, test } from './okx'

// J07 管仓与对账（docs/product/journeys.md，产品稿场景 3、4、5）：参考 ATAS、OKX。
// 整个应用连一个真的服务进程（KATANA_OKX=fake、带数据目录）和测试进程里的假 OKX，装配见 ./okx.ts。
// 数量的单位是张：下单面板里写 10 张就是 0.1 BTC（一张 0.01 BTC），所以「持仓 +4、在途 6」在界面上读作 0.04 与 +0.06。
// 假 OKX 的 fill 只改委托与成交，不改它自己的持仓：成交后要用 setPosition 把交易所那边的持仓补上，后面的平仓才有仓位可平。
// 假 OKX 只证明我们按这套格式发、按这套格式读，真 OKX 要本机用模拟盘密钥实测。

test('J07 管仓与对账', { tag: '@feature:下单时带止盈止损' }, async ({ page, rig }) => {
  test.setTimeout(240_000)
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  const confirm = page.getByRole('dialog', { name: '确认买入 BTCUSDT.P' })
  const account = page.getByRole('region', { name: /^账户/ })
  async function openHistory() {
    await page.getByRole('tab', { name: /^账户/ }).click()
    await account.getByRole('tab', { name: '全部委托' }).click()
  }
  const orderRows = () =>
    account
      .getByRole('grid', { name: '订单表' })
      .getByRole('row')
      .filter({ has: page.getByRole('gridcell') })
  const positions = () => page.getByRole('region', { name: /^仓位/ })
  const tradeLines = () => chart(page).getByRole('list', { name: '图上的交易线' }).getByRole('listitem')
  const writes = (path: string) => rig.fake.account.writes().filter((item) => item.path === path)
  const orderWrites = () => writes('/api/v5/trade/order')

  /** 下一张限价买单：刚选的品种第一次点买入，标记价要先订阅，预检回「稍等一下再下」，等标记价到了再点。 */
  async function placeLimitBuy(price: string, quantity: string, coins: string) {
    await page.getByRole('tab', { name: /^下单面板/ }).click()
    await ticket.getByRole('button', { name: '限价', exact: true }).click()
    await ticket.getByLabel('价格', { exact: true }).fill(price)
    await ticket.getByLabel('数量', { exact: true }).fill(quantity)
    const buy = ticket.getByRole('button', { name: '买入 ' + coins + ' BTC 限价' })
    await expect(async () => {
      await buy.click()
      await expect(confirm).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
    await expect(confirm).toContainText('买入 BTCUSDT.P · ' + coins + ' BTC · 限价')
    await confirm.getByRole('button', { name: '买入', exact: true }).click()
    await expect(confirm).toHaveCount(0)
  }

  await test.step('1. 买 10 个单位、成交 4 个：持仓 +4、在途 6，各个面板显示一致（场景 3）。', async () => {
    await openApp(page)
    await openDefaultPerp(page)
    await connectOkx(page)
    await addPanelInDepthCell(page, '下单面板')
    // 限价 59,000 买 10 张，随单带止损 58,000 与止盈 62,000
    await setConfirmAbove(page, '100')
    await ticket.getByRole('checkbox', { name: '止盈止损' }).check()
    await ticket.getByLabel('止损', { exact: true }).fill('58000')
    await ticket.getByLabel('止盈', { exact: true }).fill('62000')
    await placeLimitBuy('59000', '10', '0.1')
    await expect(ticket).toContainText('已提交：买入 买 0.1')
    expect(orderWrites()).toHaveLength(1)
    expect(orderWrites()[0]!.body).toMatchObject({ ordType: 'limit', side: 'buy', sz: '10', px: '59000' })

    // 交易所那边成交 4 张（0.04 BTC），余下 6 张还在挂
    rig.fake.account.fill('FO1', { tradeId: 'MANUAL-1', px: '59000', sz: '4' })
    rig.fake.account.setPosition({ posId: 'P-BTC-USDT-SWAP-net', instId: 'BTC-USDT-SWAP', pos: '4', avgPx: '59000' })

    // 订单表：这一单是「部分成交」，已成 0.04、共 0.1
    await openHistory()
    const entry = orderRows().filter({ hasText: '买入限价' })
    await expect(entry).toContainText('部分成交')
    await expect(entry).toContainText('0.04 / 0.1')
    // 随单挂的止盈止损保护的是已成交的 0.04，不是原委托量 0.1（#2332）
    for (const name of ['卖出止损', '卖出止盈']) {
      const protection = orderRows().filter({ hasText: name })
      await expect(protection).toContainText('0.04')
      await expect(protection).not.toContainText('0.1')
    }
    // 小格子自动收起均价等列。最大化账户页核对已成交的仓位。
    await account.getByRole('tab', { name: /^仓位/ }).click()
    await page.keyboard.press('Alt+Enter')
    const position = account.getByRole('row').filter({ hasText: 'BTCUSDT.P' })
    await expect(position.getByRole('gridcell', { name: '多', exact: true })).toBeVisible()
    await expect(position).toContainText('0.04')
    await expect(position).toContainText('59,000.0')
    await page.keyboard.press('Alt+Enter')
    // 点目录里的「仓位」会切到账户页。把它拖入同一格，独立仓位簿还能看到在途的 6 张。
    await expect(chart(page)).toBeVisible()
    await account.hover()
    const target = (await account.boundingBox())!
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: /^新面板/ }).hover()
    const item = page.getByRole('menuitem', { name: '仓位', exact: true })
    await item.hover()
    await page.mouse.down()
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 20 })
    await page.mouse.up()
    await expect(page.getByRole('tab', { name: '仓位', exact: true })).toHaveAttribute('aria-selected', 'true')
    const holding = positions()
      .getByRole('treegrid')
      .getByRole('row', { name: /^BTCUSDT\.P/ })
      .first()
    await expect(holding).toContainText('多 0.04')
    await expect(holding).toContainText('+0.06')
    await expect(holding).toContainText('59,000.0')
    // 图上：持仓线、没成交的 0.06 对应的委托线（已成 / 共）、两条保护线（数量是已成交的 0.04）
    for (const text of [/^多 0\.04 /, '买 限价 0.04/0.1', '止盈 +120.00 USDT', '止损 −40.00 USDT']) {
      await expect(tradeLines().filter({ hasText: text })).toHaveCount(1)
    }
    // 市场深度：当前持仓
    await page.getByRole('tab', { name: /^市场深度/ }).click()
    await expect(page.getByRole('status', { name: '当前持仓' })).toContainText('多 0.04 @ 59,000.0')
  })

  // 第 2 步（改保护单）做不了：见本文件末尾的 test.fixme。它不挡第 3、4 步，下面照常走。

  await test.step('3. 撤单、平仓、撤单并平仓三种操作的含义清楚，保护单状态准确（场景 5）。', async () => {
    // 撤单：只撤这一张还没成的买单，持仓和两张保护单不动
    await page.getByRole('tab', { name: /^账户/ }).click()
    await account.getByRole('tab', { name: /^当前委托/ }).click()
    await page.keyboard.press('Alt+Enter')
    await account
      .getByRole('row')
      .filter({ hasText: '部分成交' })
      .getByRole('button', { name: /^撤单 BTCUSDT\.P / })
      .click()
    await account.getByRole('tab', { name: '全部委托' }).click()
    await expect(orderRows().filter({ hasText: '买入限价' })).toContainText('已撤')
    expect(writes('/api/v5/trade/cancel-order')).toHaveLength(1)
    await expect(orderRows().filter({ hasText: '卖出止损' })).toContainText('挂单')
    await expect(orderRows().filter({ hasText: '卖出止盈' })).toContainText('挂单')
    await account.getByRole('tab', { name: '全部委托' }).press('Alt+Enter')
    await page.getByRole('tab', { name: '仓位', exact: true }).click()
    await expect(
      positions()
        .getByRole('treegrid')
        .getByRole('row', { name: /^BTCUSDT\.P/ })
        .first(),
    ).toContainText('多 0.04')

    // 平仓：确认框写明按市价平掉这条仓位、同时撤掉这一份还挂着的保护单（两张记录，OKX 上是一张）（撤单并平仓就是这一个动作）
    await page.getByRole('tab', { name: /^账户/ }).click()
    await account.getByRole('tab', { name: '仓位 1', exact: true }).click()
    await page.keyboard.press('Alt+Enter')
    await account.getByRole('button', { name: '平仓 BTCUSDT.P 全仓 多' }).click()
    const close = page.getByRole('dialog', { name: '平仓' })
    await expect(close).toContainText('按市价平掉下面的仓位')
    await expect(close).toContainText('BTCUSDT.P · 全仓 多 0.04 @ 59,000.0')
    // 止盈和止损在 OKX 是同一张单，两个触发价都写出来
    await expect(close.getByRole('list', { name: '会撤的挂单' })).toHaveText(/^卖 0\.04 @ [\d,.]+ \/ [\d,.]+ 止盈止损$/)
    await close.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(close).toHaveCount(0)
    // 结果：一张只减仓的市价卖单成交，仓位没了，两张保护单都成了「已撤」
    await expect
      .poll(() => writes('/api/v5/trade/order').at(-1)?.body)
      .toMatchObject({ ordType: 'market', side: 'sell', sz: '4', reduceOnly: true })
    await expect(account.getByText('没有持仓', { exact: true })).toBeVisible()
    await account.getByRole('tab', { name: '全部委托' }).click()
    await expect(orderRows().filter({ hasText: '卖出市价' })).toContainText('已成交')
    await expect(orderRows().filter({ hasText: '卖出市价' })).toContainText('平仓')
    await expect(orderRows().filter({ hasText: '卖出止损' })).toContainText('已撤')
    await expect(orderRows().filter({ hasText: '卖出止盈' })).toContainText('已撤')
    await account.getByRole('tab', { name: '全部委托' }).press('Alt+Enter')
    await expect(tradeLines()).toHaveCount(0)
  })

  const sentAt = (price: string) => orderWrites().filter((item) => (item.body as { px?: string }).px === price)
  await test.step('4. 发单后断网，显示待核实；恢复后对账，不自动重发（场景 4）。', async () => {
    // 交易所收到了、回话在路上丢了：显示待核实；连接恢复后按 clOrdId 查到，变成真的挂单，没有再发一遍
    rig.fake.account.dropNextResponse('/api/v5/trade/order', { process: true })
    await placeLimitBuy('59500', '2', '0.02')
    await openHistory()
    const received = orderRows().filter({ hasText: '59,500.0' })
    await expect(received).toContainText('待核实')
    expect(sentAt('59500')).toHaveLength(1)
    const before = rig.fake.requests.length
    rig.fake.dropSockets()
    await expect(received).toContainText('挂单')
    await expect(received).not.toContainText('待核实')
    expect(sentAt('59500')).toHaveLength(1)

    await expect(received).toHaveCount(1)
    // 重连后的成交补读过了，下一步造的成交才由推送先到
    await expect
      .poll(() => rig.fake.requests.slice(before).some((item) => item.path === '/api/v5/trade/fills'))
      .toBe(true)
  })

  await test.step('5. 重连后核对成交和手续费：一致只占一行；一笔错费、一笔漏记正好两条差异，点得回原委托。', async () => {
    const line = account.getByRole('status').filter({ hasText: '重连核对' })
    await expect(line).toContainText('成交和手续费与交易所一致')
    await expect(line.getByRole('button')).toHaveCount(0)

    // 一张 2 张的买单：成交 1 张，推送说手续费 0.1、成交接口说 0.25；断线时又成交 1 张，价格是 0，台账不收
    const okx = rig.fake.account
    okx.placeOrder({ ordId: 'O-CHECK', instId: 'BTC-USDT-SWAP', px: '59600', sz: '2' })
    okx.fill('O-CHECK', { tradeId: 'CHECK-FEE', px: '59600', sz: '1', rest: { fee: '-0.25' } })
    await expect(orderRows().filter({ hasText: '59,600.0' })).toContainText('部分成交')
    okx.fill('O-CHECK', { tradeId: 'CHECK-LOST', px: '0', sz: '1' }, { push: false })
    rig.fake.dropSockets()
    await expect(line).toContainText('2 处和交易所对不上')
    await line.getByRole('button', { name: '看差异' }).click()
    const check = page.getByRole('dialog', { name: '成交核对' })
    const rows = check.getByRole('table', { name: '成交差异' }).getByRole('row').filter({ hasText: 'BTCUSDT.P' })
    await expect(rows).toHaveCount(2)
    const fee = rows.filter({ hasText: '手续费' })
    for (const text of ['0.1 USDT', '0.25 USDT', '少记 0.15 USDT']) await expect(fee).toContainText(text)
    await expect(rows.filter({ hasText: '漏记 0.01' })).toContainText('买入 0.01 @ 0')
    await expect(check).toContainText('price 要是大于 0')
    await fee.getByRole('button', { name: '查看 BTCUSDT.P 的原委托' }).click()
    const trace = page.getByRole('dialog', { name: '订单追踪' })
    await expect(trace).toContainText('买入限价 0.02')
    await trace.getByRole('button', { name: '关闭', exact: true }).last().click()
    await expect(trace).toHaveCount(0)
    await expect(rows).toHaveCount(2)
    await check.getByRole('button', { name: '关闭', exact: true }).last().click()
  })

  // 要等满 OKX 的收单时限，放最后
  await test.step('4（续）. 交易所没收到的单：恢复后先不下结论，过了收单时限（60 秒）还查不到才标「未送达」，没有自动重发。', async () => {
    rig.fake.account.dropNextResponse('/api/v5/trade/order', { process: false })
    await placeLimitBuy('59400', '3', '0.03')
    await openHistory()
    const lost = orderRows().filter({ hasText: '59,400.0' })
    await expect(lost).toContainText('待核实')
    const before = rig.fake.requests.length
    rig.fake.dropSockets()
    // 恢复后问过交易所、它说没有，仍是待核实
    await expect
      .poll(() =>
        rig.fake.requests.slice(before).some((item) => item.path === '/api/v5/trade/order' && item.method === 'GET'),
      )
      .toBe(true)
    await expect(lost).toContainText('待核实')
    await expect(lost).toContainText('已拒绝', { timeout: 75_000 })
    await expect(lost).toContainText('未送达')
    await expect(lost).toHaveCount(1)
    expect(sentAt('59400')).toHaveLength(0)
  })
})

// 第 2 步做不了：交易所账户的保护单（止盈、止损）不能改价。OKX 的随单保护单要撤了再挂，
// 界面里「撤了重挂」没有入口：持仓表的「保护仓位」对 OKX 置灰（交易所不支持给已有持仓单独加），订单表每行只有「追踪」与「撤单」，
// 图上的保护线不让拖（trade-overlay 里 exchange 为真时只画 ✕）。见 #2328。
// 做完以后把下面的步骤改回 test.step、放到第 1 步之后，并核对「各处一起变」：订单表、图上保护线、仓位簿的止盈止损两列。
test.fixme('J07 第 2 步起：OKX 账户的保护单没有改价入口（要撤了重挂）#2328', async ({ page }) => {
  await test.step('2. 改保护单。', async () => {
    const orders = page.getByRole('region', { name: /^订单/ }).getByRole('grid')
    const stop = orders.getByRole('row').filter({ hasText: '卖出止损' })
    await stop.getByRole('button', { name: '改价' }).click()
    await expect(stop).toContainText('58,500.0')
    await expect(
      chart(page).getByRole('list', { name: '图上的交易线' }).getByRole('listitem').filter({ hasText: '止损' }),
    ).toHaveCount(1)
  })
})

// 原工作台打开独立仓位簿，两个市场的记录来自本机服务测试隔离目录的台账；没有连接交易账户、没有下单。
test(
  'J07 按账户导出 A 股和 Crypto 台账仓位报告',
  async ({ page, rig }) => {
    test.setTimeout(120_000)
    await rig.restart(async () => {
      const store = openTradingStore({ path: join(rig.dataDir, 'trading.sqlite') })
      try {
        const seed = orderProgressRecords(new Set(), Date.UTC(2026, 9, 8, 3))
        await store.ledgerPort.commit(seed)
      } finally {
        store.close()
      }
    })
    await page.setViewportSize({ width: 1920, height: 1080 })
    await openApp(page)
    await page.getByRole('tab', { name: /^账户/ }).click()
    const account = page.getByRole('region', { name: /^账户/ })
    await account.hover()
    const target = (await account.boundingBox())!
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByRole('menuitem', { name: /^新面板/ }).hover()
    await page.getByRole('menuitem', { name: '仓位', exact: true }).hover()
    await page.mouse.down()
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 20 })
    await page.mouse.up()
    await expect(page.getByRole('tab', { name: '仓位', exact: true })).toHaveAttribute('aria-selected', 'true')
    const positions = page.getByRole('region', { name: /^仓位/ })
    await expect(positions.getByRole('treegrid')).toBeVisible()
    const report = page.getByRole('dialog', { name: '导出台账仓位报告' })
    for (const expected of [
      { account: 'cn-sim', symbol: '600000.XSHG', qty: '600', unit: '股', price: '10.01', currency: 'CNY' },
      { account: 'perp-sim', symbol: 'BTCUSDT-PERP.OKX', qty: '0.06', unit: 'BTC', price: '60006', currency: 'USDT' },
    ]) {
      const direct = positions.getByRole('button', { name: '导出台账仓位报告', exact: true })
      if (await direct.isVisible()) await direct.click()
      else {
        await positions.getByRole('button', { name: '更多工具' }).click()
        await page.getByRole('menuitem', { name: '导出台账仓位报告…' }).click()
      }
      await expect(report).toBeVisible()
      await report.getByRole('combobox', { name: '账户' }).click()
      await page.getByRole('option', { name: new RegExp(expected.account + '$') }).click()
      await expect(report).toContainText('将导出 1 行台账持仓')
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        report.getByRole('button', { name: '下载 CSV' }).click(),
      ])
      expect(file.suggestedFilename()).toBe('positions-report.csv')
      const csv = await readFile((await file.path())!, 'utf8')
      const parsed = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ''), {
        header: true,
        skipEmptyLines: true,
      })
      expect(parsed.errors).toEqual([])
      expect(parsed.data).toHaveLength(1)
      expect(parsed.data[0]).toMatchObject({
        账户编号: expected.account,
        品种: expected.symbol,
        '台账持仓数量（多正空负）': expected.qty,
        数量单位: expected.unit,
        开仓均价: expected.price,
        价格币种: expected.currency,
      })
      await expect(report).toBeHidden()
    }
  },
)
