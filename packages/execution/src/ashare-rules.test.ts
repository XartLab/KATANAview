// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkAshareOrder } from './ashare-rules.ts'
import type { AshareContext } from './types.ts'

const main: AshareContext = {
  lot: { min: 100, step: 100, max: 1_000_000 },
  tickSize: '0.01',
  phase: 'continuous',
  settlement: 'T+1',
  limits: { up: '11', down: '9' },
  held: '500',
  sellable: '300',
}
const buy = (qty: string, price: string | null = '10') => ({ side: 'buy' as const, type: 'limit', qty, price })
const sell = (qty: string, price: string | null = '10') => ({ side: 'sell' as const, type: 'limit', qty, price })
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
    expect(ruleOf(checkAshareOrder({ side: 'buy', type: 'market', qty: '100', price: null }, main))).toBe('ashare.type')
  })
})
