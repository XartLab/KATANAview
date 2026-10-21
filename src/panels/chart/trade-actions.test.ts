// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import { rawPrint } from '@katanaview/execution/testing'
import { closeLine, dropProtection, moveLine, placeAt, placeMarket, tradeQty } from './trade-actions'
import { orderLines, planTradeLines } from './trade-overlay'
import { ordersOf, PERP, place, t, tradeEnv, tradesOf } from './trade-test-env'

// 图上操作翻成 Gateway 调用（#253）：真的 Gateway 与台账，断言台账里发生了什么（不是断言调了哪个函数）。

const live = (orders: ReturnType<typeof ordersOf>) =>
  orders.filter((o) => o.state === 'working' || o.state === 'partial')

/** Gateway 的持仓行 → 图上持仓线要的形状。 */
const heldOf = (row: { qty: string; avgPrice: string | null; unrealized: { amount: string } | null }) => ({
  qty: row.qty,
  avgPrice: row.avgPrice,
  unrealized: row.unrealized ? dec(row.unrealized.amount) : null,
})

async function longOne() {
  const env = await tradeEnv()
  env.fake.feed(PERP, [rawPrint(t(1), 100, 9)])
  expect(placeMarket(env.gateway, { accountId: env.account, instrument: PERP }, 'buy', '1').ok).toBe(true)
  env.fake.feed(PERP, [rawPrint(t(2), 100, 9)])
  return { ...env, scope: { accountId: env.account, instrument: PERP } }
}

describe('下单数量', () => {
  it('图头数量框填了正数用它，没填（0）、空、非数字用品种默认（外汇 1000 的判断在 replay-port.test）', () => {
    expect(tradeQty(5, PERP)).toBe('5')
    expect(tradeQty(0, PERP)).toBe('1')
    expect(tradeQty('', PERP)).toBe('1')
    expect(tradeQty(-3, PERP)).toBe('1')
    expect(tradeQty(undefined, PERP)).toBe('1')
  })
})

describe('下单', () => {
  it('市价单按最新价成交，台账里一笔成交、一个持仓', async () => {
    const { ledger, gateway, scope } = await longOne()
    expect(tradesOf(ledger)).toHaveLength(1)
    expect(gateway.positions(scope.accountId)[0]).toMatchObject({ qty: '1', avgPrice: '100' })
  })

  it('限价单挂在 price，止损单的触发价是 price', async () => {
    const { ledger, gateway, scope } = await longOne()
    expect(placeAt(gateway, scope, 'buy', 'limit', '2', 95).ok).toBe(true)
    expect(placeAt(gateway, scope, 'sell', 'stop', '1', 90).ok).toBe(true)
    const [limit, stop] = live(ordersOf(ledger))
    expect(limit).toMatchObject({ type: 'limit', side: 'buy', qty: '2', price: '95', stopPrice: null })
    expect(stop).toMatchObject({ type: 'stop', side: 'sell', qty: '1', price: null, stopPrice: '90' })
  })

  it('被拒的原因原样交回（限价买单在现价上方会立刻成交，Gateway 怎么判就怎么回）；锁着不能下单', async () => {
    const { gateway, scope } = await longOne()
    gateway.setLocked(true)
    const result = placeMarket(gateway, scope, 'buy', '1')
    expect(result).toMatchObject({ ok: false, code: 'locked' })
    gateway.setLocked(false)
  })
})

describe('拖线改价', () => {
  it('普通委托线：改价走 amend，台账里那张委托的价变了', async () => {
    const { ledger, gateway, scope } = await longOne()
    placeAt(gateway, scope, 'buy', 'limit', '2', 95)
    const line = orderLines(ordersOf(ledger), PERP)[0]
    expect(moveLine(gateway, scope, line, 93).ok).toBe(true)
    expect(live(ordersOf(ledger))[0].price).toBe('93')
  })

  it('止损限价的触发价线与限价线各改各的字段', async () => {
    const { ledger, gateway, scope } = await longOne()
    place(gateway, scope.accountId, { side: 'buy', type: 'stop_limit', qty: '1', stopPrice: '105', price: '106' })
    const [trigger, limit] = orderLines(ordersOf(ledger), PERP)
    moveLine(gateway, scope, trigger, 104)
    moveLine(gateway, scope, limit, 107)
    expect(live(ordersOf(ledger))[0]).toMatchObject({ stopPrice: '104', price: '107' })
  })

  it('持仓上的保护单改价走 setProtection：放到现价错的一边会被拒，台账不变', async () => {
    const { ledger, gateway, scope } = await longOne()
    expect(dropProtection(gateway, scope, '1', 100, 110).ok).toBe(true)
    const position = gateway.positions(scope.accountId)[0]
    const line = planTradeLines(ordersOf(ledger), heldOf(position), PERP).find((item) => item.leg === 'takeProfit')!
    expect(line.protection).toBe(true)
    expect(moveLine(gateway, scope, line, 115).ok).toBe(true)
    expect(live(ordersOf(ledger))[0].price).toBe('115')
    // 多头的止盈在现价（100）下方：被拒
    const refused = moveLine(gateway, scope, line, 99)
    expect(refused.ok).toBe(false)
    expect(live(ordersOf(ledger))[0].price).toBe('115')
  })

  it('持仓线本身不能改价', async () => {
    const { ledger, gateway, scope } = await longOne()
    const position = gateway.positions(scope.accountId)[0]
    const line = planTradeLines(ordersOf(ledger), heldOf(position), PERP)[0]
    expect(moveLine(gateway, scope, line, 101)).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('✕', () => {
  it('委托线的 ✕ 撤这张委托；持仓线的 ✕ 平仓', async () => {
    const { ledger, gateway, fake, scope } = await longOne()
    placeAt(gateway, scope, 'buy', 'limit', '2', 95)
    const line = orderLines(ordersOf(ledger), PERP)[0]
    expect(closeLine(gateway, scope, line.target).ok).toBe(true)
    expect(live(ordersOf(ledger))).toHaveLength(0)
    expect(closeLine(gateway, scope, { kind: 'position' }).ok).toBe(true)
    fake.feed(PERP, [rawPrint(t(3), 101, 9)])
    expect(gateway.positions(scope.accountId).filter((row) => row.qty !== '0')).toHaveLength(0)
  })
})

describe('从持仓线拖出止盈止损', () => {
  it('多头：拖到均价上方是止盈，下方是止损，各一张保护单', async () => {
    const { ledger, gateway, scope } = await longOne()
    expect(dropProtection(gateway, scope, '1', 100, 110).ok).toBe(true)
    expect(dropProtection(gateway, scope, '1', 100, 90).ok).toBe(true)
    const orders = live(ordersOf(ledger))
    expect(orders.map((o) => [o.type, o.price ?? o.stopPrice, o.comment])).toEqual([
      ['limit', '110', '保护单：止盈'],
      ['stop', '90', '保护单：止损'],
    ])
  })

  it('空头反过来：均价上方是止损，下方是止盈', async () => {
    const env = await tradeEnv()
    env.fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    const scope = { accountId: env.account, instrument: PERP }
    placeMarket(env.gateway, scope, 'sell', '2')
    env.fake.feed(PERP, [rawPrint(t(2), 100, 9)])
    dropProtection(env.gateway, scope, '-2', 100, 110)
    dropProtection(env.gateway, scope, '-2', 100, 90)
    const kinds = live(ordersOf(env.ledger)).map((o) => [o.type, o.price ?? o.stopPrice])
    expect(kinds).toEqual([
      ['stop', '110'],
      ['limit', '90'],
    ])
  })

  it('正好在均价上不设；锁着被拒', async () => {
    const { gateway, scope } = await longOne()
    expect(dropProtection(gateway, scope, '1', 100, 100)).toMatchObject({ ok: false, code: 'invalid' })
    gateway.setLocked(true)
    expect(dropProtection(gateway, scope, '1', 100, 110)).toMatchObject({ ok: false, code: 'locked' })
    gateway.setLocked(false)
  })
})
