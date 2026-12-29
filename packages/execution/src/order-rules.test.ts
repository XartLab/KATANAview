// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account, InstrumentSpec } from '@katanaview/ledger'
import { createOrderRules, type OrderFields } from './order-rules.ts'
import type { AshareContext } from './types.ts'

const main: AshareContext = {
  lot: { min: 100, step: 100, max: 1_000_000 },
  tickSize: '0.01',
  phase: 'continuous',
  settlement: 'T+1',
  limits: { up: '11', down: '9' },
  held: '500',
  reserved: '0',
  sellable: '300',
}
const account: Account = {
  id: 'paper',
  name: '模拟',
  source: 'paper',
  currency: 'CNY',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt: null,
  createdAt: 0,
  rev: 1,
  deletedAt: null,
}
const spec: InstrumentSpec = {
  ref: 'A1.XSHG',
  kind: 'stock',
  base: 'A1',
  quote: 'CNY',
  tickSize: '0.01',
  contractSize: '1',
  qtyStep: '0',
  allowShort: false,
  rev: 1,
  deletedAt: null,
}
const rules = createOrderRules({
  specOf: () => spec,
  reduceRoom: () => null,
  ordersOf: () => [],
  netQty: () => main.held,
  isLiveOrder: () => true,
  amendedQty: () => undefined,
})
const situation = (context: AshareContext) => ({
  account,
  spec,
  target: { ashare: () => ({ ok: true as const, context }) },
})
const buy = (qty: string, price: string | null = '10'): OrderFields => ({
  instrument: spec.ref,
  side: 'buy',
  type: 'limit',
  qty,
  price,
  stopPrice: null,
})
const sell = (qty: string, price: string | null = '10'): OrderFields => ({ ...buy(qty, price), side: 'sell' })
function checkAshareOrder(order: OrderFields, context: AshareContext) {
  const result = rules.submit('place', situation(context), order)
  return result.ok ? { ok: true as const } : result
}
const ruleOf = (verdict: ReturnType<typeof checkAshareOrder>) => (verdict.ok ? 'ok' : verdict.rule)

describe('A 股下单规则', () => {
  it('挂卖占用改变零头，今日买入只限制可卖上限', () => {
    const context = { ...main, held: '350', sellable: '50' }
    expect(ruleOf(checkAshareOrder(sell('150'), context))).toBe('ashare.t1')
    expect(ruleOf(checkAshareOrder(sell('50'), context))).toBe('ok')
    expect(ruleOf(checkAshareOrder(sell('50'), { ...context, reserved: '50', sellable: '300' }))).toBe('ashare.lot')
  })
  it('合规的买单与卖单放行', () => {
    expect(checkAshareOrder(buy('100'), main)).toEqual({ ok: true })
    expect(checkAshareOrder(buy('300', '11'), main)).toEqual({ ok: true })
    expect(checkAshareOrder(sell('300', '9'), main)).toEqual({ ok: true })
  })

  it('买入不是 100 股的整数倍被拒', () => {
    for (const qty of ['1', '99', '150', '250']) expect(ruleOf(checkAshareOrder(buy(qty), main))).toBe('ashare.lot')
  })

  it('科创板 200 股起、之后 1 股递增', () => {
    const star = { ...main, lot: { min: 200, step: 1, max: 100_000 } }
    expect(ruleOf(checkAshareOrder(buy('100'), star))).toBe('ashare.lot')
    expect(checkAshareOrder(buy('201'), star)).toEqual({ ok: true })
    expect(ruleOf(checkAshareOrder(buy('100001'), star))).toBe('ashare.lot')
  })

  it('卖出余额不足一手时可以一次全部卖出，其余零股不行', () => {
    const odd = { ...main, held: '60', sellable: '60' }
    expect(checkAshareOrder(sell('60'), odd)).toEqual({ ok: true })
    expect(ruleOf(checkAshareOrder(sell('50'), odd))).toBe('ashare.lot')
    expect(ruleOf(checkAshareOrder(buy('60'), odd))).toBe('ashare.lot')
  })

  it.each([
    [100, 100, '350', '120', 'ashare.lot'],
    [200, 1, '350', '150', 'ashare.lot'],
    [200, 1, '350', '201', 'ok'],
    [100, 1, '150', '50', 'ashare.lot'],
  ] as const)('起始 %i 步长 %i 持仓 %s 卖 %s 得到 %s', (min, step, held, qty, expected) => {
    expect(ruleOf(checkAshareOrder(sell(qty), { ...main, lot: { min, step }, held }))).toBe(expected)
  })

  it.each(['100', '200', '300'])('跨日原价低于跌停，200 股改成 %s 只拦加量', (qty) => {
    const old = { ...buy('200', '8.9'), id: '1', tif: 'GTC', filledQty: '0' }
    const result = rules.amend('amend', situation(main), old, { qty })
    expect(result.ok ? 'ok' : result.rule).toBe(qty === '300' ? 'ashare.limitDown' : 'ok')
  })

  it('价格超过涨停或低于跌停被拒，刚好在线上放行', () => {
    expect(ruleOf(checkAshareOrder(buy('100', '11.01'), main))).toBe('ashare.limitUp')
    expect(ruleOf(checkAshareOrder(sell('100', '8.99'), main))).toBe('ashare.limitDown')
    expect(checkAshareOrder(buy('100', '9'), main)).toEqual({ ok: true })
  })

  it('价格不是最小价位的整数倍被拒', () => {
    expect(ruleOf(checkAshareOrder(buy('100', '10.005'), main))).toBe('ashare.tick')
  })

  it('T+1：卖出超过可用数量被拒，说明可卖数量', () => {
    const verdict = checkAshareOrder(sell('400'), main)
    expect(ruleOf(verdict)).toBe('ashare.t1')
    expect(verdict.ok ? '' : verdict.message.values).toMatchObject({ sellable: '300', held: '500' })
    expect(checkAshareOrder(sell('400'), { ...main, settlement: 'T+0' })).toEqual({ ok: true })
  })

  it('不收单的时段被拒：午休、盘后固定价格交易、休市；集合竞价放行', () => {
    for (const phase of ['break', 'after_hours', 'closed'] as const)
      expect(ruleOf(checkAshareOrder(buy('100'), { ...main, phase }))).toBe('ashare.session')
    for (const phase of ['open_auction', 'close_auction'] as const)
      expect(checkAshareOrder(buy('100'), { ...main, phase })).toEqual({ ok: true })
  })

  it('只收限价单', () => {
    expect(ruleOf(checkAshareOrder({ ...buy('100', null), type: 'market' }, main))).toBe('ashare.type')
  })

  it('只减量不重查原来挂的越界价，零股只改价不重查手数', () => {
    const old = { ...sell('300', '12'), id: '1', tif: 'DAY', filledQty: '0' }
    const scarce = situation({ ...main, sellable: '0' })
    expect(rules.amend('amend', scarce, old, { price: '10' }).ok).toBe(true)
    expect(rules.amend('amend', scarce, old, { qty: '200', price: '12.00' }).ok).toBe(true)
    expect(rules.amend('amend', scarce, old, { qty: '400', price: '10' })).toMatchObject({
      ok: false,
      rule: 'ashare.t1',
    })
    expect(rules.amend('amend', scarce, old, { qty: '200', price: '11.5' })).toMatchObject({
      ok: false,
      rule: 'ashare.limitUp',
    })
    expect(rules.amend('amend', situation(main), { ...old, qty: '50' }, { price: '10' }).ok).toBe(true)
  })

  it('系统保护按成交量挂上、补量和缩量，用户填同样的零股数量要查手数', () => {
    const context = situation({ ...main, held: '350' })
    const stop: OrderFields = { ...sell('30', null), type: 'stop', stopPrice: '9.5' }
    expect(rules.submit('protection', context, stop).ok).toBe(true)
    const old = { ...stop, id: 'stop', tif: 'GTC', filledQty: '0' }
    for (const qty of ['130', '20']) {
      expect(rules.amend('protection', context, old, { qty }).ok).toBe(true)
      expect(rules.amend('level', context, old, { qty })).toMatchObject({ ok: false, rule: 'ashare.lot' })
    }
  })

  it.each(['place', 'protection', 'level'] as const)('%s 新挂和改止损限价只对申报价查涨跌停', (when) => {
    const context = situation({ ...main, localOrders: true })
    const stop = { ...sell('100', '9.1'), type: 'stop_limit' as const, stopPrice: '8.8' }
    const old = { ...stop, id: 's', tif: 'GTC', filledQty: '0' }
    const amend = when === 'place' ? 'amend' : when
    expect(rules.submit(when, context, stop).ok).toBe(true)
    expect(rules.amend(amend, context, old, { stopPrice: '8.5' }).ok).toBe(true)
    expect(rules.submit(when, context, { ...stop, stopPrice: '8.801' }).ok).toBe(false)
    expect(rules.amend(amend, context, old, { stopPrice: '8.801' }).ok).toBe(false)
    expect(rules.submit(when, context, { ...stop, price: '8.9' })).toMatchObject({ rule: 'ashare.limitDown' })
    expect(rules.amend(amend, context, old, { price: '8.9' })).toMatchObject({ rule: 'ashare.limitDown' })
    expect(rules.submit(when, context, sell('100', '11.1'))).toMatchObject({ rule: 'ashare.limitUp' })
  })

  it('保护单免时段和可卖限制，触发价仍要对齐最小价位', () => {
    const context = { ...main, phase: 'break' as const, sellable: '0' }
    const stop: OrderFields = { ...sell('100', null), type: 'stop', stopPrice: '8.5' }
    expect(rules.submit('protection', situation(context), stop).ok).toBe(true)
    expect(rules.submit('protection', situation(context), { ...stop, stopPrice: '8.501' })).toMatchObject({
      ok: false,
      code: 'invalid',
    })
  })

  it('场所先拒时保留场所原因，A 股规则先于通用持仓检查', () => {
    const context = situation(main)
    const failure = { ok: false as const, code: 'venue' as const, message: { id: 'test.off', message: '场所未连接' } }
    const target = { ...context.target, validate: () => failure }
    expect(rules.submit('place', { ...context, target }, sell('600'))).toEqual(failure)
    expect(rules.submit('place', context, sell('600'))).toMatchObject({ ok: false, rule: 'ashare.t1' })
  })
})
