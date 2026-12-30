// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { chart, setConfirmAbove } from './app'
import { closeConnections, openConnections, openCryptoPaper } from './agent-kit'
import { addPanelInDepthCell, connectOkx, connectSim, expect, openApp, openDefaultPerp, pickBtcPerp, test } from './okx'

// J06 计划并下一笔带止损止盈的单（docs/product/journeys.md）：参考 TradingView 右侧下单面板加 ATAS。
// 整个应用连一个真的服务进程（KATANA_OKX=fake、带数据目录）和测试进程里的假 OKX：服务里的模拟行情给第一屏，假 OKX 给 BTCUSDT 永续与账户。
// 断言的是用户看到的：连接窗里三盏灯、下单面板里算出的风险与 R、错边按钮置灰、超门槛的确认框、交易锁的拒绝、订单表与图上的交易线。
// 假 OKX 只证明我们按这套格式发、按这套格式读（它收到的写请求拿来证明「锁着时一个请求都没到、解锁后发的是一张带两张保护单的单」），真 OKX 要本机用模拟盘密钥实测。

test('J06 计划并下一笔带止损止盈的单', { tag: '@feature:下单时带止盈止损' }, async ({ page, rig }) => {
  test.setTimeout(180_000)
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  const orderWrites = () => rig.fake.account.writes().filter((item) => item.path === '/api/v5/trade/order')
  // 照 OKX 下单区（2026-12-18）：买入 / 卖出两颗按钮并排，按钮名就是方向与数量
  const buy = ticket.getByRole('button', { name: /^买入 0\.01 BTC/ })

  await test.step('1. OKX 公开行情自动连着，再连上本机假 OKX。', async () => {
    await openApp(page)
    await openDefaultPerp(page)
    await connectOkx(page)
    // 连接窗分两块：账户在「交易账户」、自带的行情在「行情数据」，互不相干；逐项的状态在行尾菜单的「详情」里。
    const connections = await openConnections(page, '连接')
    const okx = connections.getByRole('region', { name: '交易账户' }).getByRole('listitem', { name: /UID/ })
    await expect(okx).toContainText('已连接')
    await okx.getByRole('button', { name: /的更多操作$/ }).click()
    await page.getByRole('menuitem', { name: '详情' }).click()
    await expect(okx).toContainText('能否下单 可以下单')
    const quotes = connections
      .getByRole('region', { name: '行情数据' })
      .getByRole('listitem', { name: 'OKX', exact: true })
    await expect(quotes).toContainText('已连接')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  await test.step('2. 在下单面板写计划：止损、目标、风险 R。', async () => {
    await pickBtcPerp(page)
    await addPanelInDepthCell(page, '下单面板')
    await expect(ticket).toContainText('OKX 模拟')
    await expect(ticket).toContainText('DEMO')
    await ticket.getByRole('button', { name: '市价', exact: true }).click()
    await ticket.getByRole('checkbox', { name: '止盈止损' }).click()
    await expect(ticket.getByRole('status').filter({ hasText: '计划：填止损才算得出风险和 R' })).toBeVisible()
    await expect(buy).toBeDisabled()
    await ticket.getByLabel('止损', { exact: true }).fill('59000')
    await ticket.getByLabel('止盈', { exact: true }).fill('62000')
    await expect(chart(page)).toContainText('市价参考')
    const locate = chart(page).getByRole('button', { name: /^定位图外交易线/ })
    await locate.click()
    await expect(locate).toHaveCount(0)
    // 在图表真实命中区拖动标签。标签避让后可能已经离开价格对应的纵坐标。
    for (const [key, label, original, other, untouched] of [
      ['takeProfit', '止盈', '62000', '止损', '59000'],
      ['stopLoss', '止损', '59000', '止盈', '62000'],
    ] as const) {
      const input = ticket.getByLabel(label, { exact: true })
      const point = await page.evaluate((key) => {
        const charts = (globalThis as unknown as { katanaCharts: Map<string, ChartApi> }).katanaCharts
        const api = [...charts.values()][0]!
        const box = api.element.getBoundingClientRect()
        for (let x = Math.floor(box.width / 2); x > 0; x -= 8) {
          for (let y = 0; y < box.height; y += 3) {
            if (api.hitAt(x, y) === 'trade:ticket:' + key && api.hitAt(x - 2, y + 2) === 'trade:ticket:' + key) {
              return { x: box.left + x - 1, y: box.top + y + 1 }
            }
          }
        }
        throw Error('未找到票据线 ' + key)
      }, key)
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      // 两条保护线向外拖。缩放到能同时看到 K 线和图外交易线时，向内拖可能直接越过入场价。
      const higher = key === 'takeProfit'
      await page.mouse.move(point.x, point.y + (higher ? -38 : 38), { steps: 8 })
      await page.mouse.up()
      await expect
        .poll(
          async () => {
            const price = Number((await input.inputValue()).replaceAll(',', ''))
            return price > 0 && (higher ? price > Number(original) : price < Number(original))
          },
          { message: label + '拖价回填' },
        )
        .toBe(true)
      await expect(ticket.getByLabel(other, { exact: true })).toHaveValue(untouched)
      await input.fill(original)
    }
    // 入场按现价 60,010.0、一张 0.01 BTC：止损到了亏 10.10，止盈到了赚 19.90，盈亏比 19.90 ÷ 10.10 = 1.97。
    // 按价填的止盈止损只对买入成立：卖出那颗按钮灰着、写原因。
    await expect(ticket).toContainText('买入 −10.10 USDT')
    await expect(ticket).toContainText('买入 +19.90 USDT')
    await expect(
      ticket.getByRole('status').filter({ hasText: /^计划（买入）：风险 [−-]10\.10 USDT · 盈亏比 1\.97R$/ }),
    ).toBeVisible()
    await expect(ticket.getByRole('button', { name: /^卖出 / })).toBeDisabled()
    await expect(ticket).toContainText('止盈会立刻触发，须低于入场价')
  })

  await test.step('3. 超过门槛的单二次确认（面板设置，默认不确认）。', async () => {
    await setConfirmAbove(page, '100')
    const confirm = page.getByRole('dialog', { name: '确认买入 BTCUSDT.P' })
    // 刚选的品种第一次点下单：标记价要先订阅，预检回「稍等一下再下」，等标记价到了再点。
    await expect(async () => {
      await buy.click()
      await expect(confirm).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
    await expect(confirm).toContainText('买入 BTCUSDT.P · 0.01 BTC · 市价')
    await expect(confirm).toContainText('止盈 62,000.0 · 止损 59,000.0')
    // 取消：什么也没发出去
    await confirm.getByRole('button', { name: '取消' }).click()
    await expect(confirm).toHaveCount(0)
    await expect(ticket).not.toContainText('已提交')
    expect(orderWrites()).toHaveLength(0)
  })

  await test.step('4. 单子经执行网关和交易锁发出。', async () => {
    // 交易锁锁上：增加仓位的单在预检就被拒，原因写在提交钮上方，不弹确认框，交易所那边一个下单请求都没收到。
    const lock = page.getByRole('button', { name: '交易锁' })
    await lock.click()
    await expect(lock).toHaveAttribute('aria-pressed', 'true')
    await buy.click()
    await expect(ticket).toContainText('交易已锁定：开仓、加仓、反手会被拒，只能减仓')
    await expect(page.getByRole('dialog', { name: '确认买入 BTCUSDT.P' })).toHaveCount(0)
    expect(orderWrites()).toHaveLength(0)
    // 解锁，确认：经网关发给交易所一张市价单，随单带着止损与止盈两张保护单。
    await lock.click()
    await expect(lock).toHaveAttribute('aria-pressed', 'false')
    await buy.click()
    await page
      .getByRole('dialog', { name: '确认买入 BTCUSDT.P' })
      .getByRole('button', { name: '买入', exact: true })
      .click()
    await expect(ticket).toContainText('已提交：买入 买 0.01')
    expect(orderWrites()).toHaveLength(1)
    expect(orderWrites()[0]!.body).toMatchObject({ ordType: 'market', side: 'buy', sz: '1' })
    // 止盈止损在同一项里（OKX 的一对 OCO）、不带 sz：保护数量由交易所按成交量定（#2332）
    const attached = (orderWrites()[0]!.body as { attachAlgoOrds: Record<string, string>[] }).attachAlgoOrds
    expect(attached).toHaveLength(1)
    expect(attached[0]).toHaveProperty('tpTriggerPx')
    expect(attached[0]).toHaveProperty('slTriggerPx')
    expect(attached[0]).not.toHaveProperty('sz')
  })

  await test.step('5. 订单表里出现这一单。', async () => {
    await page.getByRole('tab', { name: /^账户/ }).click()
    const account = page.getByRole('region', { name: /^账户/ })
    await account.getByRole('tab', { name: '全部委托' }).click()
    const orders = account.getByRole('grid', { name: '订单表' })
    const rows = orders.getByRole('row').filter({ has: page.getByRole('gridcell') })
    await expect(rows).toHaveCount(3)
    await expect(rows.filter({ hasText: '买入市价' })).toContainText('已成交')
    await expect(rows.filter({ hasText: '卖出止损' })).toContainText('59,000.0')
    await expect(rows.filter({ hasText: '卖出限价' })).toContainText('62,000.0')
    // 图上画出持仓线和两条保护线
    await expect(chart(page).getByRole('list', { name: '图上的交易线' }).getByRole('listitem')).toHaveText([
      /^多 0\.01 /,
      '止盈 · 0.01 +20.00 USDT',
      '止损 · 0.01 −10.00 USDT',
    ])
  })
})

test('J06 交易首屏在本机模拟盘挂限价单并从账户撤单', async ({ page, rig: _rig }) => {
  // 从连接到撤单、平仓一路走完：本机 15 到 20 秒，4 核的 CI 机器 23 到 30 秒，默认的 30 秒不够，取最长的三倍。下面几条同理。
  test.setTimeout(90_000)
  await openApp(page, '/', { firstScreen: true })
  await connectSim(page)
  await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价/)
  const connections = await openConnections(page, '连接')
  await connections.getByRole('button', { name: '添加行情数据' }).click()
  await connections.getByRole('button', { name: /^BIT 美股/ }).click()
  const bitWindow = page.getByRole('dialog', { name: '绑定 BIT 美股 账户' })
  const bit = bitWindow.getByRole('form')
  await expect(bit.getByRole('radio', { name: '证券 API' })).toBeChecked()
  await expect(bit.getByLabel('App Key')).toHaveAttribute('type', 'password')
  await expect(bit.getByLabel('App Secret')).toHaveAttribute('type', 'password')
  await expect(bit.getByLabel('Access Token')).toHaveAttribute('type', 'password')
  await bit.getByLabel('跟踪美股').fill('AAPL.US,MSFT.US')
  await bit.getByLabel('App Key').fill('test-key')
  await bit.getByLabel('App Secret').fill('test-secret')
  await expect(bit.getByRole('button', { name: '测试连接' })).toBeDisabled()
  await bit.getByLabel('Access Token').fill('test-token')
  await expect(bit.getByRole('button', { name: '测试连接' })).toBeEnabled()
  await bit.getByRole('radio', { name: 'UTA 股票 API' }).check()
  await expect(bit.getByLabel('Access Token')).toHaveCount(0)
  await expect(bit.getByLabel('Access Key')).toHaveValue('')
  await expect(bit.getByLabel('Secret Key')).toHaveValue('')
  await expect(bit.getByLabel('跟踪美股')).toHaveValue('AAPL.US,MSFT.US')
  await expect(bit.getByRole('button', { name: '绑定', exact: true })).toBeDisabled()
  await bit.getByRole('radio', { name: '证券 API' }).check()
  await expect(bit.getByLabel('Access Token')).toHaveValue('')
  await bitWindow.getByRole('button', { name: '关闭', exact: true }).click()
  await connections.getByRole('button', { name: '返回连接列表' }).click()
  await openCryptoPaper(connections)
  await closeConnections(page)
  const ticket = page.getByRole('region', { name: /^下单(?:面板|（窗格)/ })
  const orderTicket = ticket.locator('[data-slot="order-ticket"]')
  const amount = orderTicket.getByRole('textbox', { name: '按数量', exact: true })
  const account = page.getByRole('region', { name: /^账户（窗格/ })
  await expect(ticket).toContainText('练习')
  await orderTicket.getByRole('tab', { name: '限价', exact: true }).click()
  await orderTicket.getByRole('textbox', { name: '价格 (USDT)', exact: true }).fill('100')
  await amount.fill('0.01')
  await expect(amount).toHaveValue('0.01')
  await orderTicket.getByRole('button', { name: '开多', exact: true }).click()
  await expect(ticket).toContainText('已提交')
  await account.getByRole('tab', { name: /^当前委托/ }).click()
  const cancel = account.getByRole('button', { name: /^撤单 SIM1USDT/ })
  await expect(cancel).toBeVisible()
  const exits = account.getByRole('button', { name: '止盈止损', exact: true })
  await exits.click()
  const brackets = page.getByRole('dialog', { name: '挂单止盈止损' })
  for (const [leg, price] of [
    ['止盈', '120'],
    ['止损', '90'],
  ] as const) {
    await brackets.getByRole('checkbox', { name: leg, exact: true }).check()
    await brackets.getByRole('textbox', { name: leg + '价' }).fill(price)
  }
  await brackets.getByRole('button', { name: '确认', exact: true }).click()
  await expect(brackets).toHaveCount(0)
  await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*3/)
  await exits.click()
  await expect(brackets.getByRole('textbox', { name: '止损价' })).toHaveValue('90')
  await expect(brackets.getByRole('textbox', { name: '止盈价' })).toHaveValue('120')
  await brackets.getByRole('checkbox', { name: '止盈', exact: true }).uncheck()
  await brackets.getByRole('checkbox', { name: '止损', exact: true }).uncheck()
  await brackets.getByRole('button', { name: '确认', exact: true }).click()
  await expect(brackets).toHaveCount(0)
  await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*1/)
  await cancel.click()
  await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*0/)
  await account.getByRole('tab', { name: '全部委托' }).click()
  await expect(account.getByRole('row').filter({ hasText: 'SIM1USDT' })).toContainText(['撤', '撤', '撤'])
  await orderTicket.getByRole('tab', { name: '市价', exact: true }).click()
  await amount.fill('0.01')
  await orderTicket.getByRole('button', { name: '开多', exact: true }).click()
  await expect(account.getByRole('tab', { name: /^仓位/ })).toHaveText(/仓位\s*1/)
  await account.getByRole('tab', { name: /^成交/ }).click()
  // 模拟撮合可能把这笔市价单分成多笔成交。
  await expect(account.getByRole('row')).toContainText([/SIM1USDT\.P.*买/])
  await account.getByRole('tab', { name: '资产' }).click()
  await expect(account.locator('.k-acct')).toBeVisible()
  await account.getByRole('tab', { name: '风险管理' }).click()
  await expect(account.getByRole('tabpanel')).toContainText('练习')
  await expect(orderTicket.getByRole('slider', { name: '占可用的比例' })).toBeEnabled()
  // 原件的百分比停靠点放在 aria-hidden 容器，读屏使用同一条滑杆。
  await expect(orderTicket.getByText('25%', { exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menuitem', { name: '交易', exact: true }).click()
  await expect(orderTicket.getByRole('tab', { name: '限价', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(ticket).toContainText('SIM1USDT.P')
  await expect(account.getByRole('tab', { name: /^仓位/ })).toHaveText(/仓位\s*1/)
})

test('J06 模拟盘从图表右键将市价票据切到指定限价，只生成草稿', async ({ page, rig: _rig }) => {
  test.setTimeout(90_000)
  await openApp(page, '/', { firstScreen: true })
  const plot = chart(page)
  await connectSim(page)
  await expect(plot.getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价/)
  await openCryptoPaper(await openConnections(page, '连接'))
  await closeConnections(page)
  const ticket = page.getByRole('region', { name: /^下单(?:面板|（窗格)/ })
  await expect(ticket).toContainText('练习')
  const form = ticket.locator('[data-slot="order-ticket"]')
  const price = form.locator('input[data-slot="ticket-price"]')
  await ticket.getByRole('button', { name: '从图表带入限价' }).click()
  await expect(page.getByText('只填入限价，仍需在票据中点下单。')).toBeVisible()
  await page.keyboard.press('Escape')
  await form.getByRole('tab', { name: '市价', exact: true }).click()
  await expect(price).toHaveCount(0)
  await form.getByRole('textbox', { name: '按数量', exact: true }).fill('0.01')

  // 按 J05 在主图右键。菜单值来自点击时的价轴，不能拿随后变化的最新价作比较。
  const pickPrice = async () => {
    const box = (await plot.locator('.kc-chart-plot').boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3, { button: 'right' })
    const item = page.getByRole('menuitem', { name: /^在 [\d,.]+ 下单…/ })
    await expect(item).toBeEnabled()
    const picked = Number((await item.innerText()).match(/在 ([\d,.]+) 下单…/)![1].replaceAll(',', ''))
    await item.click()
    return picked
  }
  const picked = await pickPrice()
  await expect(form.getByRole('tab', { name: '限价', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(price).toBeVisible()
  await expect.poll(async () => Number((await price.inputValue()).replaceAll(',', ''))).toBe(picked)
  // 价轴会随行情重排，按刚选中的价格反查画布坐标，确认命中的是实际绘制的草稿线。
  await expect
    .poll(() =>
      page.evaluate((value) => {
        const charts = (globalThis as unknown as { katanaCharts: Map<string, ChartApi> }).katanaCharts
        const api = [...charts.values()][0]!
        const y = api.priceToCoordinate(value)
        return y === null ? null : api.hitAt(api.element.clientWidth / 2, y)
      }, picked),
    )
    .toBe('trade:ticket')
  const account = page.getByRole('region', { name: /^账户（窗格/ })
  await account.getByRole('tab', { name: '全部委托' }).click()
  await expect(account).toContainText('还没有订单')

  // 关闭票据再选价，新窗格要接住挂载前送到的价格。
  await ticket.locator('.kc-panel-header').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(ticket).toHaveCount(0)
  const reopened = await pickPrice()
  await expect(price).toBeVisible()
  await expect.poll(async () => Number((await price.inputValue()).replaceAll(',', ''))).toBe(reopened)
  await expect(account).toContainText('还没有订单')
})

test('J06 窄账户栏用滚轮横移，能看全风险管理再返回仓位', async ({ page, rig: _rig }) => {
  await openApp(page, '/', { firstScreen: true })
  await page
    .getByRole('region', { name: /^下单(?:面板|（窗格)/ })
    .getByRole('button', { name: '开本机模拟账户' })
    .click()
  await page
    .getByRole('region', { name: '模拟盘', exact: true })
    .getByRole('button', { name: '开户', exact: true })
    .click()
  await page.setViewportSize({ width: 920, height: 790 })
  const tabs = page.getByRole('tablist', { name: '账户明细' })
  await expect(tabs).toHaveAttribute('data-more-right', '')
  await tabs.hover()
  await page.mouse.wheel(0, 300)
  // 滚到头时末个页签可能差不到 1px（亚像素取整），看得全即可。
  await expect(tabs.getByRole('tab', { name: '风险管理' })).toBeInViewport({ ratio: 0.99 })
  await expect(tabs).toHaveAttribute('data-more-left', '')
  await page.mouse.wheel(0, -300)
  await expect(tabs.getByRole('tab', { name: /^仓位/ })).toBeInViewport({ ratio: 1 })
})

test(
  'J06 手动交易从下单面板开模拟盘，查看委托，减仓，设置保护并全部平仓',
  { tag: '@feature:下单时带止盈止损' },
  async ({ page, rig: _rig }) => {
    test.setTimeout(90_000)
    await openApp(page, '/', { firstScreen: true })
    await connectSim(page)
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价/)
    const ticket = page.getByRole('region', { name: /^下单(?:面板|（窗格)/ })
    const orderTicket = ticket.locator('[data-slot="order-ticket"]')
    const amount = orderTicket.getByRole('textbox', { name: '按数量', exact: true })
    const account = page.getByRole('region', { name: /^账户（窗格/ })
    await ticket.getByRole('button', { name: '开本机模拟账户' }).click()
    const paper = page.getByRole('region', { name: '模拟盘', exact: true })
    await expect(paper.getByRole('button', { name: '加密', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await paper.getByRole('button', { name: '开户', exact: true }).click()
    await expect(ticket).toContainText('练习')
    await orderTicket.getByRole('tab', { name: '市价', exact: true }).click()
    await amount.fill('0.02')
    await expect(amount).toHaveValue('0.02')
    await orderTicket.getByRole('button', { name: '开多', exact: true }).click()
    await ticket.getByRole('button', { name: '查看委托' }).click()
    await expect(account.getByRole('row').filter({ hasText: 'SIM1USDT' })).toContainText('已成交')
    await account.getByRole('tab', { name: /^仓位/ }).click()
    const close = account.getByRole('button', { name: /^平仓 SIM1USDT/ })
    const confirm = page.getByRole('dialog', { name: '平仓', exact: true })
    await close.click()
    await confirm.getByRole('checkbox', { name: '部分平仓' }).click()
    await confirm.getByRole('textbox', { name: '平仓数量' }).fill('0.01')
    await confirm.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(confirm).toHaveCount(0)
    await expect(account.getByRole('row').filter({ hasText: 'SIM1USDT' })).toContainText('0.01')
    await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*0/)
    await account.getByRole('button', { name: /^设置止盈止损 SIM1USDT/ }).click()
    const protection = page.getByRole('dialog', { name: '保护仓位' })
    for (const [leg, price] of [
      ['止盈', '200000'],
      ['止损', '1000'],
    ] as const) {
      await protection.getByRole('checkbox', { name: leg, exact: true }).check()
      await protection.getByRole('textbox', { name: leg + '价' }).fill(price)
    }
    await expect(protection.getByRole('group', { name: '止盈', exact: true })).toContainText(/\+[\d.]+ USDT/)
    await protection.getByRole('button', { name: '确认', exact: true }).click()
    await expect(protection).toHaveCount(0)
    await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*2/)
    await close.click()
    await confirm.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(account.getByRole('tab', { name: /^仓位/ })).toHaveText(/仓位\s*0/)
    await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*0/)

    await page.getByRole('button', { name: /^最近平仓 SIM1USDT/ }).click()
    await expect(page.getByRole('heading', { name: '单笔复盘' })).toBeVisible()
    await expect(page.getByRole('region', { name: '本笔成交时间线' })).toBeVisible()
    await expect(page.getByRole('region', { name: /^本笔结算 · SIM1USDT/ })).toContainText('手续费')
    await page.getByRole('button', { name: '返回看盘' }).click()
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toBeVisible()
    await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*0/)

    // 再从原生票据随市价开仓单带两条保护腿，图上核对实际持仓与保护数量，再从平仓页只减仓。
    await orderTicket.getByRole('tab', { name: '市价', exact: true }).click()
    await amount.fill('0.02')
    await expect(orderTicket.getByRole('button', { name: '开空', exact: true })).toBeVisible()
    await orderTicket.getByRole('switch', { name: '止盈止损', exact: true }).click()
    await orderTicket.getByRole('textbox', { name: '止盈价', exact: true }).fill('200000')
    await orderTicket.getByRole('textbox', { name: '止损价', exact: true }).fill('1000')
    // 规则填了一半又关掉止盈止损：照样能开仓，不拿收起来的规则拦人
    await orderTicket.getByRole('checkbox', { name: '自动保本', exact: true }).click()
    await orderTicket.getByRole('switch', { name: '止盈止损', exact: true }).click()
    await orderTicket.getByRole('button', { name: '开多', exact: true }).click()
    await expect(account.getByRole('tab', { name: /^仓位/ })).toHaveText(/仓位\s*1/)
    await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*0/)
    await orderTicket.getByRole('button', { name: '平仓', exact: true }).click()
    await amount.fill('0.02')
    await orderTicket.getByRole('button', { name: '平多', exact: true }).click()
    await expect(account.getByRole('tab', { name: /^仓位/ })).toHaveText(/仓位\s*0/)
    await orderTicket.getByRole('button', { name: '开仓', exact: true }).click()
    await amount.fill('0.02')
    await orderTicket.getByRole('switch', { name: '止盈止损', exact: true }).click()
    await orderTicket.getByRole('checkbox', { name: '自动保本', exact: true }).click()
    await orderTicket.getByRole('textbox', { name: '止盈价', exact: true }).fill('200000')
    await orderTicket.getByRole('textbox', { name: '止损价', exact: true }).fill('1000')
    await orderTicket.getByRole('button', { name: '开多', exact: true }).click()
    await expect(account.getByRole('tab', { name: /^仓位/ })).toHaveText(/仓位\s*1/)
    await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*2/)
    const tradeLines = chart(page).getByRole('list', { name: '图上的交易线' }).getByRole('listitem')
    await expect(tradeLines).toHaveText([
      /^模拟 多 0\.02 /,
      /^止盈 · 0\.02 \+[\d,.]+ USDT$/,
      /^止损 · 0\.02 -[\d,.]+ USDT$/,
    ])
    await orderTicket.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(orderTicket.getByRole('button', { name: '平空', exact: true })).toBeVisible()
    await amount.fill('0.02')
    await orderTicket.getByRole('button', { name: '平多', exact: true }).click()
    await expect(account.getByRole('tab', { name: /^仓位/ })).toHaveText(/仓位\s*0/)
    await expect(account.getByRole('tab', { name: /^当前委托/ })).toHaveText(/当前委托\s*0/)
    await expect(tradeLines).toHaveCount(0)
  },
)

test(
  'J06 模拟成交后分档设置退出，共用止损，修改第二档并平仓',
  { tag: ['@feature:分档止盈止损', '@feature:移动止损', '@feature:自动保本'] },
  async ({ page, rig: _rig }) => {
    test.setTimeout(90_000)
    await openApp(page, '/', { firstScreen: true })
    await connectSim(page)
    await expect(chart(page).getByRole('group', { name: 'SIM1USDT.P 图表' })).toContainText(/最新一根.*现价/)
    const ticket = page.getByRole('region', { name: /^下单(?:面板|（窗格)/ })
    const orderTicket = ticket.locator('[data-slot="order-ticket"]')
    const amount = orderTicket.getByRole('textbox', { name: '按数量', exact: true })
    const account = page.getByRole('region', { name: /^账户（窗格/ })
    await ticket.getByRole('button', { name: '开本机模拟账户' }).click()
    const paper = page.getByRole('region', { name: '模拟盘', exact: true })
    await expect(paper.getByRole('button', { name: '加密', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await paper.getByRole('button', { name: '开户', exact: true }).click()
    await expect(ticket).toContainText('练习')
    await orderTicket.getByRole('tab', { name: '市价', exact: true }).click()
    await amount.fill('0.02')
    await expect(amount).toHaveValue('0.02')
    await orderTicket.getByRole('button', { name: '开多', exact: true }).click()
    await ticket.getByRole('button', { name: '查看委托' }).click()
    await expect(account.getByRole('row').filter({ hasText: 'SIM1USDT' })).toContainText('已成交')
    await account.getByRole('tab', { name: /^仓位/ }).click()
    const open = account.getByRole('button', { name: /^设置止盈止损 SIM1USDT/ })
    await expect(open).toHaveText('未设保护')
    await open.click()
    const d = page.getByRole('dialog', { name: '保护仓位' })
    const field = (name: string) => d.getByRole('textbox', { name, exact: true })
    const submit = d.getByRole('button', { name: '确认', exact: true })
    const auto = (name: string) => d.getByRole('checkbox', { name, exact: true })
    // 止损带移动止损和自动保本：确认后再打开还在
    await auto('止损').click()
    await field('止损价').fill('1000')
    await auto('移动止损').click()
    await field('移动止损 · 每走').fill('4000')
    await field('移动止损 · 移动').fill('2000')
    await auto('自动保本').click()
    await field('自动保本 · 触发').fill('5000')
    await submit.click()
    await expect(d).toHaveCount(0)
    await account.getByRole('button', { name: /^(设置|修改)?.*止盈止损 SIM1USDT/ }).click()
    await expect(auto('移动止损')).toBeChecked()
    await expect(auto('自动保本')).toBeChecked()
    await d.getByRole('group', { name: '出场方式' }).getByRole('button', { name: '多级', exact: true }).click()
    for (const n of [1, 2]) {
      await expect(field(`第${n}档数量`)).toHaveValue('0.01')
      await d
        .getByRole('group', { name: `第${n}档`, exact: true })
        .getByRole('checkbox', { name: '止盈' })
        .click()
      await field(`第${n}档止盈`).fill(n === 1 ? '160000' : '200000')
      await expect(field(`第${n}档止损`)).toHaveValue('1000')
    }
    await field('第2档数量').fill('0.02')
    await expect(d).toContainText('合计数量超过当前持仓')
    await expect(submit).toBeDisabled()
    await field('第2档数量').fill('0.01')
    await submit.click()
    await expect(d).toHaveCount(0)
    const orders = account.getByRole('tab', { name: /^当前委托/ })
    await expect(orders).toHaveText(/当前委托\s*4/)
    await expect(open).toHaveText('保护 2 档')
    const lines = chart(page).getByRole('list', { name: '图上的交易线' })
    await expect(lines).toContainText('止盈 #2 · 0.01')
    await open.click()
    await expect(submit).toBeDisabled()
    await field('第2档止盈').fill('210000')
    await submit.click()
    await expect(d).toHaveCount(0)
    await expect(orders).toHaveText(/当前委托\s*4/)
    await open.click()
    await expect(field('第1档止盈')).toHaveValue('160000')
    await expect(field('第2档止盈')).toHaveValue('210000')
    await d.getByRole('button', { name: '放弃', exact: true }).click()
    await account.getByRole('button', { name: /^平仓 SIM1USDT/ }).click()
    await page
      .getByRole('dialog', { name: '平仓', exact: true })
      .getByRole('button', { name: '平仓', exact: true })
      .click()
    await expect(orders).toHaveText(/当前委托\s*0/)
    await expect(account.getByRole('tab', { name: /^仓位/ })).toHaveText(/仓位\s*0/)
  },
)

// #3625：实盘账户、确认门槛空着（默认）。服务里的 OKX 实盘账户还没有场所、下不了单（#407），这里把服务推给页面的
// 账户与场所来源从模拟改写成实盘：页面当它是实盘，服务和假 OKX 仍是模拟盘，一张单也到不了真交易所。
test('J06 实盘账户门槛空着：下单面板点买入先确认，取消就不发单', async ({ page, rig }) => {
  test.setTimeout(120_000)
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  const orderWrites = () => rig.fake.account.writes().filter((item) => item.path === '/api/v5/trade/order')
  const buy = ticket.getByRole('button', { name: /^买入 0\.01 BTC/ })
  const dialog = page.getByRole('dialog')
  await page.routeWebSocket(new RegExp(`^ws://${new URL(rig.handoff.url).host}/`), (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) =>
      socket.send(typeof message === 'string' ? message.replaceAll('"source":"sim"', '"source":"live"') : message),
    )
  })

  await openApp(page)
  await openDefaultPerp(page)
  await connectOkx(page)
  await pickBtcPerp(page)
  await addPanelInDepthCell(page, '下单面板')
  await expect(ticket).toContainText('实盘')
  await ticket.getByRole('button', { name: '市价', exact: true }).click()

  await buy.click()
  await expect(dialog).toContainText('名义价值')
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toHaveCount(0)
  expect(orderWrites()).toHaveLength(0)

  // 确认以后发出去一张：上面的“没发单”不是因为这条路本来就发不出去
  await buy.click()
  await dialog.getByRole('button', { name: '买入', exact: true }).click()
  await expect.poll(() => orderWrites().length).toBe(1)
})
