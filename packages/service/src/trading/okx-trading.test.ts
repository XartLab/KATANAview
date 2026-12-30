// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync, StatementSync } from 'node:sqlite'
import { clientOrderIdOf } from '@katanaview/execution'
import type { Account } from '@katanaview/ledger'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { FAKE_INSTRUMENTS } from '../dev/fake-okx-data.ts'
import { until } from '../dev/okx-rig.ts'
import { BTC_PERP, posts, received, start, stop } from '../dev/okx-trading-rig.ts'

// OKX 模拟盘经网关下单（#407）：假 OKX 进程 → 账户管理器 → OKX 场所（只被网关建）→ 网关 → 台账。
// 假 OKX 只证明我们按这套格式发、按这套格式读；真 OKX 要本机用模拟盘密钥实测（没有测）。
const INST = 'BTC-USDT-SWAP'

afterEach(async () => {
  vi.restoreAllMocks()
  await stop()
})

it.each(['强平尾写', '提交'])('改佣金触发强平，%s 失败后回滚费率、撤单和成交，交易所仍可下单', async (fault) => {
  const t = await start()
  const paper = await t.send('account.paper.open', {
    input: { name: '模拟', market: 'crypto', initialCash: '1000', slippageBps: '0' },
  })
  const account = paper.id!
  expect(await t.placeReady({ account, type: 'market', qty: '19' })).toMatchObject({ ok: true })
  await until(() => t.okx.subscriptions.some((s) => s.channel === 'trades' && s.instId === INST), '订上模拟盘逐笔')
  const time = Date.now() + 1
  const push = (id: number, price: string) =>
    t.okx.push('trades', INST, {
      data: [{ instId: INST, tradeId: String(id), px: price, sz: '10000', side: 'sell', ts: String(time + id) }],
    })
  push(1, '1000')
  await until(() => t.trades().some((trade) => trade.accountId === account && trade.qty === '19'), '模拟开仓')
  const order = await t.place({ account, qty: '0.01', price: '800' })
  expect(order.ok).toBe(true)
  let seen = false
  const unsubscribe = t.scope.resolve('okx', t.scope.clock)!.feed!.subscribeTrades!(
    { symbol: BTC_PERP },
    (trades) => {
      seen ||= trades.some((trade) => trade.price === 954)
    },
    () => {},
  )
  const now = performance.now.bind(performance)
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 6000)
  const run = StatementSync.prototype.run
  const exec = DatabaseSync.prototype.exec
  let filled = false
  let failed = false
  const write = vi.spyOn(StatementSync.prototype, 'run').mockImplementation(function (this: StatementSync, ...args) {
    if (this.sourceSQL.includes('INTO ledger_orders') && typeof args[3] === 'string') {
      const row = JSON.parse(args[3])
      if (row.accountId === account && row.liquidation && row.state === 'filled') {
        filled = true
        if (fault === '强平尾写') {
          failed = true
          throw new Error(fault)
        }
      }
    }
    return run.apply(this, args as never)
  })
  const commit = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
    if (sql === 'COMMIT' && filled && !failed) {
      failed = true
      throw new Error(fault)
    }
    return exec.call(this, sql)
  })
  try {
    push(2, '954')
    await until(() => seen, '收到 954')
    const before = structuredClone(t.records.accounts.get(account))
    const result = await t.send('account.paper.settings', { account, input: { commissionRate: '0.005' } })
    expect(failed).toBe(true)
    expect(result.ok).toBe(false)
    await until(
      () => t.state()?.venues.some((v) => v.source === 'paper' && v.state === 'stopped') === true,
      '模拟场所已停',
    )
    expect(t.records.accounts.get(account)).toEqual(before)
    expect(t.records.orders.get(order.id!)?.state).toBe('working')
    expect(
      t
        .trades()
        .filter((trade) => trade.accountId === account)
        .map((trade) => trade.side),
    ).toEqual(['buy'])
    expect(await t.send('order.cancel', { order: order.id })).toMatchObject({ ok: false, code: 'venue' })
    expect(await t.place({ price: '50000' })).toMatchObject({ ok: true })
    await received(t.okx, '/api/v5/trade/order')
  } finally {
    unsubscribe()
    commit.mockRestore()
    write.mockRestore()
    clock.mockRestore()
  }
})

/** 过了 OKX 还可能收下请求的时限（venue.ts 的 LANDS_MS）；用完由 afterEach 还原。 */
function landingOver() {
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + 61_000)
}

describe('OKX 模拟盘下单（A：场所骨架、限价市价、撤单改单、净持仓只减仓、锁与实盘）', () => {
  it('远离市价挂一张限价单：张数按面值换算（0.03 BTC = 3 张），带 clOrdId 与 tag；台账里只有这一张，状态是挂着；撤掉后变撤销', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000' })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order')
    const sent = posts(t.okx, '/api/v5/trade/order')
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toMatchObject({
      instId: INST,
      side: 'buy',
      ordType: 'limit',
      sz: '3',
      px: '50000',
      tdMode: 'cross',
      tag: 'katanaConsole',
      clOrdId: clientOrderIdOf(placed.id!),
    })
    // 推送回来的委托认领到我们那张台账委托上，不会多出第二张
    await until(() => t.orders().some((order) => order.exchangeOrderId?.startsWith('FO')), '委托号认领')
    expect(t.orders()).toHaveLength(1)
    expect(t.orders()[0]).toMatchObject({ id: placed.id, state: 'working', qty: '0.03', price: '50000' })

    const canceled = await t.send('order.cancel', { order: placed.id })
    expect(canceled.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/cancel-order')
    await until(() => t.orders()[0].state === 'canceled', '撤销推送写进台账')
    expect(posts(t.okx, '/api/v5/trade/cancel-order')[0].body).toMatchObject({
      instId: INST,
      clOrdId: clientOrderIdOf(placed.id!),
    })
  })

  it.each([
    [false, '50000'],
    [true, '49000'],
  ])('改单没有回话（交易所处理了：%s）：查到实际委托就放开，能接着改（#3563）', async (process, actual) => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000' })
    await until(() => t.orders().some((order) => order.exchangeOrderId?.startsWith('FO')), '委托号认领')
    t.okx.account.dropNextResponse('/api/v5/trade/amend-order', { process })
    expect((await t.send('order.amend', { order: placed.id, patch: { price: '49000' } })).ok).toBe(true)
    await until(() => t.orders()[0].comment?.includes('改单没有回话') === true, '查到实际委托')
    expect(t.orders()[0]).toMatchObject({ price: actual, state: 'working' })
    expect((await t.send('order.amend', { order: placed.id, patch: { price: '48000' } })).ok).toBe(true)
    await until(() => t.orders()[0].price === '48000', '第二次改单生效')
    // 掐断前没处理的那次不计数；没有自动重发
    expect(posts(t.okx, '/api/v5/trade/amend-order')).toHaveLength(process ? 2 : 1)
  })

  it('没回话的改单已被推送确认，接着又改了一次：前一次的核实不来搅后一次', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000' })
    await until(() => t.orders().some((order) => order.exchangeOrderId?.startsWith('FO')), '委托号认领')
    t.okx.account.dropNextResponse('/api/v5/trade/amend-order', { process: true })
    expect((await t.send('order.amend', { order: placed.id, patch: { price: '49000' } })).ok).toBe(true)
    await until(() => t.orders()[0].price === '49000', '推送确认第一次')
    expect((await t.send('order.amend', { order: placed.id, patch: { price: '48000' } })).ok).toBe(true)
    await until(() => t.orders()[0].price === '48000', '第二次改单生效')
    // 第一次的核实在第 1、3、7 秒
    await new Promise((resolve) => setTimeout(resolve, 7_500))
    expect(t.orders()[0]).toMatchObject({ price: '48000', state: 'working' })
    expect(t.orders()[0].comment ?? '').not.toContain('没有改成')
  }, 20_000)

  it('改单：改价发 amend-order（按 clOrdId），推送回来台账里的价变了', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000' })
    await until(() => t.orders().some((order) => order.exchangeOrderId?.startsWith('FO')), '委托号认领')
    const amended = await t.send('order.amend', { order: placed.id, patch: { price: '49000', qty: '0.04' } })
    expect(amended.ok).toBe(true)
    await until(() => t.orders()[0].price === '49000' && t.orders()[0].qty === '0.04', '改单推送写进台账')
    expect(posts(t.okx, '/api/v5/trade/amend-order')[0].body).toMatchObject({
      clOrdId: clientOrderIdOf(placed.id!),
      newPx: '49000',
      newSz: '4',
    })
  })

  it('市价开多，持仓出现；平仓发的是只减仓单（reduceOnly），持仓清零', async () => {
    const t = await start()
    const opened = await t.placeReady({ type: 'market', qty: '0.02' })
    expect(opened.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order')
    await until(() => t.trades().length === 1, '成交写进台账')
    expect(t.trades()[0]).toMatchObject({ side: 'buy', qty: '0.02' })
    expect(posts(t.okx, '/api/v5/trade/order')[0].body).toMatchObject({ ordType: 'market', sz: '2' })
    expect(posts(t.okx, '/api/v5/trade/order')[0].body).not.toHaveProperty('reduceOnly')

    const closed = await t.send('position.close', { account: t.accountId, instrument: BTC_PERP })
    expect(closed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order', 2)
    await until(() => t.trades().length === 2, '平仓成交写进台账')
    expect(posts(t.okx, '/api/v5/trade/order')[1].body).toMatchObject({ side: 'sell', sz: '2', reduceOnly: true })
    expect(t.okx.account.allFills()).toHaveLength(2)
  })

  it('现货模式的账户下合约单：账户层级进台账，OKX 回 51010，委托标已拒绝并写怎么改', async () => {
    const t = await start({ acctLv: '1' })
    expect([...t.records.accounts.values()][0]!.venue?.level).toBe('1')
    const placed = await t.placeReady({ price: '50000' })
    expect(placed.ok).toBe(true)
    await until(() => t.orders().some((order) => order.state === 'rejected'), '被拒写进台账')
    expect(t.orders()[0]!.comment).toContain('账户模式不支持合约')
    expect(t.orders()[0]!.comment).toContain('51010')
  })

  it('交易锁锁着：增加敞口的单被网关拒，假服务一个写请求都没收到', async () => {
    const t = await start()
    await t.placeReady({ price: '50000' }) // 先确认目录读到了
    const before = t.okx.account.writes().length
    await t.send('lock.set', { locked: true })
    const rejected = await t.place({ type: 'market', qty: '0.02' })
    expect(rejected).toMatchObject({ ok: false, code: 'locked' })
    expect(t.okx.account.writes()).toHaveLength(before)
    expect(t.orders()).toHaveLength(1)
  })

  it('市价单要标记价：问到的品种才订 mark-price 通道；收到之前拒并说明（placeReady 重试到收到），限价单不要标记价', async () => {
    const t = await start()
    expect(t.okx.subscriptions.filter((item) => item.channel === 'mark-price')).toHaveLength(0)
    // 限价单不需要标记价，但问到品种就订上了（风控要用）
    const limit = await t.placeReady({ price: '50000' })
    expect(limit.ok).toBe(true)
    await until(() => t.okx.subscriptions.some((item) => item.channel === 'mark-price'), '订上标记价')
    expect(t.okx.subscriptions.filter((item) => item.channel === 'mark-price')).toEqual([
      { op: 'subscribe', channel: 'mark-price', instId: INST },
    ])
    const market = await t.placeReady({ type: 'market', qty: '0.02' })
    expect(market.ok).toBe(true)
  })

  it('张数不是 lotSz 的整数倍：在写台账、发请求之前拒并说明', async () => {
    const t = await start()
    await t.placeReady({ price: '50000' })
    const before = t.okx.account.writes().length
    const rejected = await t.place({ qty: '0.025', price: '50000' })
    expect(rejected).toMatchObject({ ok: false, code: 'invalid' })
    expect(JSON.stringify(rejected.message)).toContain('步长')
    expect(t.okx.account.writes()).toHaveLength(before)
    expect(t.orders()).toHaveLength(1)
  })

  it('有效期：IOC 限价单挂不上时立刻撤销，台账里是撤销', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000', tif: 'IOC' })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order')
    expect(posts(t.okx, '/api/v5/trade/order')[0].body).toMatchObject({ ordType: 'ioc' })
    await until(() => t.orders().some((order) => order.state === 'canceled'), 'IOC 撤销写进台账')
    expect(t.orders()[0].tif).toBe('IOC')
  })

  it('实盘账户下不了单：账户在台账里，但没有场所，假服务没收到请求', async () => {
    const t = await start()
    await t.placeReady({ price: '50000' })
    t.trading.reports.link(
      { provider: 'okx', ref: 'okx:9999:live', env: 'live', name: 'OKX 9999', currency: 'USDT' },
      'connected',
      false,
    )
    await until(
      () => [...t.records.accounts.values()].some((item) => item.external?.ref === 'okx:9999:live'),
      '实盘账户进台账',
    )
    const liveAccount = [...t.records.accounts.values()].find((item) => item.external?.ref === 'okx:9999:live')!
    const before = t.okx.account.writes().length
    const rejected = await t.place({ account: liveAccount.id, price: '50000' })
    expect(rejected).toMatchObject({ ok: false, code: 'venue' })
    expect(t.okx.account.writes()).toHaveLength(before)
  })
})

describe('B：待核实与按 clOrdId 对账', () => {
  const dropped = async (processed: boolean) => {
    const t = await start()
    await t.placeReady({ price: '50000' }) // 目录读到了
    await received(t.okx, '/api/v5/trade/order')
    t.okx.account.dropNextResponse('/api/v5/trade/order', { process: processed })
    const placed = await t.place({ price: '49000' })
    expect(placed.ok).toBe(true)
    await until(
      () => (t.state()?.unverified ?? []).some((item) => item.orderId === placed.id),
      '发出后没回话的单标待核实',
    )
    return { t, placed }
  }

  it('发出后没回话、交易所其实收到了：标待核实，不自动重发；重连后按 clOrdId 查到，变成真实状态', async () => {
    const { t, placed } = await dropped(true)
    const sends = () =>
      posts(t.okx, '/api/v5/trade/order').filter((item) => (item.body as { px?: string }).px === '49000')
    expect(sends()).toHaveLength(1)
    t.okx.dropSockets()
    await until(() => !(t.state()?.unverified ?? []).some((item) => item.orderId === placed.id), '核实完待核实清掉')
    const order = t.orders().find((item) => item.id === placed.id)!
    expect(order.state).toBe('working')
    expect(order.exchangeOrderId).toMatch(/^FO/)
    expect(t.orders().filter((item) => item.price === '49000')).toHaveLength(1)
    expect(sends()).toHaveLength(1)
  })

  it('发出后没回话、交易所其实没收到：时限内重连查不到仍是待核实，过了时限才标未送达（被拒），不重发', async () => {
    const { t, placed } = await dropped(false)
    const asked = () =>
      t.okx.requests.filter((item) => item.path === '/api/v5/trade/order' && item.method === 'GET').length
    const before = asked()
    t.okx.dropSockets()
    await until(() => asked() > before, '重连后问过一次')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(t.orders().find((item) => item.id === placed.id)?.state).toBe('working')
    expect(t.state()?.unverified.some((item) => item.orderId === placed.id)).toBe(true)
    landingOver()
    t.okx.dropSockets()
    await until(() => t.orders().find((item) => item.id === placed.id)?.state === 'rejected', '未送达写进台账')
    expect(t.orders().find((item) => item.id === placed.id)!.comment).toContain('未送达')
    await until(() => !(t.state()?.unverified ?? []).some((item) => item.orderId === placed.id), '待核实清掉')
    expect(
      posts(t.okx, '/api/v5/trade/order').filter((item) => (item.body as { px?: string }).px === '49000'),
    ).toHaveLength(0)
  })

  it('交易所拒了（重复的 clOrdId）：委托标被拒，理由写进备注', async () => {
    const t = await start()
    const first = await t.placeReady({ price: '50000' })
    await received(t.okx, '/api/v5/trade/order')
    const order = t.orders().find((item) => item.id === first.id)!
    // 假 OKX 里已经有这个 clOrdId 的单：再发同一张（重放）会被交易所拒绝
    expect(clientOrderIdOf(order.id)).toMatch(/^k[A-Za-z0-9]{1,31}$/)
    const rest = t.manager.tradeSession()!.rest
    const again = await rest.submit({
      instId: INST,
      tdMode: 'cross',
      clOrdId: clientOrderIdOf(order.id),
      tag: 'katanaConsole',
      side: 'buy',
      ordType: 'limit',
      sz: '3',
      px: '50000',
    })
    expect(again).toMatchObject({ kind: 'rejected', code: '51016' })
  })
})

describe('C：双向持仓 posSide', () => {
  it('每张单都带 posSide：买入开多、卖出开空；平多只发 sell + long，不会开空', async () => {
    const t = await start({ hedge: true })
    const long = await t.placeReady({ type: 'market', qty: '0.02' })
    expect(long.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order')
    expect(posts(t.okx, '/api/v5/trade/order')[0].body).toMatchObject({ side: 'buy', posSide: 'long' })
    expect(posts(t.okx, '/api/v5/trade/order')[0].body).not.toHaveProperty('reduceOnly')
    const short = await t.place({ type: 'market', side: 'sell', qty: '0.01' })
    expect(short.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order', 2)
    expect(posts(t.okx, '/api/v5/trade/order')[1].body).toMatchObject({ side: 'sell', posSide: 'short' })
  })
})

describe('止盈止损是一对 OCO（语义照 OKX 的 TP/SL，官方文档没读到，待核对）', () => {
  it('入场单还没成交就撤：附带的止盈止损随之撤掉；成交后撤其中任一张是撤整对，两张一起变已撤', async () => {
    const t = await start()
    // 远离市价的限价单，不会成交：撤入场单，两张出场单一起作废
    const far = await t.placeReady({ price: '50000', takeProfit: '55000', stopLoss: '48000' })
    expect(far.ok).toBe(true)
    const [entry, tp, sl] = (far as { ids?: string[] }).ids!
    await received(t.okx, '/api/v5/trade/order')
    expect((await t.send('order.cancel', { order: entry })).ok).toBe(true)
    await until(
      () => [entry, tp, sl].every((id) => t.orders().find((item) => item.id === id)?.state === 'canceled'),
      '入场单与两张出场单都撤了',
    )

    // 市价成交后的一对是交易所里的同一项算法单：撤止损，把止盈按原样另挂一张，再撤旧的那项（共用止盈那张的客户端号）
    const filled = await t.send('order.place', {
      request: {
        account: t.accountId,
        instrument: BTC_PERP,
        side: 'buy',
        type: 'market',
        qty: '0.02',
        takeProfit: '65000',
        stopLoss: '58000',
      },
    })
    const [, tp2, sl2] = (filled as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '开仓成交')
    expect((await t.send('order.cancel', { order: sl2 })).ok).toBe(true)
    await until(
      () => [tp2, sl2].every((id) => t.orders().find((item) => item.id === id)?.state === 'canceled'),
      '旧的一对撤了，要留的止盈另挂（#3600）',
    )
    expect(posts(t.okx, '/api/v5/trade/cancel-algos').map((item) => item.body)).toEqual([
      [{ instId: INST, algoClOrdId: clientOrderIdOf(tp2) }],
    ])
  })

  it('入场已成交，改止损走共用的算法单号，只修改止损一侧', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', takeProfit: '65000', stopLoss: '58000' })
    const [, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '开仓成交')
    expect(await t.send('order.amend', { order: sl, patch: { stopPrice: '59000' } })).toMatchObject({ ok: true })
    await until(() => t.orders().find((item) => item.id === sl)?.stopPrice === '59000', '确认止损改价')
    expect(posts(t.okx, '/api/v5/trade/amend-algos').map((item) => item.body)).toEqual([
      {
        instId: INST,
        algoClOrdId: clientOrderIdOf(tp),
        newSlTriggerPx: '59000',
        newSlOrdPx: '-1',
        newSlTriggerPxType: 'last',
      },
    ])
    expect(t.orders().find((item) => item.id === tp)?.price).toBe('65000')
  })

  it('一张触发成交：对侧的子单在台账里作废；交易所那项触发后自己结束了，不再发撤算法单的请求', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', takeProfit: '65000', stopLoss: '58000' })
    const [, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '开仓成交')
    // 同一项里止盈止损共用止盈那张的客户端号；触发的是止损那一边
    t.okx.account.triggerAlgo(clientOrderIdOf(tp), 'sl')
    await until(
      () => t.orders().find((item) => item.id === sl)?.state === 'filled',
      '止损成交（认到止损那张，不是止盈）',
    )
    await until(() => t.orders().find((item) => item.id === tp)?.state === 'canceled', '对侧止盈作废')
    expect(t.trades()[1]).toMatchObject({ side: 'sell', qty: '0.02', price: '58000', orderId: sl })
    expect(t.okx.account.positionSize(INST)).toBe('0')
    expect(posts(t.okx, '/api/v5/trade/cancel-algos')).toHaveLength(0)
  })

  it('触发的是止盈（交易所没有 actualSide）：成交价离止盈的触发价近，按成交价认到止盈那张，止损作废', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', takeProfit: '65000', stopLoss: '58000' })
    const [, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '开仓成交')
    t.okx.account.triggerAlgo(clientOrderIdOf(tp), 'tp', { actualSide: false })
    await until(() => t.orders().find((item) => item.id === tp)?.state === 'filled', '止盈成交')
    await until(() => t.orders().find((item) => item.id === sl)?.state === 'canceled', '对侧止损作废')
    expect(t.trades()[1]).toMatchObject({ side: 'sell', qty: '0.02', price: '65000', orderId: tp })
  })
})

describe('保护单的数量跟成交量走，不跟原委托量走（#2332）', () => {
  /** 限价 0.1（10 张）远离市价挂着，随单带止盈止损；返回入场单与两张子单的台账号、交易所里的委托号。 */
  async function placeBracketed(t: Awaited<ReturnType<typeof start>>) {
    const placed = await t.placeReady({ price: '50000', qty: '0.1', takeProfit: '65000', stopLoss: '48000' })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order')
    const [entry, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(
      () =>
        t
          .orders()
          .find((item) => item.id === entry)
          ?.exchangeOrderId?.startsWith('FO') === true,
      '入场单认领',
    )
    return { entry, tp, sl, exchangeId: t.orders().find((item) => item.id === entry)!.exchangeOrderId! }
  }
  const qtyOf = (t: Awaited<ReturnType<typeof start>>, id: string) => t.orders().find((item) => item.id === id)?.qty

  it('请求里止盈止损在同一项（tp+sl 一起），没有 sz', async () => {
    const t = await start()
    const { tp } = await placeBracketed(t)
    const body = posts(t.okx, '/api/v5/trade/order')[0].body as { sz: string; attachAlgoOrds: unknown[] }
    expect(body.sz).toBe('10')
    expect(body.attachAlgoOrds).toEqual([
      {
        attachAlgoClOrdId: clientOrderIdOf(tp),
        tpTriggerPx: '65000',
        tpOrdPx: '-1',
        slTriggerPx: '48000',
        slOrdPx: '-1',
      },
    ])
  })

  it('委托 0.1、成交 0.04 后撤掉剩余：交易所里的保护数量、台账里两张子单的数量都是 0.04；触发后持仓归零，不反向开仓', async () => {
    const t = await start()
    const { entry, tp, sl, exchangeId } = await placeBracketed(t)
    // 还一手没成交：子单还是预定的保护，数量留着原委托量
    expect(qtyOf(t, tp)).toBe('0.1')
    expect(qtyOf(t, sl)).toBe('0.1')

    t.okx.account.fill(exchangeId, { tradeId: 'PART-1', px: '50000', sz: '4' })
    t.okx.account.setPosition({ posId: 'P-BTC-USDT-SWAP-net', instId: INST, pos: '4', avgPx: '50000' })
    await until(() => qtyOf(t, tp) === '0.04' && qtyOf(t, sl) === '0.04', '成交 0.04：两张子单的数量跟到 0.04')

    expect((await t.send('order.cancel', { order: entry })).ok).toBe(true)
    await until(() => t.orders().find((item) => item.id === entry)?.state === 'canceled', '剩余的撤掉了')
    // 撤剩余以后：入场单成交 0.04、已撤；保护单还在，数量仍是 0.04（不是 0.1）
    expect(t.orders().find((item) => item.id === entry)).toMatchObject({ filledQty: '0.04', state: 'canceled' })
    expect(t.orders().find((item) => item.id === tp)).toMatchObject({ state: 'working', qty: '0.04' })
    expect(t.orders().find((item) => item.id === sl)).toMatchObject({ state: 'working', qty: '0.04' })
    // 交易所那边：这一项算法单保护的就是已成交的 4 张，与持仓一样
    expect(t.okx.account.algoSize(clientOrderIdOf(tp))).toBe('4')
    expect(t.okx.account.positionSize(INST)).toBe('4')

    // 止损触发：平掉 4 张，持仓归零（不是平掉以后再反向开 6 张），止损子单成交、止盈作废
    t.okx.account.triggerAlgo(clientOrderIdOf(tp), 'sl')
    await until(() => t.orders().find((item) => item.id === sl)?.state === 'filled', '止损成交')
    await until(() => t.orders().find((item) => item.id === tp)?.state === 'canceled', '止盈作废')
    expect(t.okx.account.positionSize(INST)).toBe('0')
    expect(t.orders().find((item) => item.id === sl)).toMatchObject({ qty: '0.04', filledQty: '0.04' })
    expect(t.trades().at(-1)).toMatchObject({ side: 'sell', qty: '0.04', price: '48000', orderId: sl })
  })

  it('入场单继续成交：保护单的数量跟着涨，成交满就是原委托量', async () => {
    const t = await start()
    const { tp, sl, exchangeId } = await placeBracketed(t)
    t.okx.account.fill(exchangeId, { tradeId: 'PART-1', px: '50000', sz: '4' })
    await until(() => qtyOf(t, tp) === '0.04', '成交 0.04')
    t.okx.account.fill(exchangeId, { tradeId: 'PART-2', px: '50000', sz: '6' })
    await until(() => qtyOf(t, tp) === '0.1' && qtyOf(t, sl) === '0.1', '成交满 0.1：子单的数量也是 0.1')
    expect(t.okx.account.algoSize(clientOrderIdOf(tp))).toBe('10')
  })
})

describe('急停不能让还有仓位的账户失去止损（#1991）', () => {
  type Listed = {
    id: string
    type: string
    state: string
    filledQty: string
    qty: string
    reduceOnly?: boolean
    reverse?: string
  }
  const estop = (t: Awaited<ReturnType<typeof start>>) =>
    t.send('risk.estop', {}) as unknown as Promise<
      Record<'canceled' | 'closed' | 'requested' | 'kept' | 'failed', Listed[]> & { id: string; positions: unknown[] }
    >
  /** 撤了的：交易所在返回之前就确认的算 canceled，还没确认的算 requested。 */
  const withdrawn = (result: Record<'canceled' | 'requested', Listed[]>) => [...result.canceled, ...result.requested]
  const stateOf = (t: Awaited<ReturnType<typeof start>>, id: string) => t.orders().find((item) => item.id === id)?.state

  it('模拟成交持续存盘失败：OKX 仍能撤单、下单，急停只把模拟挂单列为撤单失败（#3260）', async () => {
    const t = await start()
    const first = await t.placeReady({ price: '50000' })
    expect(first.ok).toBe(true)
    await until(() => !!t.records.orders.get(first.id!)?.exchangeOrderId, 'OKX 第一张挂单已确认')
    const paper = await t.send('account.paper.open', {
      input: { name: '模拟', market: 'crypto', initialCash: '10000', slippageBps: '0' },
    })
    expect(paper.ok).toBe(true)
    const resting = await t.place({ account: paper.id, price: '51000' })
    expect(resting.ok).toBe(true)
    const before = structuredClone(t.records.orders.get(resting.id!))
    expect(before).toMatchObject({ accountId: paper.id, state: 'working', filledQty: '0' })
    await until(() => t.okx.subscriptions.some((s) => s.channel === 'trades' && s.instId === INST), '订上模拟盘逐笔')

    const prices: number[] = []
    let listening = false
    const stopFeed = t.scope.resolve('okx', t.scope.clock)!.feed!.subscribeTrades!(
      { symbol: BTC_PERP },
      (trades) => prices.push(...trades.map((trade) => trade.price)),
      (up) => {
        listening = up
      },
    )
    await until(() => listening, '交易所行情订阅已就绪')
    let failed = false
    const run = StatementSync.prototype.run
    const write = vi.spyOn(StatementSync.prototype, 'run').mockImplementation(function (this: StatementSync, ...args) {
      if (
        this.sourceSQL.includes('INTO ledger_trades') &&
        typeof args[3] === 'string' &&
        JSON.parse(args[3]).accountId === paper.id
      ) {
        failed = true
        throw new Error('模拟成交存盘失败')
      }
      return run.apply(this, args as never)
    })
    try {
      t.okx.push('trades', INST, {
        data: [{ instId: INST, tradeId: '1', px: '50500', sz: '3', side: 'sell', ts: String(Date.now()) }],
      })
      await until(() => failed, '模拟买单成交写入失败')
      t.okx.push('trades', INST, {
        data: [{ instId: INST, tradeId: '2', px: '50501', sz: '3', side: 'sell', ts: String(Date.now()) }],
      })
      await until(() => prices.includes(50501), '停机后交易所仍然收到下一笔行情')
      expect(prices).toEqual([50500, 50501])
      await until(
        () => t.state()?.venues.some((v) => v.source === 'paper' && v.state === 'stopped') === true,
        '推送模拟盘停机',
      )
      const stopped = {
        ok: false,
        code: 'venue',
        message: { message: '存盘失败，模拟撮合已停；重启本机服务后从上次存好的状态继续' },
      }
      expect(await t.place({ account: paper.id, price: '51000' })).toMatchObject(stopped)
      expect(await t.send('order.cancel', { order: resting.id })).toMatchObject(stopped)
      expect(await t.send('order.cancel', { order: first.id })).toMatchObject({ ok: true })
      await until(() => stateOf(t, first.id!) === 'canceled', 'OKX 第一张单撤掉')
      const next = await t.place({ price: '49000' })
      expect(next.ok).toBe(true)
      await until(() => !!t.records.orders.get(next.id!)?.exchangeOrderId, 'OKX 第二张挂单已确认')
      const ordId = t.records.orders.get(next.id!)!.exchangeOrderId

      const result = await estop(t)
      expect(withdrawn(result)).toMatchObject([{ account: t.accountId, id: next.id }])
      expect(result.failed).toMatchObject([{ account: paper.id, id: resting.id }])
      expect(JSON.stringify(result.failed[0])).toContain('存盘失败，模拟撮合已停；重启本机服务后从上次存好的状态继续')
      await until(() => stateOf(t, next.id!) === 'canceled', '急停撤掉 OKX 第二张单')
      expect(t.okx.account.writes()).toMatchObject([
        { path: '/api/v5/trade/order', body: { clOrdId: clientOrderIdOf(first.id!), px: '50000' } },
        { path: '/api/v5/trade/cancel-order', body: { clOrdId: clientOrderIdOf(first.id!) } },
        { path: '/api/v5/trade/order', body: { clOrdId: clientOrderIdOf(next.id!), px: '49000' } },
        { path: '/api/v5/trade/cancel-order', body: { ordId } },
      ])
      expect(t.records.orders.get(resting.id!)).toEqual(before)
      expect(t.trades()).toEqual([])
    } finally {
      stopFeed()
      write.mockRestore()
    }
  })

  it('账户推送断着、REST 还通时急停：算法父单也直接在 OKX 撤掉，不列进撤单失败', async () => {
    const t = await start()
    const slice = { kind: 'pullback', offsetMode: 'price', offset: '10' }
    // 跟价要有买一：第一张单触发订 tickers，推一笔再下
    let placed = await t.placeReady({ price: '50000', slice })
    await until(() => t.okx.subscriptions.some((item) => item.channel === 'tickers'), '订了 tickers')
    t.okx.push('tickers', INST, { data: [{ instId: INST, last: '50010', bidPx: '50000', askPx: '50020' }] })
    for (let i = 0; i < 100 && !placed.ok; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      placed = await t.placeReady({ price: '50000', slice })
    }
    expect(placed.ok, JSON.stringify(placed)).toBe(true)
    await until(() => !!t.records.orders.get(placed.id!)?.exchangeOrderId, '回撤单已挂上')
    t.okx.refuseConnections(1000)
    t.okx.dropSockets()
    await until(() => t.manager.tradeSession() === null, '推送断开，网关撤不了')
    const result = await estop(t)
    expect(result.failed).toEqual([])
    expect(result.canceled.map((row) => row.id)).toContain(placed.id)
    const exchangeId = t.records.orders.get(placed.id!)!.exchangeOrderId!
    const sent = t.okx.account.writes().filter((item) => item.path.includes('cancel'))
    expect(JSON.stringify(sent)).toContain(exchangeId)
  })

  it('市价买入 0.02 带止盈 65000、止损 58000，成交后急停：两张是交易所的同一项，都留着，不发撤算法单', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', takeProfit: '65000', stopLoss: '58000' })
    const [, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '开仓成交')
    // 旁边再挂一张普通限价单：它要真的撤掉，证明急停走完了
    const resting = await t.placeReady({ price: '50000' })
    // 本地先记 working，交易所确认后急停才能从挂单快照里读到它。
    await until(
      () => stateOf(t, resting.id!) === 'working' && !!t.records.orders.get(resting.id!)?.exchangeOrderId,
      '限价单已在交易所挂上',
    )
    const result = await estop(t)
    expect(result.kept.map((order) => order.id).sort()).toEqual([tp, sl].sort())
    await until(() => stateOf(t, resting.id!) === 'canceled', '限价单撤掉')
    expect([stateOf(t, tp), stateOf(t, sl)]).toEqual(['working', 'working'])
    expect(posts(t.okx, '/api/v5/trade/cancel-algos')).toHaveLength(0)
  })

  it('锁着时单独撤那张止盈、撤全部挂单，也不能把止损带走；解锁后照旧能撤', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', takeProfit: '65000', stopLoss: '58000' })
    const [, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '开仓成交')
    await t.send('lock.set', { locked: true })
    expect(await t.send('order.cancel', { order: tp })).toMatchObject({ ok: false, code: 'locked' })
    await t.send('order.cancelAll', { account: t.accountId })
    expect([stateOf(t, tp), stateOf(t, sl)]).toEqual(['working', 'working'])
    await t.send('lock.set', { locked: false })
    expect(await t.send('order.cancel', { order: tp })).toMatchObject({ ok: true })
    await until(() => stateOf(t, sl) === 'canceled', '成对撤掉')
  })

  it('仓位上另外手动下的止损单（没有出场标记）也留着', async () => {
    const t = await start()
    await t.placeReady({ type: 'market', qty: '0.02' })
    await until(() => t.trades().length === 1, '开仓成交')
    const stop = await t.placeReady({ side: 'sell', type: 'stop', stopPrice: '58000', qty: '0.02' })
    expect(stop).toMatchObject({ ok: true })
    await received(t.okx, '/api/v5/trade/order-algo')
    const result = await estop(t)
    expect(result.kept.map((order) => order.id)).toEqual([stop.id])
    expect(posts(t.okx, '/api/v5/trade/cancel-algos')).toHaveLength(0)
  })

  type Env = Awaited<ReturnType<typeof start>>
  const long = async (t: Env, qty = '0.02') => {
    await t.placeReady({ type: 'market', qty })
    await until(() => t.trades().length === 1, '开仓成交')
  }
  const sellStop = async (t: Env, stopPrice: string, qty: string, extra = {}) => {
    const before = posts(t.okx, '/api/v5/trade/order-algo').length
    const placed = await t.placeReady({ side: 'sell', type: 'stop', stopPrice, qty, ...extra })
    expect(placed).toMatchObject({ ok: true })
    await received(t.okx, '/api/v5/trade/order-algo', before + 1)
    return placed.id!
  }
  /** 挂一张限价单，等 OKX 认领，返回台账号和交易所号。 */
  const resting = async (t: Env, request: Record<string, unknown>) => {
    const placed = await t.placeReady(request)
    const exchangeId = () => t.orders().find((item) => item.id === placed.id)?.exchangeOrderId
    await until(() => exchangeId()?.startsWith('FO') === true, '限价单认领')
    return { id: placed.id!, exchangeId: exchangeId()! }
  }
  /** 交易所已经成交，回报还没推到我们这边。 */
  const fillSilently = (t: Env, ordId: string, px: string, pos: string, sz: string) => {
    t.okx.account.fill(ordId, { tradeId: `S-${ordId}`, px, sz }, { push: false })
    t.okx.account.setPosition({ posId: `P-${INST}-net`, instId: INST, pos, avgPx: '60000' }, { push: false })
  }
  const trigger = (t: Env, id: string) => t.okx.account.triggerAlgo(clientOrderIdOf(id))
  const untouched = (t: Env) =>
    expect([...posts(t.okx, '/api/v5/trade/cancel-algos'), ...posts(t.okx, '/api/v5/trade/amend-algos')]).toEqual([])

  it('平仓向的手动止损下单时就带只减仓；急停后原样留着，触发后仓位归零，不反向', async () => {
    const t = await start()
    await long(t)
    const stop = await sellStop(t, '58000', '0.02')
    expect(posts(t.okx, '/api/v5/trade/order-algo')[0].body).toMatchObject({ reduceOnly: true, sz: '2' })
    const result = await estop(t)
    expect(result.kept).toMatchObject([{ id: stop, qty: '0.02', reduceOnly: true }])
    expect(result.kept[0]).not.toHaveProperty('reverse')
    untouched(t)
    trigger(t, stop)
    expect(t.okx.account.positionSize(INST)).toBe('0')
  })

  it('多仓 0.02、止损 0.05（比仓位大，不是只减仓）：不撤不改，清单点名最多反向 0.03；触发后就是反向 0.03', async () => {
    const t = await start()
    await long(t)
    const stop = await sellStop(t, '58000', '0.05')
    expect(posts(t.okx, '/api/v5/trade/order-algo')[0].body).not.toHaveProperty('reduceOnly')
    const result = await estop(t)
    expect(result.kept).toMatchObject([
      { id: stop, side: 'sell', qty: '0.05', price: '58000', reduceOnly: false, reverse: '0.03' },
    ])
    untouched(t)
    trigger(t, stop)
    expect(t.okx.account.positionSize(INST)).toBe('-3')
  })

  it('急停途中平仓单在交易所成交了 0.01、回报没到：止损留着，触发后仓位归零', async () => {
    const t = await start()
    await long(t)
    const close = await resting(t, { side: 'sell', price: '61000', qty: '0.01', reduceOnly: true })
    const stop = await sellStop(t, '58000', '0.02')
    fillSilently(t, close.exchangeId, '61000', '1', '1')
    const result = await estop(t)
    // 清单照交易所当场报的：平仓单已经成交，仓位剩 0.01
    expect(result.kept.map((order) => order.id)).toEqual([stop])
    expect(result.positions).toMatchObject([{ qty: '0.01' }])
    untouched(t)
    trigger(t, stop)
    expect(t.okx.account.positionSize(INST)).toBe('0')
  })

  it('两张 0.01 的止损、途中平掉 0.01、撤算法单会失败：两张都留着，全部触发后仓位归零', async () => {
    const t = await start()
    await long(t)
    const close = await resting(t, { side: 'sell', price: '61000', qty: '0.01', reduceOnly: true })
    const [near, far] = [await sellStop(t, '58000', '0.01'), await sellStop(t, '57000', '0.01')]
    t.okx.account.refuse('/api/v5/trade/cancel-algos', true)
    fillSilently(t, close.exchangeId, '61000', '1', '1')
    const result = await estop(t)
    expect(result.kept.map((order) => order.id).sort()).toEqual([near, far].sort())
    untouched(t)
    for (const id of [near, far]) trigger(t, id)
    expect(t.okx.account.positionSize(INST)).toBe('0')
  })

  it.each([
    ['还没撤掉', true, '0.02'],
    ['已经撤掉', false, '0.01'],
  ])('不是只减仓的止损碰上平仓单%s：按那一刻最坏的算反向多少', async (_, refused, reverse) => {
    const t = await start()
    await long(t, '0.03')
    const stop = await sellStop(t, '58000', '0.04')
    await resting(t, { side: 'sell', price: '61000', qty: '0.01' })
    t.okx.account.refuse('/api/v5/trade/cancel-order', refused)
    expect((await estop(t)).kept).toMatchObject([{ id: stop, reverse }])
  })

  it('在 OKX 那边挂的只减仓卖单 RO1（62000，2 张）：台账认得出只减仓，急停不撤', async () => {
    const t = await start()
    await long(t)
    t.okx.account.placeOrder(
      { ordId: 'RO1', instId: INST, side: 'sell', px: '62000', sz: '2', reduceOnly: 'true' },
      { push: true },
    )
    await until(() => t.orders().some((order) => order.exchangeOrderId === 'RO1'), '外部单进台账')
    expect(t.orders().find((order) => order.exchangeOrderId === 'RO1')).toMatchObject({ reduceOnly: true })
    const result = await estop(t)
    expect(result.kept).toMatchObject([{ qty: '0.02', reduceOnly: true }])
    expect(posts(t.okx, '/api/v5/trade/cancel-order')).toEqual([])
  })

  it('止损限价单成交了一部分：剩下的不撤不改，清单写它只减仓', async () => {
    const t = await start()
    await long(t, '0.03')
    const stop = await sellStop(t, '58000', '0.03', { type: 'stop_limit', price: '59000' })
    t.okx.account.lastPrice = '58000'
    const triggered = trigger(t, stop)
    t.okx.account.fill(triggered, { tradeId: 'SL-PART', px: '59000', sz: '1' })
    t.okx.account.setPosition({ posId: `P-${INST}-net`, instId: INST, pos: '2', avgPx: '60000' })
    await until(() => t.orders().find((item) => item.id === stop)?.filledQty === '0.01', '成交 0.01')
    const result = await estop(t)
    expect(result.kept).toMatchObject([
      { id: stop, state: 'partial', qty: '0.03', filledQty: '0.01', reduceOnly: true },
    ])
    untouched(t)
    expect(posts(t.okx, '/api/v5/trade/cancel-order')).toEqual([])
  })

  it('入场单已在交易所成交、回报没到，台账里看着没仓位：止损留着，触发后仓位归零', async () => {
    const t = await start()
    const entry = await resting(t, { price: '59000', qty: '0.02' })
    const stop = await sellStop(t, '58000', '0.02')
    fillSilently(t, entry.exchangeId, '59000', '2', '2')
    const result = await estop(t)
    // 清单照交易所当场报的：已经是多仓 0.02，止损正好护着它
    expect(result.positions).toMatchObject([{ qty: '0.02' }])
    expect(result.kept).toMatchObject([{ id: stop, reduceOnly: false }])
    expect(result.kept[0]).not.toHaveProperty('reverse')
    untouched(t)
    trigger(t, stop)
    expect(t.okx.account.positionSize(INST)).toBe('0')
  })

  it('只会加仓的条件单照样撤；反方向有挂单可能已经把仓位翻过来的，判断不清，留着', async () => {
    const t = await start()
    await long(t)
    const add = await sellStop(t, '70000', '0.01', { side: 'buy' })
    const result = await estop(t)
    expect(result.kept).toEqual([])
    expect(withdrawn(result).map((order) => order.id)).toEqual([add])
    await until(() => stateOf(t, add) === 'canceled', '加仓的条件单撤掉')
    await t.send('lock.set', { locked: false })
    const cover = await sellStop(t, '70000', '0.01', { side: 'buy' })
    await resting(t, { side: 'sell', price: '61000', qty: '0.05' })
    t.okx.account.refuse('/api/v5/trade/cancel-order', true)
    expect((await estop(t)).kept).toMatchObject([{ id: cover, reverse: '0.01' }])
    // 反方向那张确认撤掉了：仓位翻不过来，它只会加仓
    t.okx.account.refuse('/api/v5/trade/cancel-order', false)
    expect((await estop(t)).kept).toEqual([])
    await until(() => stateOf(t, cover) === 'canceled', '只会加仓的撤掉')
  })

  it('现货没有空仓可护：挂着的条件买单一律撤，跟账户里有没有币无关', async () => {
    const t = await start()
    const spot = { instrument: 'BTCUSDT.OKX', side: 'buy', stopPrice: '62000', qty: '0.01' }
    const buys = [
      await sellStop(t, '62000', '0.01', spot),
      await sellStop(t, '62000', '0.01', { ...spot, type: 'stop_limit', price: '62100' }),
    ]
    const result = await estop(t)
    expect(result.kept).toEqual([])
    expect(
      withdrawn(result)
        .map((order) => order.id)
        .sort(),
    ).toEqual(buys.sort())
    for (const id of buys) await until(() => stateOf(t, id) === 'canceled', '条件买单撤掉')
  })

  it.each(['', '0.001'])(
    '现货卖单成交 %s 后急停：卖单只减仓，留着；随单的买入止损撤掉，不会再买回来',
    async (filled) => {
      const t = await start()
      t.okx.account.setBalance('BTC', '1')
      const hasBtc = (item: Account) => item.venue?.balances?.items.some((balance) => balance.ccy === 'BTC')
      await until(() => [...t.records.accounts.values()].some(hasBtc), '台账里有 BTC 余额')
      const placed = await t.placeReady({
        instrument: 'BTCUSDT.OKX',
        side: 'sell',
        price: '80000',
        qty: '0.002',
        stopLoss: '90000',
      })
      const [entry, stop] = (placed as { ids?: string[] }).ids!
      const row = () => t.orders().find((item) => item.id === entry)
      await until(() => row()?.exchangeOrderId?.startsWith('FO') === true, '卖单认领')
      if (filled) {
        t.okx.account.fill(row()!.exchangeOrderId!, { tradeId: 'SPOT-PART', px: '80000', sz: filled })
        await until(() => row()?.filledQty === filled, '卖单成交一部分')
      }
      const result = await estop(t)
      expect(result.failed).toEqual([])
      expect(result.kept.map((order) => order.id)).toEqual([entry])
      await until(() => stateOf(t, stop) === 'canceled', '买入止损撤掉')
      expect(row()?.state).toBe(filled ? 'partial' : 'working')
      t.okx.account.fill(row()!.exchangeOrderId!, { tradeId: 'SPOT-REST', px: '80000', sz: '0.001' })
      await until(() => row()?.filledQty === (filled ? '0.002' : '0.001'), '卖单继续成交')
      // 卖单还挂着，买入止损是它随单的一边：改单把触发价清成 0
      expect(posts(t.okx, '/api/v5/trade/amend-order').map((item) => item.body)).toEqual([
        expect.objectContaining({ attachAlgoOrds: [expect.objectContaining({ newSlTriggerPx: '0' })] }),
      ])
      expect(stateOf(t, stop)).toBe('canceled')
    },
  )

  it('锁着时全撤：手动另下的止损跟急停一样留着，撤不成的不算已撤', async () => {
    const t = await start()
    await long(t)
    const stop = await sellStop(t, '58000', '0.02')
    const entry = await resting(t, { price: '50000', qty: '0.01' })
    t.okx.account.refuse('/api/v5/trade/cancel-order', true)
    const result = await estop(t)
    expect(result.canceled).toEqual([])
    expect(result.failed.map((order) => order.id)).toEqual([entry.id])
    const asked = posts(t.okx, '/api/v5/trade/cancel-order').length
    expect(await t.send('order.cancelAll', { account: t.accountId })).toMatchObject({
      ok: true,
      counts: { canceled: 0, requested: 1, failed: 0, kept: 1 },
    })
    await received(t.okx, '/api/v5/trade/cancel-order', asked + 1)
    expect([stateOf(t, stop), stateOf(t, entry.id)]).toEqual(['working', 'working'])
    untouched(t)
  })

  it('限价 0.1 成交 0.04 后急停：剩下的撤掉，护着 0.04 的止损留着；清单带着成交了多少', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000', qty: '0.1', takeProfit: '65000', stopLoss: '48000' })
    const [entry, tp, sl] = (placed as { ids?: string[] }).ids!
    const exchangeId = () => t.orders().find((item) => item.id === entry)?.exchangeOrderId
    await until(() => exchangeId()?.startsWith('FO') === true, '入场单认领')
    t.okx.account.fill(exchangeId()!, { tradeId: 'PART-1', px: '50000', sz: '4' })
    t.okx.account.setPosition({ posId: 'P-BTC-USDT-SWAP-net', instId: INST, pos: '4', avgPx: '50000' })
    await until(() => t.orders().find((item) => item.id === sl)?.qty === '0.04', '保护量跟到 0.04')
    const result = await estop(t)
    expect(withdrawn(result)).toMatchObject([{ id: entry, qty: '0.1', filledQty: '0.04' }])
    expect(result.kept.map((order) => order.id).sort()).toEqual([tp, sl].sort())
    await until(() => stateOf(t, entry) === 'canceled', '剩余撤掉')
    expect([stateOf(t, tp), stateOf(t, sl)]).toEqual(['working', 'working'])
    expect(t.okx.account.algoSize(clientOrderIdOf(tp))).toBe('4')
  })
})

describe('D：随单挂止盈止损（attachAlgoOrds）进台账', () => {
  it('限价入场还挂着：撤止损只改单，保留原入场单', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000', qty: '0.02', stopLoss: '48000' })
    const [entry, stop] = (placed as { ids?: string[] }).ids!
    await until(() => !!t.records.orders.get(entry)?.exchangeOrderId, '交易所确认入场单')
    expect((await t.send('order.cancel', { order: stop })).ok).toBe(true)
    await until(() => t.records.orders.get(stop)?.state === 'canceled', '撤掉随单止损')
    expect(t.records.orders.get(entry)).toMatchObject({ state: 'working', filledQty: '0' })
    expect(posts(t.okx, '/api/v5/trade/amend-order').map((item) => item.body)).toEqual([
      expect.objectContaining({
        clOrdId: clientOrderIdOf(entry),
        attachAlgoOrds: [{ attachAlgoClOrdId: clientOrderIdOf(stop), newSlTriggerPx: '0' }],
      }),
    ])
    expect(posts(t.okx, '/api/v5/trade/cancel-algos')).toHaveLength(0)
  })

  it('市价入场在场所已成交但回报还在路上：明确拒绝改保护，不代人补撤', async () => {
    const t = await start()
    const release = t.okx.holdOrders()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', stopLoss: '58000' })
    const [entry, stop] = (placed as { ids?: string[] }).ids!
    await until(() => t.okx.account.positionSize(INST) === '2', '假交易所已成交两张')
    expect(t.records.orders.get(entry)?.state).toBe('working')
    const result = await t.send('order.cancel', { order: stop })
    release()
    await until(() => t.records.orders.get(entry)?.state === 'filled', '同一入场单收到成交回报')
    expect(result).toMatchObject({ ok: false, code: 'venue', message: { id: 'service.okx.trade.waitMarketFill' } })
    expect(t.records.orders.get(stop)).toMatchObject({ parentId: entry, state: 'working' })
    expect(posts(t.okx, '/api/v5/trade/amend-order')).toHaveLength(0)
    expect(posts(t.okx, '/api/v5/trade/cancel-algos')).toHaveLength(0)
    expect((await t.send('order.cancel', { order: stop })).ok).toBe(true)
    await until(() => t.records.orders.get(stop)?.state === 'canceled', '明确再撤，撤到同一张止损')
    expect(posts(t.okx, '/api/v5/trade/cancel-algos').map((item) => item.body)).toEqual([
      [{ instId: INST, algoClOrdId: clientOrderIdOf(stop) }],
    ])
  })

  it('带止损的市价开多：请求里是 attachAlgoOrds（触发后市价），台账里有止损子单；撤销子单走 cancel-algos', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', stopLoss: '58000' })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order')
    const body = posts(t.okx, '/api/v5/trade/order')[0].body as { attachAlgoOrds: Record<string, string>[] }
    const stopId = (placed as { ids?: string[] }).ids?.[1]
    expect(body.attachAlgoOrds).toEqual([
      { attachAlgoClOrdId: clientOrderIdOf(stopId!), slTriggerPx: '58000', slOrdPx: '-1' },
    ])
    // 台账里：入场单 + 一张止损子单（只发了一个下单请求，止损没有单独 submit）
    expect(posts(t.okx, '/api/v5/trade/order')).toHaveLength(1)
    const child = t.orders().find((item) => item.id === stopId)!
    expect(child).toMatchObject({
      type: 'stop',
      stopPrice: '58000',
      state: 'working',
      exchangeOrderId: `bracket:${placed.id}`,
    })
    expect(t.orders()).toHaveLength(2)

    await until(() => t.records.orders.get(placed.id!)?.state === 'filled', '入场成交已进台账，保护已独立')
    const canceled = await t.send('order.cancel', { order: stopId })
    expect(canceled.ok).toBe(true)
    await until(() => t.orders().find((item) => item.id === stopId)!.state === 'canceled', '止损子单撤销写进台账')
    expect(posts(t.okx, '/api/v5/trade/amend-order')).toHaveLength(0)
    expect(posts(t.okx, '/api/v5/trade/cancel-algos')[0].body).toEqual([
      { instId: INST, algoClOrdId: clientOrderIdOf(stopId!) },
    ])
  })

  it('止损触发：交易所的触发单成交，认领到止损子单上（成交、状态都在子单名下），持仓清零，委托表里没有多出一张', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'market', qty: '0.02', stopLoss: '58000' })
    const stopId = (placed as { ids?: string[] }).ids![1]
    await until(() => t.trades().length === 1, '开仓成交')
    t.okx.account.triggerAlgo(clientOrderIdOf(stopId))
    await until(() => t.orders().find((item) => item.id === stopId)?.state === 'filled', '止损子单成交')
    await until(() => t.trades().length === 2, '止损成交写进台账')
    // 只有止损的括号单：入场单 + 一张止损子单，触发后还是这两张，没有多出第三张
    expect(t.orders()).toHaveLength(2)
    expect(t.trades()[1]).toMatchObject({ side: 'sell', qty: '0.02', orderId: stopId })
  })
})

describe('保护单的结束与认腿（#2332 复审）', () => {
  type Rig = Awaited<ReturnType<typeof start>>
  /** 市价开多 0.02（2 张），带止盈 65000 与止损 58000；成交后返回两张子单与它们共用的算法单号（止盈那张的客户端号）。 */
  async function placeProtected(t: Rig) {
    const placed = await t.placeReady({ type: 'market', qty: '0.02', takeProfit: '65000', stopLoss: '58000' })
    expect(placed).toMatchObject({ ok: true })
    const [, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(() => t.trades().length === 1, '开仓成交')
    return { tp, sl, algo: clientOrderIdOf(tp) }
  }
  const stateOf = (t: Rig, id: string) => t.orders().find((item) => item.id === id)?.state

  it('交易所侧撤掉了这一项（orders-algo 频道推 canceled）：两张子单都变已撤，不再发撤算法单的请求', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    t.okx.account.cancelAlgo(algo)
    await until(() => stateOf(t, tp) === 'canceled' && stateOf(t, sl) === 'canceled', '止盈止损两张都变已撤')
    expect(posts(t.okx, '/api/v5/trade/cancel-algos')).toHaveLength(0)
  })

  it('交易所侧这一项没下成（order_failed）：两张子单都变被拒', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    t.okx.account.failAlgo(algo)
    await until(() => stateOf(t, tp) === 'rejected' && stateOf(t, sl) === 'rejected', '止盈止损两张都变被拒')
  })

  it('认触发的是哪一边先看 actualSide，不看成交价：止盈触发、成交价离止损的触发价更近，仍认到止盈', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    t.okx.account.triggerAlgo(algo, 'tp', { fillPx: '58100' })
    await until(() => stateOf(t, tp) === 'filled', '止盈成交')
    await until(() => stateOf(t, sl) === 'canceled', '对侧止损作废')
    expect(t.trades()[1]).toMatchObject({ side: 'sell', qty: '0.02', price: '58100', orderId: tp })
  })

  it('推送里的 actualSide 先到：直接用，不发 order-algo 查询（#2341）', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    const marker = (await t.placeReady({ side: 'buy', type: 'stop', stopPrice: '70000', qty: '0.02' })).id!
    await received(t.okx, '/api/v5/trade/order-algo')
    // 只扣 orders 仍会让 REST 对账先读到子单。先推触发通知，等同一连接上后发的撤单入账再生成子单。
    t.okx.account.pushAlgo(algo, { state: 'effective', actualSide: 'tp' })
    t.okx.account.cancelAlgo(clientOrderIdOf(marker))
    await until(() => stateOf(t, marker) === 'canceled', 'orders-algo 已收到')
    t.okx.account.triggerAlgo(algo, 'tp', { fillPx: '58100', algoPush: false })
    await until(() => stateOf(t, tp) === 'filled', '止盈成交')
    await until(() => stateOf(t, sl) === 'canceled', '对侧止损作废')
    expect(t.okx.account.algoQueries()).toEqual([])
  })

  it('orders 先到、orders-algo 后到：先查 order-algo 拿 actualSide，认到真正触发的那一边，不按价格抢着认（#2341）', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    // 触发的是止盈，成交价 58100 离止损的触发价 58000 更近：按价格认会认到止损，而台账不许事后改已结束的委托
    t.okx.account.triggerAlgo(algo, 'tp', { ordersFirst: true, fillPx: '58100' })
    await until(() => stateOf(t, tp) === 'filled', '止盈成交（查到 actualSide 是 tp）')
    await until(() => stateOf(t, sl) === 'canceled', '对侧止损作废')
    expect(t.trades()[1]).toMatchObject({ side: 'sell', qty: '0.02', price: '58100', orderId: tp })
    expect(t.okx.account.algoQueries()).toEqual([{ algoClOrdId: algo }])
  })

  it('orders 先到、查 order-algo 失败：退回按成交价认，并留一条日志写明原因（#2341）', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const t = await start()
      const { tp, sl, algo } = await placeProtected(t)
      t.okx.account.failAlgoQueries(true)
      // 分步推送：先只推挂出来的委托（没有价格，认不了腿），查询失败；再推成交（带价格），再查一次仍失败，才按价格认
      const exchangeId = t.okx.account.triggerAlgo(algo, 'sl', { ordersFirst: true, algoPush: false, fill: false })
      await until(() => t.okx.account.algoQueries().length === 1, '第一条回报：查询发出去（失败）')
      t.okx.account.fill(exchangeId, { tradeId: 'TRIG-1', px: '58000', sz: '2' })
      await until(() => stateOf(t, sl) === 'filled', '止损成交（按价认到止损）')
      await until(() => stateOf(t, tp) === 'canceled', '对侧止盈作废')
      expect(t.trades()[1]).toMatchObject({ price: '58000', orderId: sl })
      // 失败不缓存：第二条要认腿的回报（带价格）再查一次，仍失败才按价格认；认到以后不再查
      expect(t.okx.account.algoQueries()).toHaveLength(2)
      const lines = logged.mock.calls.map((call) => call.map(String).join(' '))
      expect(lines.some((line) => line.includes('查 order-algo') && line.includes('失败'))).toBe(true)
      expect(lines.some((line) => line.includes('带着成交价') && line.includes('按成交价认'))).toBe(true)
    } finally {
      logged.mockRestore()
    }
  })

  it('orders 先到、同一张触发单分几笔成交：order-algo 只查一次，几笔成交都跟这个结论走（#2341）', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    const exchangeId = t.okx.account.triggerAlgo(algo, 'sl', { ordersFirst: true, fill: false })
    // 两笔成交几乎同时到，第二笔的价格离止盈更近：不能因此改认
    t.okx.account.fill(exchangeId, { tradeId: 'TRIG-1', px: '58500', sz: '1' })
    t.okx.account.fill(exchangeId, { tradeId: 'TRIG-2', px: '64000', sz: '1' })
    await until(() => t.trades().length === 3, '两笔触发成交写进台账')
    expect(
      t
        .trades()
        .slice(1)
        .map((trade) => trade.orderId),
    ).toEqual([sl, sl])
    await until(() => stateOf(t, sl) === 'filled', '止损成交满')
    await until(() => stateOf(t, tp) === 'canceled', '对侧止盈作废')
    expect(t.okx.account.algoQueries()).toHaveLength(1)
  })

  it('查 order-algo 挂住：只扣住这一个号的触发单回报，别的委托的成交照常写进台账；查询回来后再补上（#2341）', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    const release = t.okx.account.holdAlgoQueries()
    t.okx.account.triggerAlgo(algo, 'tp', { ordersFirst: true, algoPush: false, fillPx: '58100' })
    await until(() => t.okx.account.algoQueries().length === 1, '查询发出去了，挂着没回话')
    // 别的委托（交易所 App 下的单）的成交：不在被扣的那个号里，不许等这次查询
    t.okx.account.placeOrder({ ordId: 'EXT-1', instId: INST, side: 'buy', ordType: 'market', sz: '1' })
    t.okx.account.fill('EXT-1', { tradeId: 'EXT-T1', px: '60500', sz: '1' })
    await until(() => t.trades().some((trade) => trade.price === '60500'), '别的委托的成交先写进台账（查询还挂着）')
    // 触发单的回报还扣着：止盈止损都没动
    expect(stateOf(t, tp)).toBe('working')
    expect(stateOf(t, sl)).toBe('working')
    release()
    await until(() => stateOf(t, tp) === 'filled', '查询回来：止盈成交')
    await until(() => stateOf(t, sl) === 'canceled', '对侧止损作废')
    expect(t.trades().find((trade) => trade.price === '58100')).toMatchObject({ orderId: tp })
  })

  it('查 order-algo 超时：这个号退回按成交价认，日志里写明是超时（ECONNABORTED），不一直挂着（#2344）', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    let release = () => {}
    try {
      // 只缩这一次查询的超时（别的 REST 仍是通用的 15 秒）：查询被假 OKX 挂住、不回话，超时一到就按失败处理。
      // 结果不取决于机器快慢：超时多久到都是同一个结论，所以不会因为 CI 慢而偶发
      const t = await start({ sideLookupTimeoutMs: 100 })
      const { tp, sl, algo } = await placeProtected(t)
      release = t.okx.account.holdAlgoQueries()
      t.okx.account.triggerAlgo(algo, 'sl', { ordersFirst: true, algoPush: false })
      // 上限写死 3 秒：sideLookupTimeoutMs 要是没传下去，每次查询会等 5 秒，这里就得红
      await until(() => stateOf(t, sl) === 'filled', '超时以后按成交价认到止损', 3000)
      await until(() => stateOf(t, tp) === 'canceled', '对侧止盈作废')
      // 超时的查询不缓存：每条要认腿的回报再查一次，所以不止一次，但查的都是这个号
      const queries = t.okx.account.algoQueries()
      expect(queries.length).toBeGreaterThanOrEqual(1)
      expect(queries.every((query) => query.algoClOrdId === algo)).toBe(true)
      const lines = logged.mock.calls.map((call) => call.map(String).join(' '))
      // 超时的原文：区别于交易所回错误码的失败（那种没有 ECONNABORTED）
      expect(
        lines.some((line) => line.includes('查 order-algo') && line.includes('失败') && line.includes('ECONNABORTED')),
      ).toBe(true)
      expect(lines.some((line) => line.includes('按成交价认'))).toBe(true)
    } finally {
      release()
      logged.mockRestore()
    }
  })

  it('第一次查失败、触发单的第一条回报又没有价格：不缓存失败，下一条回报再查，认到真正触发的那一边（#2341）', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    t.okx.account.failAlgoQueries(true)
    // 触发出来的是市价单：第一条回报（挂出，没成交）没有价格可认，查询又失败，先不写
    const exchangeId = t.okx.account.triggerAlgo(algo, 'tp', { ordersFirst: true, algoPush: false, fill: false })
    await until(() => t.okx.account.algoQueries().length === 1, '第一次查询（失败）')
    expect(stateOf(t, tp)).toBe('working')
    t.okx.account.failAlgoQueries(false)
    // 成交价 58100 离止损的触发价更近：只按价格认会认到止损，台账又不许事后改
    t.okx.account.fill(exchangeId, { tradeId: 'TRIG-1', px: '58100', sz: '2' })
    await until(() => stateOf(t, tp) === 'filled', '第二条回报再查，认到止盈')
    await until(() => stateOf(t, sl) === 'canceled', '对侧止损作废')
    expect(t.trades()[1]).toMatchObject({ price: '58100', orderId: tp })
    expect(t.okx.account.algoQueries()).toHaveLength(2)
  })

  it('断线期间触发、orders-algo 的推送也丢了：重连后的快照写进台账前也查 order-algo，认到真正触发的那一边（#2341）', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    t.okx.dropSockets()
    // 连接断着的时候止盈触发了（成交价离止损更近），什么推送都没收到
    t.okx.account.triggerAlgo(algo, 'tp', { push: false, fillPx: '58100' })
    await until(() => stateOf(t, tp) === 'filled', '重连后的快照里认到止盈')
    await until(() => stateOf(t, sl) === 'canceled', '对侧止损作废')
    // 成交在挂单快照后面接着读
    await until(() => t.trades().length === 2, '成交补上')
    // 快照里触发单的成交客户端号是空的（REST 成交没有 algoClOrdId），靠委托回填才挂得上止盈那张子单
    expect(t.trades()[1]).toMatchObject({ price: '58100', orderId: tp })
    expect(t.okx.account.algoQueries()).toHaveLength(1)
  })

  it('推送里没有 actualSide：退回按成交价就近认', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    t.okx.account.triggerAlgo(algo, 'sl', { actualSide: false })
    await until(() => stateOf(t, sl) === 'filled', '止损成交（按价认到止损）')
    await until(() => stateOf(t, tp) === 'canceled', '对侧止盈作废')
    expect(t.trades()[1]).toMatchObject({ side: 'sell', qty: '0.02', price: '58000', orderId: sl })
  })

  it('同一张触发单分几笔成交：每个交易所委托号只认一次腿，后面的成交不因价格跑到对面而改认', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    // 没有 actualSide：第一笔按价认到止损（58500 离 58000 近），第二笔 64000 离止盈近，但仍跟第一笔的结论
    const exchangeId = t.okx.account.triggerAlgo(algo, 'sl', { actualSide: false, fill: false })
    t.okx.account.fill(exchangeId, { tradeId: 'TRIG-1', px: '58500', sz: '1' })
    await until(() => t.trades().length === 2, '第一笔触发成交写进台账')
    t.okx.account.fill(exchangeId, { tradeId: 'TRIG-2', px: '64000', sz: '1' })
    await until(() => t.trades().length === 3, '第二笔触发成交写进台账')
    expect(
      t
        .trades()
        .slice(1)
        .map((trade) => trade.orderId),
    ).toEqual([sl, sl])
    await until(() => stateOf(t, sl) === 'filled', '止损成交满')
    await until(() => stateOf(t, tp) === 'canceled', '对侧止盈作废')
  })

  it('触发出来的单零成交就结束、推送也没有 actualSide（认不出是哪一边）：整组子单一起收掉', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    const exchangeId = t.okx.account.triggerAlgo(algo, 'tp', { actualSide: false, fill: false })
    t.okx.account.cancel(exchangeId)
    await until(() => stateOf(t, tp) === 'canceled' && stateOf(t, sl) === 'canceled', '两张子单都收掉')
  })

  it('触发出来的单零成交就结束、认得出是止盈：止盈收掉，止损也一起收掉（这一项已经用掉）', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    const exchangeId = t.okx.account.triggerAlgo(algo, 'tp', { fill: false })
    t.okx.account.cancel(exchangeId)
    await until(() => stateOf(t, tp) === 'canceled' && stateOf(t, sl) === 'canceled', '两张子单都收掉')
  })

  it('一张子单只成交了一部分（触发出来的单还在成交）：对侧收掉，成交中的这张不收；撤它发的撤算法单请求用止盈那张的号', async () => {
    const t = await start()
    const { tp, sl, algo } = await placeProtected(t)
    const exchangeId = t.okx.account.triggerAlgo(algo, 'sl', { fill: false })
    t.okx.account.fill(exchangeId, { tradeId: 'TRIG-1', px: '58000', sz: '1' })
    await until(() => stateOf(t, sl) === 'partial', '止损成交了一部分')
    await until(() => stateOf(t, tp) === 'canceled', '对侧止盈收掉')
    expect(stateOf(t, sl)).toBe('partial')
    // 止盈已经结束、只剩止损这张还没结束：撤算法单的请求还是用止盈那张的客户端号（那一项的号）
    await t.send('order.cancel', { order: sl })
    await received(t.okx, '/api/v5/trade/cancel-algos')
    expect((posts(t.okx, '/api/v5/trade/cancel-algos')[0].body as { algoClOrdId: string }[])[0].algoClOrdId).toBe(algo)
  })

  it('现货卖出入场的买方向子单：数量不被触发出来的单的 sz（可能是计价币数量）覆盖，只看成交量', async () => {
    const t = await start()
    t.okx.account.setBalance('BTC', '1')
    await until(
      () =>
        [...t.records.accounts.values()].some((item) =>
          item.venue?.balances?.items.some((balance) => balance.ccy === 'BTC' && balance.available === '1'),
        ),
      '台账里有 BTC 余额',
    )
    const placed = await t.placeReady({
      instrument: 'BTCUSDT.OKX',
      side: 'sell',
      price: '80000',
      qty: '0.002',
      takeProfit: '50000',
      stopLoss: '90000',
    })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order')
    const [entry, tp, sl] = (placed as { ids?: string[] }).ids!
    await until(
      () =>
        t
          .orders()
          .find((item) => item.id === entry)
          ?.exchangeOrderId?.startsWith('FO') === true,
      '入场单认领',
    )
    const entryId = t.orders().find((item) => item.id === entry)!.exchangeOrderId!
    t.okx.account.fill(entryId, { tradeId: 'PART-1', px: '80000', sz: '0.001' })
    await until(() => t.orders().find((item) => item.id === tp)?.qty === '0.001', '成交 0.001：子单的数量跟到 0.001')
    // 止盈触发：买回 0.001 BTC，市价买的委托 sz 写的是计价币数量 50（USDT）
    t.okx.account.triggerAlgo(clientOrderIdOf(tp), 'tp', { orderSz: '50', fillPx: '50000' })
    await until(() => t.orders().find((item) => item.id === tp)?.filledQty === '0.001', '止盈成交 0.001')
    expect(t.orders().find((item) => item.id === tp)?.qty).toBe('0.001')
    expect(t.orders().find((item) => item.id === sl)?.state).toBe('canceled')
  })
})

describe('E：条件单（止损、止损限价，order-algo，#1702）', () => {
  it('止损：请求是 order-algo 的 trigger 单（触发后市价 orderPx -1），不走 /trade/order；台账里是挂着的止损单；撤销走 cancel-algos', async () => {
    const t = await start()
    await t.placeReady({ price: '50000' })
    await received(t.okx, '/api/v5/trade/order')
    const placed = await t.place({ type: 'stop', qty: '0.02', stopPrice: '61000' })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order-algo')
    expect(posts(t.okx, '/api/v5/trade/order')).toHaveLength(1)
    expect(posts(t.okx, '/api/v5/trade/order-algo')[0].body).toEqual({
      instId: INST,
      tdMode: 'cross',
      algoClOrdId: clientOrderIdOf(placed.id!),
      tag: expect.any(String),
      side: 'buy',
      ordType: 'trigger',
      sz: '2',
      triggerPx: '61000',
      triggerPxType: 'last',
      orderPx: '-1',
    })
    const order = t.orders().find((item) => item.id === placed.id)!
    expect(order).toMatchObject({ type: 'stop', stopPrice: '61000', state: 'working' })
    const canceled = await t.send('order.cancel', { order: placed.id })
    expect(canceled.ok).toBe(true)
    await until(() => t.orders().find((item) => item.id === placed.id)!.state === 'canceled', '止损单撤销写进台账')
    expect(posts(t.okx, '/api/v5/trade/cancel-algos')[0].body).toEqual([
      { instId: INST, algoClOrdId: clientOrderIdOf(placed.id!) },
    ])
  })

  it('止损限价：触发后按限价（orderPx 是价格）；改触发价走 amend-algos，台账里的触发价跟着变', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'stop_limit', qty: '0.02', stopPrice: '61000', price: '61100' })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order-algo')
    expect(posts(t.okx, '/api/v5/trade/order-algo')[0].body).toMatchObject({ triggerPx: '61000', orderPx: '61100' })
    const amended = await t.send('order.amend', { order: placed.id, patch: { stopPrice: '62000' } })
    expect(amended.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/amend-algos')
    expect(posts(t.okx, '/api/v5/trade/amend-algos')[0].body).toEqual({
      instId: INST,
      algoClOrdId: clientOrderIdOf(placed.id!),
      newTriggerPx: '62000',
    })
    await until(() => t.orders().find((item) => item.id === placed.id)?.stopPrice === '62000', '新触发价写进台账')
  })

  it('触发：交易所的触发单成交，认领到这张止损单上（成交、状态在它名下），委托表里没有多出一张', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'stop', qty: '0.02', stopPrice: '61000' })
    await received(t.okx, '/api/v5/trade/order-algo')
    t.okx.account.triggerAlgo(clientOrderIdOf(placed.id!))
    await until(() => t.orders().find((item) => item.id === placed.id)?.state === 'filled', '止损单成交')
    await until(() => t.trades().length === 1, '成交写进台账')
    expect(t.orders()).toHaveLength(1)
    expect(t.trades()[0]).toMatchObject({ side: 'buy', qty: '0.02', orderId: placed.id })
  })

  it('现货市价触发的买单按计价币下：sz = 数量 × 触发价、tgtCcy quote_ccy；成交按实际基础币数量记台账，台账里的数量不被改（实测，#1702）', async () => {
    const t = await start()
    const placed = await t.placeReady({ instrument: 'BTCUSDT.OKX', type: 'stop', qty: '0.001', stopPrice: '90000' })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order-algo')
    expect(posts(t.okx, '/api/v5/trade/order-algo')[0].body).toMatchObject({
      instId: 'BTC-USDT',
      tdMode: 'cash',
      side: 'buy',
      sz: '90',
      orderPx: '-1',
      tgtCcy: 'quote_ccy',
    })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(t.orders().find((item) => item.id === placed.id)?.state).toBe('working')
    t.okx.account.triggerAlgo(clientOrderIdOf(placed.id!))
    await until(() => t.orders().find((item) => item.id === placed.id)?.state === 'filled', '触发成交')
    const order = t.orders().find((item) => item.id === placed.id)!
    expect(order.qty).toBe('0.001')
    expect(order.filledQty).toBe('0.001')
  })

  it('现货市价触发的买单改数量、只改触发价：都按改后的数量 × 触发价重算金额；金额太小不发', async () => {
    const t = await start()
    const placed = await t.placeReady({ instrument: 'BTCUSDT.OKX', type: 'stop', qty: '0.001', stopPrice: '90000' })
    await received(t.okx, '/api/v5/trade/order-algo')
    await new Promise((resolve) => setTimeout(resolve, 200))
    const amends = () => posts(t.okx, '/api/v5/trade/amend-algos').map((item) => item.body)
    await t.send('order.amend', { order: placed.id, patch: { qty: '0.002' } })
    await until(() => amends().length === 1, '改数量发出')
    expect(amends()[0]).toMatchObject({ newSz: '180' })
    await until(() => t.orders().find((item) => item.id === placed.id)?.qty === '0.002', '数量改好')
    await t.send('order.amend', { order: placed.id, patch: { stopPrice: '95000' } })
    await until(() => amends().length === 2, '改触发价发出')
    expect(amends()[1]).toMatchObject({ newSz: '190', newTriggerPx: '95000' })
    await until(() => t.orders().find((item) => item.id === placed.id)?.stopPrice === '95000', '触发价改好')
    const small = await t.send('order.amend', { order: placed.id, patch: { qty: '0.00001', stopPrice: '90001' } })
    expect(small.ok).toBe(false)
    expect(JSON.stringify(small.message)).toContain('最小下单额')
    expect(amends()).toHaveLength(2)
  })

  it('现货市价买止损金额低于最小下单额（minSz × 触发价）：拒并说明，假 OKX 没收到请求', async () => {
    const t = await start()
    await t.placeReady({ instrument: 'BTCUSDT.OKX', price: '1000', qty: '0.001' })
    await received(t.okx, '/api/v5/trade/order')
    const before = posts(t.okx, '/api/v5/trade/order-algo').length
    // 0.00001 × 90001 = 0.9000100，向下取到分是 0.9，低于 minSz × 触发价 = 0.9000100
    const rejected = await t.place({ instrument: 'BTCUSDT.OKX', type: 'stop', qty: '0.00001', stopPrice: '90001' })
    expect(rejected).toMatchObject({ ok: false })
    expect(JSON.stringify(rejected.message)).toContain('最小下单额')
    expect(posts(t.okx, '/api/v5/trade/order-algo')).toHaveLength(before)
  })

  it('现货市价卖止损与限价触发：都按基础币数量（卖带 base_ccy；限价触发买卖都不带 tgtCcy）', async () => {
    const t = await start()
    t.okx.account.setBalance('BTC', '1')
    await until(
      () =>
        [...t.records.accounts.values()].some((item) =>
          item.venue?.balances?.items.some((balance) => balance.ccy === 'BTC'),
        ),
      '台账里有 BTC 余额',
    )
    await t.placeReady({ instrument: 'BTCUSDT.OKX', side: 'sell', type: 'stop', qty: '0.001', stopPrice: '50000' })
    await t.place({
      instrument: 'BTCUSDT.OKX',
      side: 'buy',
      type: 'stop_limit',
      qty: '0.001',
      stopPrice: '90000',
      price: '90100',
    })
    await received(t.okx, '/api/v5/trade/order-algo', 2)
    const [sell, limit] = posts(t.okx, '/api/v5/trade/order-algo').map((item) => item.body as Record<string, unknown>)
    expect(sell).toMatchObject({ side: 'sell', sz: '0.001', orderPx: '-1', tgtCcy: 'base_ccy' })
    expect(limit).toMatchObject({ side: 'buy', sz: '0.001', orderPx: '90100' })
    expect(limit).not.toHaveProperty('tgtCcy')
  })

  it('现货卖出止损：能卖多少看交易所报的 BTC 可用余额（台账没有这笔期初），不当成做空；超过余额才拒（#1702）', async () => {
    const t = await start()
    t.okx.account.setBalance('BTC', '1')
    await until(
      () =>
        [...t.records.accounts.values()].some((item) =>
          item.venue?.balances?.items.some((balance) => balance.ccy === 'BTC' && balance.available === '1'),
        ),
      '台账里有交易所报的 BTC 余额',
    )
    const sell = { instrument: 'BTCUSDT.OKX', side: 'sell', type: 'stop', stopPrice: '50000' }
    const ok = await t.placeReady({ ...sell, qty: '0.5' })
    expect(ok.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order-algo')
    // 已挂的 0.5 的卖出止损还没冻结余额：再卖 0.6 超过剩下的 0.5，拒；卖 0.5 可以
    expect(await t.place({ ...sell, qty: '0.6' })).toMatchObject({ ok: false, code: 'position' })
    expect(await t.place({ ...sell, qty: '0.5' })).toMatchObject({ ok: true })
  })

  it('交易所侧撤掉了这张条件单（orders-algo 频道）：台账里的止损单跟着变撤销，不再挂着', async () => {
    const t = await start()
    const placed = await t.placeReady({ type: 'stop', qty: '0.02', stopPrice: '61000' })
    await received(t.okx, '/api/v5/trade/order-algo')
    expect(t.orders().find((item) => item.id === placed.id)?.state).toBe('working')
    t.okx.account.cancelAlgo(clientOrderIdOf(placed.id!))
    await until(() => t.orders().find((item) => item.id === placed.id)?.state === 'canceled', '交易所侧撤销写进台账')
    expect(t.orders().find((item) => item.id === placed.id)!.comment).toContain('交易所侧')
  })

  it('交易所拒了：委托标被拒，理由写进备注（现货账户模式下合约条件单 51010）', async () => {
    const t = await start({ acctLv: '1' })
    const placed = await t.placeReady({ type: 'stop', qty: '0.02', stopPrice: '61000' })
    await received(t.okx, '/api/v5/trade/order-algo')
    await until(() => t.orders().find((item) => item.id === placed.id)?.state === 'rejected', '被拒写进台账')
    expect(t.orders().find((item) => item.id === placed.id)!.comment).toContain('51010')
  })

  it('发出后没回话：标待核实，重连后按 algoClOrdId 查；交易所收到了就留着挂单，没收到标未送达，都不重发', async () => {
    for (const processed of [true, false]) {
      const t = await start()
      await t.placeReady({ price: '50000' })
      await received(t.okx, '/api/v5/trade/order')
      t.okx.account.dropNextResponse('/api/v5/trade/order-algo', { process: processed })
      const placed = await t.place({ type: 'stop', qty: '0.02', stopPrice: '61000' })
      expect(placed.ok).toBe(true)
      await until(
        () => (t.state()?.unverified ?? []).some((item) => item.orderId === placed.id),
        '发出后没回话的条件单标待核实',
      )
      if (!processed) landingOver()
      t.okx.dropSockets()
      await until(() => !(t.state()?.unverified ?? []).some((item) => item.orderId === placed.id), '待核实清掉')
      const order = t.orders().find((item) => item.id === placed.id)!
      if (processed) expect(order.state).toBe('working')
      else {
        expect(order.state).toBe('rejected')
        expect(order.comment).toContain('未送达')
      }
      expect(posts(t.okx, '/api/v5/trade/order-algo')).toHaveLength(processed ? 1 : 0)
      await stop()
    }
  })
})

describe('订单追踪要的记录（#1992）：假 OKX 下', () => {
  it('限价单：意图（人、最新价到达价）挂在单上，过程是发出、确认、改单、撤销；被锁拦下的单记一条被拒的意图', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000' })
    expect(placed.ok).toBe(true)
    await until(() => t.orders().some((order) => order.exchangeOrderId?.startsWith('FO')), '委托号认领')
    await t.send('order.amend', { order: placed.id, patch: { price: '49000' } })
    await until(() => t.orders()[0].price === '49000', '改单推送写进台账')
    await t.send('order.cancel', { order: placed.id })
    await until(() => t.orders()[0].state === 'canceled', '撤销推送写进台账')
    const order = t.orders()[0]
    expect(order.events?.map((event) => event.kind)).toEqual(['sent', 'ack', 'amended', 'canceled'])
    const intent = t.records.intents.get(order.intentId!)!
    expect(intent).toMatchObject({ by: 'human', verdict: 'allowed' })
    // 到达价取场所的行情快照；这条测试里还没推过 tickers，也没有新的标记价，所以没记（滑点不可计算）
    expect(intent.arrival).toBeNull()

    await t.send('lock.set', { locked: true })
    const blocked = await t.place({ price: '50000' })
    expect(blocked).toMatchObject({ ok: false, code: 'locked' })
    await until(() => [...t.records.intents.values()].some((item) => item.verdict === 'rejected'), '被拒的意图推送')
    expect([...t.records.intents.values()].find((item) => item.verdict === 'rejected')).toMatchObject({
      rulesHit: ['locked'],
      reason: { id: 'execution.lock.reduceOnlyIncreases' },
    })
    expect(t.orders()).toHaveLength(1)
    // 带止损的市价开仓（下单面板的写法）被锁拦下也记
    const withStop = await t.place({ type: 'market', qty: '0.02', stopLoss: '58000' })
    expect(withStop).toMatchObject({ ok: false, code: 'locked' })
    await until(
      () => [...t.records.intents.values()].filter((item) => item.verdict === 'rejected').length === 2,
      '第二条被拒的意图',
    )
  })

  it('到达价照实记来源：tickers 有买一卖一取中间价，只有最新成交取最新成交价；断线后作废（不拿标记价冒充）', async () => {
    const t = await start()
    await t.placeReady({ price: '50000' }) // 第一张单触发订 tickers 与标记价
    await until(
      () => t.okx.subscriptions.some((item) => item.channel === 'tickers' && item.op === 'subscribe'),
      '订了 tickers',
    )
    /** 下一张限价单的到达价；推送是异步进场所缓存的，所以下单重试到来源变成想要的（最多几十次）。 */
    const arrivalUntil = async (source: string, price: number) => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const placed = await t.place({ price: String(price + attempt) })
        expect(placed.ok).toBe(true)
        await until(() => t.orders().some((order) => order.id === placed.id && order.intentId), '委托带意图')
        const arrival = t.records.intents.get(t.orders().find((order) => order.id === placed.id)!.intentId!)!.arrival
        if (arrival?.source === source) return arrival
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      throw new Error(`到达价来源一直不是 ${source}`)
    }
    t.okx.push('tickers', INST, { data: [{ instId: INST, last: '50010', bidPx: '50000', askPx: '50020' }] })
    const mid = await arrivalUntil('mid', 40000)
    expect(mid).toMatchObject({ source: 'mid', bid: '50000', ask: '50020', last: null, mark: null })
    expect(mid.dataTime).toBeGreaterThan(0)
    t.okx.push('tickers', INST, { data: [{ instId: INST, last: '50011', bidPx: '', askPx: '' }] })
    expect(await arrivalUntil('last', 41000)).toMatchObject({ source: 'last', last: '50011', bid: null, mark: null })
  })
})

describe('挂着的入场单上后挂止盈止损（order.brackets）', () => {
  it('下单时带了止损：后加止盈、改止损走 amend-order 的 attachAlgoOrds，按下单时那一项的号认', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000', qty: '0.1', stopLoss: '48000' })
    const [entry, sl] = (placed as { ids?: string[] }).ids!
    await received(t.okx, '/api/v5/trade/order')
    await until(
      () =>
        t
          .orders()
          .find((item) => item.id === entry)
          ?.exchangeOrderId?.startsWith('FO') === true,
      '认领',
    )
    const result = await t.send('order.brackets', { order: entry, takeProfit: '65000', stopLoss: '47000' })
    expect(result.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/amend-order')
    expect(posts(t.okx, '/api/v5/trade/amend-order')[0].body).toMatchObject({
      newPx: '50000',
      attachAlgoOrds: [
        {
          attachAlgoClOrdId: clientOrderIdOf(sl),
          newTpTriggerPx: '65000',
          newTpOrdPx: '-1',
          newTpTriggerPxType: 'last',
          newSlTriggerPx: '47000',
          newSlOrdPx: '-1',
          newSlTriggerPxType: 'last',
        },
      ],
    })
    await until(() => t.orders().find((item) => item.id === sl)?.stopPrice === '47000', '止损价改到 47000')
    const tp = t.orders().find((item) => item.parentId === entry && item.type === 'limit')
    expect(tp).toMatchObject({ price: '65000', state: 'working', exchangeOrderId: `bracket:${entry}` })
  })

  it('下单时没带：交易所不让后加（51538），网关代管：不发改单，成交 0.04 后按成交量发只减仓的限价止盈与条件止损', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000', qty: '0.1' })
    const entry = (placed as { id?: string }).id!
    await received(t.okx, '/api/v5/trade/order')
    await until(
      () =>
        t
          .orders()
          .find((item) => item.id === entry)
          ?.exchangeOrderId?.startsWith('FO') === true,
      '认领',
    )
    const exchangeId = t.orders().find((item) => item.id === entry)!.exchangeOrderId!
    expect((await t.send('order.brackets', { order: entry, takeProfit: '65000', stopLoss: '48000' })).ok).toBe(true)
    expect(posts(t.okx, '/api/v5/trade/amend-order')).toHaveLength(0)
    expect(posts(t.okx, '/api/v5/trade/order')).toHaveLength(1)

    t.okx.account.fill(exchangeId, { tradeId: 'PART-1', px: '50000', sz: '4' })
    t.okx.account.setPosition({ posId: 'P-BTC-USDT-SWAP-net', instId: INST, pos: '4', avgPx: '50000' })
    await received(t.okx, '/api/v5/trade/order', 2)
    await received(t.okx, '/api/v5/trade/order-algo')
    expect(posts(t.okx, '/api/v5/trade/order')[1].body).toMatchObject({
      side: 'sell',
      ordType: 'limit',
      px: '65000',
      sz: '4',
      reduceOnly: true,
    })
    expect(posts(t.okx, '/api/v5/trade/order-algo')[0].body).toMatchObject({
      side: 'sell',
      ordType: 'conditional',
      slTriggerPx: '48000',
      slOrdPx: '-1',
      sz: '4',
      reduceOnly: true,
    })
  })
})

describe('止盈止损的触发价类型（OKX attachAlgoOrds 的 tpTriggerPxType / slTriggerPxType）', () => {
  it('下单时选了标记价、指数价：请求里带 tpTriggerPxType / slTriggerPxType；最新价是默认，不带', async () => {
    const t = await start()
    const placed = await t.placeReady({
      price: '50000',
      qty: '0.1',
      takeProfit: '65000',
      takeProfitTrigger: 'mark',
      stopLoss: '48000',
      stopLossTrigger: 'index',
    })
    expect(placed.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order')
    const [entry, tp, sl] = (placed as { ids?: string[] }).ids!
    expect(posts(t.okx, '/api/v5/trade/order')[0].body).toMatchObject({
      attachAlgoOrds: [
        { tpTriggerPx: '65000', tpTriggerPxType: 'mark', slTriggerPx: '48000', slTriggerPxType: 'index' },
      ],
    })
    expect(t.orders().find((item) => item.id === tp)).toMatchObject({ triggerPxType: 'mark', parentId: entry })
    expect(t.orders().find((item) => item.id === sl)?.triggerPxType).toBe('index')
  })

  it('后加、改：amend-order 的 newTpTriggerPxType / newSlTriggerPxType 按选的发；没给类型的现有腿带台账记着的', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000', qty: '0.1', stopLoss: '48000', stopLossTrigger: 'mark' })
    const [entry, sl] = (placed as { ids?: string[] }).ids!
    await received(t.okx, '/api/v5/trade/order')
    await until(
      () =>
        t
          .orders()
          .find((item) => item.id === entry)
          ?.exchangeOrderId?.startsWith('FO') === true,
      '认领',
    )
    const result = await t.send('order.brackets', {
      order: entry,
      takeProfit: '65000',
      takeProfitTrigger: 'index',
      stopLoss: '47000',
    })
    expect(result.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/amend-order')
    expect(posts(t.okx, '/api/v5/trade/amend-order')[0].body).toMatchObject({
      attachAlgoOrds: [
        {
          attachAlgoClOrdId: clientOrderIdOf(sl),
          newTpTriggerPxType: 'index',
          newSlTriggerPx: '47000',
          newSlTriggerPxType: 'mark',
        },
      ],
    })
  })

  it('下单时没带的单、网关代管：止盈选标记价拒；止损选标记价，成交后发的条件单 triggerPxType 是 mark', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000', qty: '0.1' })
    const entry = (placed as { id?: string }).id!
    await received(t.okx, '/api/v5/trade/order')
    await until(
      () =>
        t
          .orders()
          .find((item) => item.id === entry)
          ?.exchangeOrderId?.startsWith('FO') === true,
      '认领',
    )
    const exchangeId = t.orders().find((item) => item.id === entry)!.exchangeOrderId!
    expect((await t.send('order.brackets', { order: entry, takeProfit: '65000', takeProfitTrigger: 'mark' })).ok).toBe(
      false,
    )
    expect((await t.send('order.brackets', { order: entry, stopLoss: '48000', stopLossTrigger: 'mark' })).ok).toBe(true)
    t.okx.account.fill(exchangeId, { tradeId: 'PART-1', px: '50000', sz: '4' })
    t.okx.account.setPosition({ posId: 'P-BTC-USDT-SWAP-net', instId: INST, pos: '4', avgPx: '50000' })
    await received(t.okx, '/api/v5/trade/order-algo')
    expect(posts(t.okx, '/api/v5/trade/order-algo')[0].body).toMatchObject({
      slTriggerPx: '48000',
      slTriggerPxType: 'mark',
    })
  })

  it('原生随单止盈止损开着、入场单没成交：撤了它，撤成了重挂一张带 attachAlgoOrds 的，不走代管', async () => {
    const t = await start()
    const placed = await t.placeReady({ price: '50000', qty: '0.1' })
    const entry = (placed as { id?: string }).id!
    await received(t.okx, '/api/v5/trade/order')
    await until(
      () =>
        t
          .orders()
          .find((item) => item.id === entry)
          ?.exchangeOrderId?.startsWith('FO') === true,
      '认领',
    )
    const result = await t.send('order.brackets', {
      order: entry,
      takeProfit: '65000',
      takeProfitTrigger: 'mark',
      stopLoss: '48000',
      nativeAttach: true,
    })
    expect(result.ok).toBe(true)
    await received(t.okx, '/api/v5/trade/order', 2)
    expect(posts(t.okx, '/api/v5/trade/cancel-order')).toHaveLength(1)
    expect(posts(t.okx, '/api/v5/trade/amend-order')).toHaveLength(0)
    expect(posts(t.okx, '/api/v5/trade/order')[1].body).toMatchObject({
      px: '50000',
      sz: '10',
      attachAlgoOrds: [{ tpTriggerPx: '65000', tpTriggerPxType: 'mark', slTriggerPx: '48000' }],
    })
    expect(t.orders().find((item) => item.id === entry)?.state).toBe('canceled')
  })
})

describe('模拟盘用模拟盘自己的合约规格（#3546）', () => {
  // 实盘：一张 0.01 BTC、步长 1 张；模拟盘：一张 0.1 BTC、步长 0.01 张（0.001 BTC）
  const demoInstruments = FAKE_INSTRUMENTS.map((item) =>
    item.instId === INST ? { ...item, ctVal: '0.1', lotSz: '0.01', minSz: '0.01' } : item,
  )

  it('下单、改量、成交、持仓都按模拟盘的面值和步长换算，零头也能平掉', async () => {
    const t = await start({ demoInstruments })
    const placed = await t.placeReady({ price: '50000', qty: '0.035' })
    expect(placed).toMatchObject({ ok: true })
    await received(t.okx, '/api/v5/trade/order')
    expect(posts(t.okx, '/api/v5/trade/order')[0].body).toMatchObject({ sz: '0.35' })
    await until(() => t.orders().some((order) => order.exchangeOrderId?.startsWith('FO')), '委托号认领')
    expect(t.orders()[0]).toMatchObject({ qty: '0.035' })
    expect(await t.send('order.amend', { order: placed.id, patch: { qty: '0.036' } })).toMatchObject({ ok: true })
    await until(() => t.orders()[0].qty === '0.036', '改量推送写进台账')
    expect(await t.place({ price: '50000', qty: '0.0355' })).toMatchObject({ ok: false, code: 'invalid' })

    t.okx.account.fill(t.orders()[0].exchangeOrderId!, { tradeId: 'DEMO-1', px: '50000', sz: '0.36' })
    await until(() => t.trades().length === 1, '成交写进台账')
    expect(t.trades()[0]).toMatchObject({ qty: '0.036' })
    t.okx.account.setPosition({ posId: 'P-BTC-USDT-SWAP-net', instId: INST, pos: '0.36', avgPx: '50000' })
    const closed = await t.placeReady({ side: 'sell', price: '49000', qty: '0.036', reduceOnly: true })
    expect(closed).toMatchObject({ ok: true })
    await received(t.okx, '/api/v5/trade/order', 2)
    expect(posts(t.okx, '/api/v5/trade/order')[1].body).toMatchObject({ sz: '0.36', reduceOnly: true })
  })
})
