// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import { activateLocale } from '../../../i18n/i18n'
import {
  closeLine,
  dropProtection,
  legMoveHint,
  legSideOk,
  moveLine,
  placeAt,
  placeMarket,
  sideHint,
  tradeQty,
} from './trade-actions'
import { orderLines, planTradeLines } from './trade-overlay'
import { ordersOf, PERP, place, t, tradeEnv, tradesOf, disposeEnvs } from './trade-test-env'

beforeAll(() => activateLocale('zh-CN'))
afterEach(disposeEnvs)

// 图上操作翻成发给服务的命令（#253，决策记录 0029）：服务里是真的网关与台账，前端是真的客户端和镜像；断言台账里发生了什么（不是断言调了哪个函数）。

const live = (orders: ReturnType<typeof ordersOf>) =>
  orders.filter((o) => o.state === 'working' || o.state === 'partial')

/** 网关的持仓行 → 图上持仓线要的形状。 */
const heldOf = (row: { qty: string; avgPrice: string | null }) => ({ qty: row.qty, avgPrice: row.avgPrice, pnl: null })

async function longOne() {
  const env = await tradeEnv()
  env.fake.feed(PERP, [rawPrint(t(1), 100, 9)])
  await env.settle()
  expect((await placeMarket(env.gateway, { accountId: env.account, instrument: PERP }, 'buy', '1')).ok).toBe(true)
  env.fake.feed(PERP, [rawPrint(t(2), 100, 9)])
  await env.settle()
  return { ...env, scope: { accountId: env.account, instrument: PERP } }
}

describe('下单数量', () => {
  it('买卖条的数量框填了正数用它，没填（0）、空、非数字用品种默认（外汇 1000 的判断在 replay-hints.test）', () => {
    expect(tradeQty(5, PERP)).toBe('5')
    expect(tradeQty(0, PERP)).toBe('1')
    expect(tradeQty('', PERP)).toBe('1')
    expect(tradeQty(-3, PERP)).toBe('1')
    expect(tradeQty(undefined, PERP)).toBe('1')
  })
})

describe('下单', () => {
  it('市价单按最新价成交，台账里一笔成交、一个仓位', async () => {
    const { ledger, gateway, scope } = await longOne()
    expect(tradesOf(ledger)).toHaveLength(1)
    expect(gateway.positions(scope.accountId)[0]).toMatchObject({ qty: '1', avgPrice: '100' })
  })

  it('限价单挂在 price，止损单的触发价是 price', async () => {
    const { ledger, gateway, scope, settle } = await longOne()
    expect((await placeAt(gateway, scope, 'buy', 'limit', '2', 95)).ok).toBe(true)
    expect((await placeAt(gateway, scope, 'sell', 'stop', '1', 90)).ok).toBe(true)
    await settle()
    const [limit, stop] = live(ordersOf(ledger))
    expect(limit).toMatchObject({ type: 'limit', side: 'buy', qty: '2', price: '95', stopPrice: null })
    expect(stop).toMatchObject({ type: 'stop', side: 'sell', qty: '1', price: null, stopPrice: '90' })
  })

  it('锁着不能开仓：服务回 locked，原因原样交回，台账里不多一张委托', async () => {
    const { ledger, gateway, scope, settle } = await longOne()
    await gateway.setLocked(true)
    const before = ordersOf(ledger).length
    const result = await placeMarket(gateway, scope, 'buy', '1')
    expect(result).toMatchObject({ ok: false, code: 'locked' })
    await settle()
    expect(ordersOf(ledger)).toHaveLength(before)
    await gateway.setLocked(false)
  })
})

describe('拖线改价', () => {
  it('普通委托线：改价走 amend，台账里那张委托的价变了', async () => {
    const { ledger, gateway, scope, settle } = await longOne()
    await placeAt(gateway, scope, 'buy', 'limit', '2', 95)
    await settle()
    const line = orderLines(ordersOf(ledger), PERP)[0]
    expect((await moveLine(gateway, scope, line, 93)).ok).toBe(true)
    await settle()
    expect(live(ordersOf(ledger))[0].price).toBe('93')
  })

  it('止损限价的触发价线与限价线各改各的字段', async () => {
    const { ledger, gateway, scope, settle } = await longOne()
    await place(gateway, scope.accountId, { side: 'buy', type: 'stop_limit', qty: '1', stopPrice: '105', price: '106' })
    await settle()
    const [trigger, limit] = orderLines(ordersOf(ledger), PERP)
    await moveLine(gateway, scope, trigger, 104)
    await moveLine(gateway, scope, limit, 107)
    await settle()
    expect(live(ordersOf(ledger))[0]).toMatchObject({ stopPrice: '104', price: '107' })
  })

  it('仓位上的保护单改价走 setProtection：放到现价错的一边会被拒，台账不变', async () => {
    const { ledger, gateway, scope, settle } = await longOne()
    expect((await dropProtection(gateway, scope, '1', 100, 110)).ok).toBe(true)
    await settle()
    const position = gateway.positions(scope.accountId)[0]
    const line = planTradeLines(ordersOf(ledger), heldOf(position), PERP).find((item) => item.leg === 'takeProfit')!
    expect(line.protection).toBe(true)
    expect((await moveLine(gateway, scope, line, 115)).ok).toBe(true)
    await settle()
    expect(live(ordersOf(ledger))[0].price).toBe('115')
    // 多头的止盈在现价（100）下方：被拒
    const refused = await moveLine(gateway, scope, line, 99)
    expect(refused.ok).toBe(false)
    await settle()
    expect(live(ordersOf(ledger))[0].price).toBe('115')
  })

  it('模拟分档只按该腿委托号改价，止损可移至均价上方但不能越过最新价', async () => {
    const { ledger, gateway, scope, settle } = await longOne()
    expect((await gateway.setProtection(scope.accountId, PERP, { takeProfit: '115', stopLoss: '90' })).ok).toBe(true)
    await settle()
    const orders = live(ordersOf(ledger))
    const tp = orders.find((item) => item.type === 'limit')!
    const sl = orders.find((item) => item.type === 'stop')!
    const lines = planTradeLines(
      [...orders, { ...tp, id: 'tp2' }, { ...sl, id: 'sl2', exchangeOrderId: 'oco:tp2' }],
      { qty: '2', avgPrice: '100', pnl: null },
      PERP,
      { paperPosition: true },
    )
    const second = lines.find((item) => item.target.kind === 'order' && item.target.orderId === 'sl2')!
    const position = { held: '2', last: 108 }
    expect(legMoveHint(second, 105, lines, position)).toBeNull()
    expect(legMoveHint(second, 108, lines, position)).toBe('要低于现价')
    const amend = vi.spyOn(gateway, 'amend').mockResolvedValue({ ok: true })
    const whole = vi.spyOn(gateway, 'setProtection')
    await moveLine(gateway, scope, second, 105)
    expect(amend).toHaveBeenCalledWith('sl2', { stopPrice: '105' })
    expect(whole).not.toHaveBeenCalled()
  })

  it('仓位线本身不能改价', async () => {
    const { ledger, gateway, scope } = await longOne()
    const position = gateway.positions(scope.accountId)[0]
    const line = planTradeLines(ordersOf(ledger), heldOf(position), PERP)[0]
    expect(await moveLine(gateway, scope, line, 101)).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('✕', () => {
  it('委托线的 ✕ 撤这张委托；仓位线的 ✕ 平仓', async () => {
    const { ledger, gateway, fake, scope, settle } = await longOne()
    await placeAt(gateway, scope, 'buy', 'limit', '2', 95)
    await settle()
    const line = orderLines(ordersOf(ledger), PERP)[0]
    expect((await closeLine(gateway, scope, line.target)).ok).toBe(true)
    await settle()
    expect(live(ordersOf(ledger))).toHaveLength(0)
    expect((await closeLine(gateway, scope, { kind: 'position' })).ok).toBe(true)
    fake.feed(PERP, [rawPrint(t(3), 101, 9)])
    await settle()
    expect(gateway.positions(scope.accountId).filter((row) => row.qty !== '0')).toHaveLength(0)
  })
})

describe('从仓位线拖出止盈止损', () => {
  it('多头：拖到均价上方是止盈，下方是止损，各一张保护单', async () => {
    const { ledger, gateway, scope, settle } = await longOne()
    expect((await dropProtection(gateway, scope, '1', 100, 110)).ok).toBe(true)
    expect((await dropProtection(gateway, scope, '1', 100, 90)).ok).toBe(true)
    await settle()
    const orders = live(ordersOf(ledger))
    expect(orders.map((o) => [o.type, o.price ?? o.stopPrice, o.comment])).toEqual([
      ['limit', '110', '保护单：止盈'],
      ['stop', '90', '保护单：止损'],
    ])
    const lines = orderLines(orders, PERP)
    const tp = lines.find((line) => line.leg === 'takeProfit')!
    const sl = lines.find((line) => line.leg === 'stopLoss')!
    const position = { held: '1', last: 103 }
    expect(legMoveHint(tp, 102, lines, position)).toBe('要高于现价')
    expect(legMoveHint(sl, 103, lines, position)).toBe('要低于现价')
    expect(legMoveHint(sl, 102, lines, position)).toBeNull()
    expect(legMoveHint(tp, 102, lines, null)).toBeNull()
  })

  it('空头反过来：均价上方是止损，下方是止盈', async () => {
    const env = await tradeEnv()
    env.fake.feed(PERP, [rawPrint(t(1), 100, 9)])
    await env.settle()
    const scope = { accountId: env.account, instrument: PERP }
    await placeMarket(env.gateway, scope, 'sell', '2')
    env.fake.feed(PERP, [rawPrint(t(2), 100, 9)])
    await env.settle()
    await dropProtection(env.gateway, scope, '-2', 100, 110)
    await dropProtection(env.gateway, scope, '-2', 100, 90)
    await env.settle()
    const kinds = live(ordersOf(env.ledger)).map((o) => [o.type, o.price ?? o.stopPrice])
    expect(kinds).toEqual([
      ['stop', '110'],
      ['limit', '90'],
    ])
  })

  it('正好在均价上不设；锁着照样能设（保护单是减仓单，只许减仓的锁放行）', async () => {
    const { gateway, scope } = await longOne()
    expect(await dropProtection(gateway, scope, '1', 100, 100)).toMatchObject({ ok: false, code: 'invalid' })
    await gateway.setLocked(true)
    expect(await dropProtection(gateway, scope, '1', 100, 110)).toMatchObject({ ok: true })
    await gateway.setLocked(false)
  })
})

describe('把手拖出的止盈止损放下去网关收不收（legSideOk，跟网关 setProtection 的校验同一条）', () => {
  it('多头：止盈在最新价上方、止损在下方；空头反过来；没有最新价不判', () => {
    expect(legSideOk('2', 'takeProfit', 110, 105)).toBe(true)
    expect(legSideOk('2', 'takeProfit', 104, 105)).toBe(false)
    expect(legSideOk('2', 'stopLoss', 104, 105)).toBe(true)
    expect(legSideOk('2', 'stopLoss', 106, 105)).toBe(false)
    expect(legSideOk('-2', 'takeProfit', 104, 105)).toBe(true)
    expect(legSideOk('-2', 'stopLoss', 104, 105)).toBe(false)
    expect(legSideOk('2', 'takeProfit', 90, null)).toBe(true)
    expect(sideHint('takeProfit', '2')).toBe('要高于现价')
    expect(sideHint('takeProfit', '-2')).toBe('要低于现价')
  })
})
