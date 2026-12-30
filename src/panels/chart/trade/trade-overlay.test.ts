// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import { activateLocale } from '../../../i18n/i18n'
import type { Order } from '@katanaview/ledger'
import {
  ALL_ACCOUNTS,
  dragOutLeg,
  idleOrders,
  idleTradePlan,
  orderLineId,
  orderLines,
  parseTradeLine,
  planFillMarkers,
  planTradeLinks,
  planTradeLines,
  positionLine,
  POSITION_LINE,
  readOnlyOrderLineId,
} from './trade-overlay'
import { createLedger, createMemoryPort, formatSignedMoney, type Account, type Trip } from '@katanaview/ledger'
import { BTC_PERP, T0 } from '@katanaview/ledger/testing'
import { ordersOf, PERP, place, t, tradeEnv as env, tradesOf, disposeEnvs } from './trade-test-env'

beforeAll(() => activateLocale('zh-CN'))
afterEach(disposeEnvs)

// 图上交易线的计划（#253）：台账与 Gateway 里真实的委托、持仓、成交 → 画哪几条线、哪几个箭头。手算的结果写在用例注释里。

const tripsOf = (ledger: Parameters<typeof tradesOf>[0]) => ledger.queryAll({ kind: 'trips' }) as Trip[]

describe('委托线', () => {
  it('算法父单保留撤单，不给改价和止盈止损把手', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'buy', type: 'limit', qty: '2', price: '95' })
    await settle()
    const parent: Order = { ...ordersOf(ledger)[0], slice: { method: { kind: 'chase' } } }
    expect(orderLines([parent], PERP, undefined, null, true, true, {})[0]).toMatchObject({
      draggable: false,
      chips: [],
      interactive: true,
    })
  })

  it('挂着的限价单、止损单各一条线，止损限价两条（触发价、限价）；标签条写方向、类型与数量', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'buy', type: 'limit', qty: '2', price: '95' })
    await settle()
    await place(gateway, account, { side: 'sell', type: 'stop', qty: '1', stopPrice: '90' })
    await settle()
    await place(gateway, account, { side: 'buy', type: 'stop_limit', qty: '3', stopPrice: '105', price: '106' })
    await settle()
    const lines = orderLines(ordersOf(ledger), PERP)
    expect(lines.map((line) => [line.title, line.body, line.price])).toMatchObject([
      ['买 限价', '2', 95],
      ['卖 止损', '1', 90],
      ['买 止损限价触发', '3', 105],
      ['买 止损限价限价', '3', 106],
    ])
    expect(lines.map((line) => line.tone)).toEqual(['buy', 'sell', 'buy', 'buy'])
    expect(new Set(lines.map((line) => line.id)).size).toBe(4)
  })

  it('已成交、已撤的委托不画线；别的品种的委托不画', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    const placed = await place(gateway, account, { side: 'buy', type: 'limit', qty: '1', price: '95' })
    await settle()
    expect(orderLines(ordersOf(ledger), PERP)).toHaveLength(1)
    expect(orderLines(ordersOf(ledger), 'OTHER@t')).toEqual([])
    await gateway.cancel(placed.ok ? placed.id! : '')
    await settle()
    expect(orderLines(ordersOf(ledger), PERP)).toEqual([])
  })

  it('括号单与仓位上的保护单标「止盈」「止损」，protection 区分两者（改价、撤单走的路不同）', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, {
      side: 'buy',
      type: 'limit',
      qty: '2',
      price: '95',
      takeProfit: '110',
      stopLoss: '90',
    })
    await settle()
    expect(orderLines(ordersOf(ledger), PERP).map((line) => [line.title, line.leg, line.protection])).toEqual([
      ['买 限价', null, false],
      ['止盈', 'takeProfit', false],
      ['止损', 'stopLoss', false],
    ])
    expect(orderLines(ordersOf(ledger), PERP).every((line) => line.align === 'left')).toBe(true)
    // 真实场所会把保护腿改为已经成交的数量，不能再按整笔入场单预估。
    const partial = ordersOf(ledger).map((order): Order =>
      order.side === 'buy'
        ? { ...order, state: 'partial', filledQty: '0.4', avgPrice: '94' }
        : { ...order, qty: '0.4', filledQty: '0.1' },
    )
    const legs = orderLines(partial, PERP, undefined, null, true, true, {
      projectEntry: (entry) => ({ text: `${entry.price} × ${entry.qty}`, tone: 'up' }),
    }).filter((line) => line.bracket)
    expect(legs.map((line) => line.body)).toEqual(['94 × 0.3', '94 × 0.3'])
    // 入场单穿过成交后，持仓上再设保护单
    fake.feed(PERP, [rawPrint(t(2), 94, 9)])
    await settle()
    const filled = orderLines(idleOrders(ledger, PERP), PERP, undefined, null, true, false, undefined, true)
    expect(filled.map((line) => [line.leg, line.protection, line.align])).toEqual([
      ['takeProfit', true, 'right'],
      ['stopLoss', true, 'right'],
    ])
    // 当前模拟账户走 planTradeLines，台账包含已成交的入场单。价格应由持仓投影提供。
    const current = planTradeLines(ordersOf(ledger), null, PERP, {
      paperPosition: true,
      project: (_, qty) => ({ text: `持仓 ${qty}`, tone: 'up' }),
      brackets: { projectEntry: () => ({ text: '入场单', tone: 'down' }) },
    })
    expect(current[0]).toMatchObject({ body: '持仓 2', protection: true, paperExit: { qty: '2' } })
    await gateway.cancelAll(account, PERP)
    await settle()
    expect(await gateway.setProtection(account, PERP, { takeProfit: '120' })).toMatchObject({ ok: true })
    await settle()
    const [exit] = orderLines(ordersOf(ledger), PERP)
    // 持仓上的止盈止损贴右（跟持仓标签条、TP / SL 把手同一列）；括号单与挂单靠左
    expect(exit).toMatchObject({
      title: '止盈',
      leg: 'takeProfit',
      protection: true,
      price: 120,
      body: '2',
      align: 'right',
    })
    // 同一张真实模拟委托分别经过当前持仓、别的持仓、外部账户和只读路径。
    const protection = (source: 'paper' | 'live', owner: string, editable = true) =>
      idleTradePlan({
        accounts: [{ id: account, source, archivedAt: null }],
        account: ALL_ACCOUNTS,
        editable: new Set(editable ? [account] : []),
        levelProtection: { accountId: owner, project: () => ({ text: '+50', tone: 'up' }) },
        orders: ordersOf(ledger),
        trades: [],
        trips: [],
        instrument: PERP,
        withOrders: true,
        showFills: false,
        labels: false,
        qtyPlaces: null,
      }).lines[0]
    expect(protection('paper', account)).toMatchObject({ draggable: true, body: '+50' })
    expect(protection('paper', 'other').draggable).toBe(false)
    // OKX 永续净持仓的保护单也能在图上拖
    expect(protection('live', account).draggable).toBe(true)
    expect(protection('live', 'other').draggable).toBe(false)
    expect(protection('paper', account, false).draggable).toBe(false)
    // 盈亏单位选「隐藏」：止盈止损线不写盈亏，退回数量
    const [hidden] = orderLines(ordersOf(ledger), PERP, () => ({ text: '', tone: null }))
    expect(hidden).toMatchObject({ title: '止盈', body: '2', bodyTone: null })
  })

  it('模拟盘同价多档按 OCO 组编号，部分成交后只显示该单的剩余量和部分盈亏，不让主线整仓改价', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '5' })
    fake.feed(PERP, [rawPrint(t(2), 100, 9)])
    await settle()
    expect(await gateway.setProtection(account, PERP, { takeProfit: '110', stopLoss: '90' })).toMatchObject({
      ok: true,
    })
    await settle()
    const exits = idleOrders(ledger, PERP)
    const tp = exits.find((order) => order.type === 'limit')!
    const sl = exits.find((order) => order.type === 'stop')!
    // 按网关协议补一档，刻意打乱两档顺序。第一档止盈 3 张已成交 1 张。
    const orders: Order[] = [
      { ...sl, id: 's2', exchangeOrderId: 'oco:t2', qty: '2', createdAt: sl.createdAt + 1 },
      { ...tp, qty: '3', filledQty: '1', state: 'partial' },
      { ...sl, qty: '2' },
      { ...tp, id: 't2', qty: '2', createdAt: tp.createdAt + 1 },
    ]
    const options = {
      paperPosition: true,
      project: (price: number, qty?: string) => ({
        text: String((price - 100) * Number(qty)),
        tone: price > 100 ? ('up' as const) : ('down' as const),
      }),
    }
    const row = { qty: '4', avgPrice: '100', pnl: null }
    const [held, secondSl, firstTp, firstSl, secondTp] = planTradeLines(orders, row, PERP, options)
    expect(held.draggable).toBe(false)
    expect(held.chips.map((chip) => chip.key)).toEqual(['reverse'])
    expect(firstTp).toMatchObject({ title: '止盈 #1 · 2', body: '20', paperExit: { qty: '2' } })
    expect(firstSl).toMatchObject({ title: '止损 #1 · 2', body: '-20' })
    expect(secondSl).toMatchObject({ title: '止损 #2 · 2', body: '-20' })
    expect(secondTp).toMatchObject({ title: '止盈 #2 · 2', body: '20' })
    expect(planTradeLines(orders, row, PERP)[1].paperExit).toBeUndefined()
    expect(planTradeLines([orders[1]], row, PERP, options)[0].draggable).toBe(false)
  })

  it('止盈止损腿看的不是最新价：标题后面跟上它（止盈 · 标记价）；最新价不写', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, {
      side: 'buy',
      type: 'limit',
      qty: '2',
      price: '95',
      takeProfit: '110',
      takeProfitTrigger: 'mark',
      stopLoss: '90',
    })
    await settle()
    expect(orderLines(ordersOf(ledger), PERP).map((line) => line.title)).toEqual(['买 限价', '止盈 · 标记价', '止损'])
  })

  it('部分成交的委托数量写「已成交/总量」', () => {
    const order = {
      id: 'o1',
      instrument: PERP,
      side: 'buy',
      type: 'limit',
      qty: '5',
      price: '95',
      stopPrice: null,
      state: 'partial',
      filledQty: '2',
      comment: '',
    } as Order
    expect(orderLines([order], PERP)[0].body).toBe('2/5')
  })
})

describe('仓位线', () => {
  const pnl = (text: string, tone: 'up' | 'down' | null) => ({ text, tone })

  it('画在开仓均价上，标签条贴右侧价格轴，写多 / 空与数量、盈亏文字；没有盈亏写「—」；平了没有线', () => {
    const long = positionLine({ qty: '3', avgPrice: '100', pnl: pnl('−4.50 USDT', 'down') })!
    expect(long).toMatchObject({
      id: POSITION_LINE,
      price: 100,
      title: '多 3',
      body: '−4.50 USDT',
      bodyTone: 'down',
      draggable: 'out',
      align: 'right',
      interactive: true,
    })
    const short = positionLine({ qty: '-2', avgPrice: '100', pnl: pnl('+3.00 USDT', 'up') })!
    expect(short).toMatchObject({ title: '空 2', body: '+3.00 USDT', bodyTone: 'up', positionSide: 'sell' })
    expect(positionLine({ qty: '1', avgPrice: '100', pnl: null })).toMatchObject({ body: '—', bodyTone: null })
    // 盈亏单位选「隐藏」：标签只留方向与数量
    expect(positionLine({ qty: '3', avgPrice: '100', pnl: pnl('', null) })).toMatchObject({ title: '多 3', body: '' })
    expect(positionLine({ qty: '0', avgPrice: null, pnl: null })).toBeNull()
    expect(positionLine(null)).toBeNull()
  })

  it('左边的小块：反手钮（能点，设置里能关）、止盈、止损把手（不能点，能拖）；已经有止盈 / 止损委托的不再有把手；只读的一个都没有', () => {
    const held = { qty: '3', avgPrice: '100', pnl: null }
    expect(positionLine(held)!.chips).toEqual([
      { key: 'reverse', interactive: true },
      { key: 'takeProfit', interactive: false, draggable: true },
      { key: 'stopLoss', interactive: false, draggable: true },
    ])
    expect(positionLine(held, { reverseButton: false, hasTakeProfit: true })!.chips).toEqual([
      { key: 'stopLoss', interactive: false, draggable: true },
    ])
    // 不能往外拖（交易所账户）：把手只占位
    expect(positionLine(held, { reverseButton: false, dragOut: false })!.chips).toEqual([
      { key: 'takeProfit', interactive: false, draggable: false },
      { key: 'stopLoss', interactive: false, draggable: false },
    ])
    // 有拖出来的草稿（#1732 F6）：标签条上不给把手，也没有文字的「确认」「放弃」（✓ ⟲ 在草稿药丸上）
    expect(positionLine(held, { draft: true })!.chips).toEqual([{ key: 'reverse', interactive: true }])
    expect(positionLine(held, { editable: false, id: 'trade:ro:a1' })).toMatchObject({
      id: 'trade:ro:a1',
      chips: [],
      draggable: false,
      interactive: false,
      title: '多 3',
    })
  })

  it('真实成交出来的仓位：均价对上手算（100 买 3 手），委托线的标签写数量', async () => {
    const { gateway, fake, account, settle } = await env()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '3' })
    await settle()
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    await settle()
    fake.feed(PERP, [rawPrint(t(20), 104, 9)])
    await settle()
    const row = gateway.positions(account)[0]
    const line = positionLine({ qty: row.qty, avgPrice: row.avgPrice, pnl: null })!
    expect(line).toMatchObject({ price: 100, title: '多 3', body: '—' })
  })

  it('仓位线排在委托线前面（先画在下面）；止盈委托在时不再画止盈占位', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '1' })
    await settle()
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'sell', type: 'limit', qty: '1', price: '120' })
    await settle()
    const row = gateway.positions(account)[0]
    const lines = planTradeLines(ordersOf(ledger), { qty: row.qty, avgPrice: row.avgPrice, pnl: null }, PERP)
    expect(lines.map((line) => line.title)).toEqual(['多 1', '卖 限价'])
    await gateway.setProtection(account, PERP, { takeProfit: '110' })
    await settle()
    const withExit = planTradeLines(ordersOf(ledger), { qty: row.qty, avgPrice: row.avgPrice, pnl: null }, PERP)
    expect(withExit[0].chips.map((chip) => chip.key)).toEqual(['reverse', 'stopLoss'])
  })

  it('止盈止损线的标签写按设置的单位算的、成交在那个价上的盈亏；算不出还写数量', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '2' })
    await settle()
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    await settle()
    await gateway.setProtection(account, PERP, { takeProfit: '110' })
    await settle()
    const project = (price: number) => ({ text: `+${(price - 100) * 2}`, tone: 'up' as const })
    expect(orderLines(ordersOf(ledger), PERP, project)[0]).toMatchObject({ title: '止盈', body: '+20', bodyTone: 'up' })
    expect(orderLines(ordersOf(ledger), PERP, () => ({ text: '—', tone: null }))[0]).toMatchObject({ body: '2' })
    expect(orderLines(ordersOf(ledger), PERP)[0]).toMatchObject({ body: '2' })
  })
})

describe('从仓位线拖出止盈止损', () => {
  it('多头：高于均价是止盈、低于是止损；空头反过来；正好在均价上不算', () => {
    expect(dragOutLeg('3', 100, 110)).toBe('takeProfit')
    expect(dragOutLeg('3', 100, 90)).toBe('stopLoss')
    expect(dragOutLeg('-3', 100, 110)).toBe('stopLoss')
    expect(dragOutLeg('-3', 100, 90)).toBe('takeProfit')
    expect(dragOutLeg('3', 100, 100)).toBeNull()
  })
})

describe('命中的 id', () => {
  it('线的 id 与 ✕ 的 id 能解析回目标；不是交易线是 null', () => {
    expect(parseTradeLine(POSITION_LINE)).toEqual({ target: { kind: 'position' }, close: false, reverse: false })
    expect(parseTradeLine(`${POSITION_LINE}:close`)).toEqual({
      target: { kind: 'position' },
      close: true,
      reverse: false,
    })
    expect(parseTradeLine(`${POSITION_LINE}:reverse`)).toEqual({
      target: { kind: 'position' },
      close: false,
      reverse: true,
    })
    expect(parseTradeLine(orderLineId('o-1', 'stopPrice'))).toEqual({
      target: { kind: 'order', orderId: 'o-1', field: 'stopPrice' },
      close: false,
      reverse: false,
    })
    expect(parseTradeLine(`${orderLineId('o-1', 'price')}:close`)).toEqual({
      target: { kind: 'order', orderId: 'o-1', field: 'price' },
      close: true,
      reverse: false,
    })
    expect(parseTradeLine('alert:a1')).toBeNull()
    expect(parseTradeLine(null)).toBeNull()
  })
})

describe('成交箭头', () => {
  it('这个品种的每一笔成交一个箭头，文字是作用加数量（开多 2、平多 2）；方向照成交', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '2' })
    await settle()
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    await settle()
    await gateway.close(account, PERP)
    await settle()
    fake.feed(PERP, [rawPrint(t(20), 103, 9)])
    await settle()
    const trips = tripsOf(ledger)
    const markers = planFillMarkers(tradesOf(ledger), PERP, null, true, trips)
    expect(markers.map((marker) => [marker.side, marker.price, marker.text])).toEqual([
      ['buy', 100, '开多 2'],
      ['sell', 103, '平多 2'],
    ])
    // 强平掉的写明，不写成自己平的
    const forced = tradesOf(ledger).map((trade) =>
      trade.side === 'sell'
        ? { ...trade, pricing: { basis: 'liquidation' as const, raw: '103', slippageBps: '0' } }
        : trade,
    )
    expect(planFillMarkers(forced, PERP, null, true, trips).map((marker) => marker.text)).toEqual([
      '开多 2',
      '强平多 2',
    ])
    // 没有 Trip 时退回买、卖
    expect(planFillMarkers(tradesOf(ledger), PERP, null, true).map((marker) => marker.text)).toEqual(['买 2', '卖 2'])
    // 连线：已平的这一笔 100 → 103，赚了
    expect(planTradeLinks(trips, PERP)).toMatchObject([{ fromPrice: 100, toPrice: 103, profit: true }])
    expect(planFillMarkers(tradesOf(ledger), 'OTHER@t')).toEqual([])
  })

  it('作用从 Trip 推：开空、加空、平空；一次成交穿过 0（反手）写「反手开空」，不拆成两个标签；亏了的连线 profit 为假', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'sell', type: 'market', qty: '1' })
    await settle()
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'sell', type: 'market', qty: '0.5' })
    await settle()
    fake.feed(PERP, [rawPrint(t(20), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '1.5' })
    await settle()
    fake.feed(PERP, [rawPrint(t(30), 105, 9)])
    await settle()
    const markers = planFillMarkers(tradesOf(ledger), PERP, null, true, tripsOf(ledger))
    expect(markers.map((marker) => marker.text)).toEqual(['开空 1', '加空 0.5', '平空 1.5'])
    expect(planTradeLinks(tripsOf(ledger), PERP)).toMatchObject([{ fromPrice: 100, toPrice: 105, profit: false }])
    // 反手：多 1 后卖 3（平 1 再开空 2）
    await place(gateway, account, { side: 'buy', type: 'market', qty: '1' })
    await settle()
    fake.feed(PERP, [rawPrint(t(40), 105, 9)])
    await settle()
    await place(gateway, account, { side: 'sell', type: 'market', qty: '3' })
    await settle()
    fake.feed(PERP, [rawPrint(t(50), 105, 9)])
    await settle()
    const after = planFillMarkers(tradesOf(ledger), PERP, null, true, tripsOf(ledger))
    expect(after.slice(-2).map((marker) => marker.text)).toEqual(['开多 1', '反手开空 3'])
  })

  it('聚焦的一笔多带标签：「平空 1」与「净盈亏 币种（占开仓成本百分比）」；没聚焦、别的笔不带', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'sell', type: 'market', qty: '1' })
    await settle()
    fake.feed(PERP, [rawPrint(t(20), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '1' })
    await settle()
    fake.feed(PERP, [rawPrint(t(30), 105, 9)])
    await settle()
    const trips = tripsOf(ledger)
    const [trip] = trips
    const spec = { kind: 'linear', contractSize: '1' } as const
    const focus = (id: string | null) => ({ trip: id, spec, qtyPlaces: null })
    expect(planTradeLinks(trips, PERP, focus(null))[0].focus).toBeUndefined()
    expect(planTradeLinks(trips, PERP)[0].focus).toBeUndefined()
    expect(planTradeLinks(trips, PERP, focus('别的笔'))[0].focus).toBeUndefined()
    const label = planTradeLinks(trips, PERP, focus(trip.id))[0].focus!
    expect(label.title).toBe('平空 1')
    expect(label.exit).toBe('buy')
    // 开仓成本 1 × 1 × 100 = 100；亏 5 再扣手续费，百分比就是净盈亏本身（÷100 × 100）
    const percent = Number(trip.net)
    expect(label.body).toBe(
      `${formatSignedMoney(trip.net, trip.pnlCurrency)} USDT（${percent < 0 ? '−' : '+'}${Math.abs(percent).toFixed(2)}%）`,
    )
    expect(label.body).toMatch(/^−.+ USDT（−\d+\.\d{2}%）$/)
    // 没有品种规格算不出开仓成本：只写金额，不猜百分比
    expect(planTradeLinks(trips, PERP, { ...focus(trip.id), spec: undefined })[0].focus!.body).toBe(
      `${formatSignedMoney(trip.net, trip.pnlCurrency)} USDT`,
    )
  })

  it('一张委托吃了好几笔逐笔：并成一个箭头，数量相加，价是按量加权的均价（手算：100、101、102 各 1 → 3 @ 101）', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '3' })
    await settle()
    fake.feed(PERP, [rawPrint(t(10), 100, 1), rawPrint(t(11), 101, 1), rawPrint(t(12), 102, 1)])
    await settle()
    expect(tradesOf(ledger).length).toBe(3)
    const markers = planFillMarkers(tradesOf(ledger), PERP)
    expect(markers).toHaveLength(1)
    expect(markers[0]).toMatchObject({ side: 'buy', price: 101, count: 3, text: '', time: t(10) })
    expect(markers[0].tooltip).toContain('3 @ 101')
  })

  it('成交标签关掉：只剩箭头，不给数量（TradingView 的 Execution labels）', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '2' })
    await settle()
    fake.feed(PERP, [rawPrint(t(10), 100, 9)])
    await settle()
    const [marker] = planFillMarkers(tradesOf(ledger), PERP)
    expect(marker.tooltip).toContain('2 @ 100')
    expect(marker).toMatchObject({ side: 'buy', price: 100, text: '' })
  })

  it('几个账户的成交一起给：同一个委托号在不同账户里不并成一个箭头', () => {
    const fill = (accountId: string, id: string) =>
      ({
        id,
        accountId,
        instrument: PERP,
        kind: 'fill',
        side: 'buy',
        qty: '1',
        price: '100',
        time: t(10),
        orderId: 'o1',
      }) as never
    const markers = planFillMarkers([fill('a1', 'x1'), fill('a2', 'x2')], PERP)
    expect(markers.map((marker) => marker.id)).toEqual(['x1', 'x2'])
  })

  it('数量按品种的步长写（ledger/format.ts，同仓位簿）；价不在这里写，由图按价格轴的写法接在后面', async () => {
    const { ledger, gateway, fake, account, settle } = await env()
    fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await settle()
    await place(gateway, account, { side: 'buy', type: 'market', qty: '3' })
    await settle()
    fake.feed(PERP, [rawPrint(t(10), 100, 1), rawPrint(t(11), 101, 2)])
    await settle()
    const [marker] = planFillMarkers(tradesOf(ledger), PERP, 3, true)
    expect(marker.text).toBe('买 3')
    expect(positionLine({ qty: '0.15306608', avgPrice: '100', pnl: null }, { qtyPlaces: 3 })!.title).toBe('多 0.153')
    expect(positionLine({ qty: '-2000', avgPrice: '100', pnl: null }, { qtyPlaces: 0 })!.title).toBe('空 2,000')
  })
})

describe('平时图上只读委托线要的委托（#1275）', () => {
  // 「功能不在就会失败」：idleOrders 不按状态查（换回查全部委托再交给 idleTradePlan 筛），它给出的就不止那一张挂单，这条立刻红。
  it('台账里有 5001 条已成交委托，加上更早的一条挂单：那条挂单进了委托线计划，也画出了线', async () => {
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
    await ledger.ready
    const writer = ledger.claimAdapter('venue')
    const account = writer({
      type: 'account.create',
      name: '模拟盘',
      currency: 'USDT',
      source: 'sim',
      external: { provider: 'venue', ref: 'sim-1' },
    }) as { id: string }
    expect(writer({ type: 'instrument.upsert', spec: BTC_PERP })).toMatchObject({ ok: true })
    const base = { instrument: BTC_PERP.ref, type: 'limit', qty: '1' } as const
    expect(
      writer({
        type: 'order.add',
        account: account.id,
        orders: [{ ...base, side: 'buy', price: '90', state: 'working', createdAt: T0 }],
      }),
    ).toMatchObject({ ok: true })
    const filled = Array.from({ length: 5001 }, (_, index) => ({
      ...base,
      side: index % 2 === 0 ? 'buy' : 'sell',
      price: '100',
      state: 'filled',
      filledQty: '1',
      avgPrice: '100',
      createdAt: T0 + 1000 + index,
      endedAt: T0 + 1000 + index,
    }))
    expect(writer({ type: 'order.add', account: account.id, orders: filled as never })).toMatchObject({ ok: true })
    expect(ledger.queryAll({ kind: 'orders', instrument: BTC_PERP.ref })).toHaveLength(5002)

    const orders = idleOrders(ledger, BTC_PERP.ref)
    expect(orders.map((order) => [order.state, order.price])).toEqual([['working', '90']])
    const plan = idleTradePlan({
      accounts: ledger.queryAll({ kind: 'accounts' }) as Account[],
      orders,
      trades: [],
      trips: [],
      instrument: BTC_PERP.ref,
      account: ALL_ACCOUNTS,
      showFills: false,
      labels: false,
      withOrders: true,
      qtyPlaces: 0,
    })
    expect(plan.lines.map((line) => line.price)).toEqual([90])
  })
})

describe('平时的成交与挂单（#716：不只回放账户）', () => {
  const account = (id: string, source: string, archivedAt: number | null = null) =>
    ({ id, source, archivedAt }) as never
  const accounts = [
    account('manual', 'manual'),
    account('okx', 'sim'),
    account('replay', 'replay'),
    account('old', 'manual', t(0)),
  ]
  const fill = (accountId: string, id: string, side: 'buy' | 'sell' = 'buy') =>
    ({
      id,
      accountId,
      instrument: PERP,
      kind: 'fill',
      side,
      qty: '1',
      price: '100',
      time: t(10),
      orderId: null,
    }) as never
  const order = (accountId: string, id: string) =>
    ({
      id,
      accountId,
      instrument: PERP,
      side: 'buy',
      type: 'limit',
      qty: '2',
      price: '95',
      stopPrice: null,
      state: 'working',
      filledQty: '0',
      comment: '',
    }) as never
  const input = {
    accounts,
    orders: [order('manual', 'o1'), order('okx', 'o2'), order('replay', 'o3'), order('old', 'o4')],
    trades: [fill('manual', 'f1'), fill('okx', 'f2', 'sell'), fill('old', 'f4')],
    trips: [],
    instrument: PERP,
    account: ALL_ACCOUNTS,
    showFills: true,
    labels: true,
    withOrders: true,
    qtyPlaces: null,
  }

  it('手工、模拟盘账户的成交都画箭头（归档的除外）；挂单画只读委托线：不能拖、不能 ✕，命中不到', () => {
    const plan = idleTradePlan(input)
    expect(plan.markers.map((marker) => [marker.id, marker.side, marker.text])).toEqual([
      ['f1', 'buy', '买 1'],
      ['f2', 'sell', '卖 1'],
    ])
    // 回放账户的委托是回放时刻的、归档账户的不画：只剩手工与模拟盘的两条
    expect(plan.lines.map((line) => [line.id, line.title, line.body, line.price])).toEqual([
      [readOnlyOrderLineId('manual', 'o1', 'price'), '买 限价', '2', 95],
      [readOnlyOrderLineId('okx', 'o2', 'price'), '买 限价', '2', 95],
    ])
    for (const line of plan.lines) expect([line.draggable, line.interactive]).toEqual([false, false])
    expect(parseTradeLine(plan.lines[0].id)).toBeNull()
  })

  it('「成交标记」关掉：没有箭头和连线；回放跟着这张图：不画只读委托线', () => {
    const off = idleTradePlan({ ...input, showFills: false })
    expect(off.markers).toEqual([])
    expect(off.trips).toEqual([])
    expect(idleTradePlan({ ...input, withOrders: false }).lines).toEqual([])
  })

  it('模拟交易所预览时默认委托只跟当前账户，保留成交标记；显式选另一个账户只读', () => {
    const both = { ...input, simulation: 'okx', editable: new Set(['okx', 'manual']) }
    const plan = idleTradePlan(both)
    expect(plan.lines.map((line) => line.id)).toEqual([orderLineId('o2', 'price')])
    expect(plan.markers.map((marker) => marker.id)).toEqual(['f1', 'f2'])
    const other = idleTradePlan({ ...both, account: 'manual' })
    expect(other.lines.map((line) => line.id)).toEqual([readOnlyOrderLineId('manual', 'o1', 'price')])
    expect(other.lines[0]).toMatchObject({ interactive: false, draggable: false })
    expect(other.markers.map((marker) => marker.id)).toEqual(['f1'])
  })

  it('「成交与委托账户」选一个账户：只画它的成交与挂单', () => {
    const plan = idleTradePlan({ ...input, account: 'okx' })
    expect(plan.markers.map((marker) => marker.id)).toEqual(['f2'])
    expect(plan.lines.map((line) => line.id)).toEqual([readOnlyOrderLineId('okx', 'o2', 'price')])
  })

  it('能下单的交易所账户（#1700）：它的挂单线能拖、能 ✕、命中得到，手工账户的照旧只读', () => {
    const plan = idleTradePlan({ ...input, editable: new Set(['okx']) })
    const byTarget = new Map(plan.lines.map((line) => [line.id, line]))
    const live = byTarget.get(orderLineId('o2', 'price'))!
    expect([live.draggable, live.interactive]).toEqual([true, true])
    expect(parseTradeLine(live.id)).toMatchObject({ target: { kind: 'order', orderId: 'o2' } })
    const manual = byTarget.get(readOnlyOrderLineId('manual', 'o1', 'price'))!
    expect([manual.draggable, manual.interactive]).toEqual([false, false])
  })

  it('交易所账户的持仓线能点 ✕ 与 ⇅ 但不能拖出止盈止损', () => {
    const line = positionLine({ qty: '1', avgPrice: '100', pnl: null }, { id: POSITION_LINE, dragOut: false })!
    expect([line.interactive, line.draggable]).toEqual([true, false])
    expect(line.chips.some((chip) => chip.key === 'reverse')).toBe(true)
  })
})
