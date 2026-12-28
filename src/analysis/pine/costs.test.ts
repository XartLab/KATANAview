// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { pineCosts, pineFixedFee, withPineCosts } from './costs'
import { declarationArguments, topLevelArguments } from './declaration'

describe('读脚本写的成本', () => {
  it.each([
    ['strategy("a")', null, null],
    ['strategy("a", commission_value = 0.05)', 0.05, null],
    ['strategy("a", commission_type=strategy.commission.percent, commission_value=0)', 0, null],
    ['strategy("a", commission_type = strategy.commission.cash_per_order, commission_value = 2)', 'own', null],
    ['strategy("a", commission_value = fee, slippage = 3)', 'own', 3],
    ['strategy("a, slippage = 9", overlay = true) // commission_value = 1', null, null],
    [
      '//@version=6\nstrategy("甲", "b", true, format.price, 2, scale.right, 0, false, false, 0, 0, strategy.cash, 10, 1000, "USD", 4, strategy.commission.percent, 0.1)',
      0.1,
      4,
    ],
  ])('%s', (source, commission, slippage) => {
    expect(pineCosts(source)).toEqual({ commission, slippage })
  })
})

describe('换成别的数', () => {
  const read = (source: string) => {
    const range = { start: source.indexOf('(') + 1, end: source.lastIndexOf(')') }
    return topLevelArguments(source, range).map(({ name, value }) => (name ? `${name}=${value}` : value))
  }

  it('没写的补在最后，写了的原地换，别的一个字不动', () => {
    expect(withPineCosts('strategy("a")\nx = 1', { commission: 0.05 })).toBe(
      'strategy("a", commission_type = strategy.commission.percent, commission_value = 0.05)\nx = 1',
    )
    expect(
      withPineCosts('strategy("a", commission_value = fee * 2, overlay = true)', { commission: 0, slippage: 2 }),
    ).toBe(
      'strategy("a", commission_value = 0, overlay = true, commission_type = strategy.commission.percent, slippage = 2)',
    )
  })

  it('多行、末尾逗号、注释里的逗号和括号', () => {
    const source = 'strategy(\n  "a, (b", // 说明, )\n  pyramiding = math.max(1, 2),\n)\nplot(close)'
    const next = withPineCosts(source, { slippage: 1 })
    expect(declarationArguments(next)).toContain('slippage = 1')
    expect(read(next.slice(0, next.indexOf('\nplot')))).toEqual(['"a, (b"', 'pyramiding=math.max(1, 2)', 'slippage=1'])
    expect(next.split('\n')).toHaveLength(source.split('\n').length)
  })

  it('没给就原样交回；不是策略声明也原样', () => {
    expect(withPineCosts('strategy("a")', {})).toBe('strategy("a")')
    expect(withPineCosts('plot(close)', { commission: 1 })).toBe('plot(close)')
  })
})

it('脚本写死的固定佣金读得出按张还是按单，按比例和变量读不出', () => {
  const script = (type: string, value: string) =>
    `//@version=6\nstrategy("A", commission_type=strategy.commission.${type}, commission_value=${value})`
  expect(pineFixedFee(script('cash_per_contract', '1'))).toEqual({ mode: 'cash_per_contract', amount: 1 })
  expect(pineFixedFee(script('cash_per_order', '4'))).toEqual({ mode: 'cash_per_order', amount: 4 })
  expect(pineFixedFee(script('percent', '0.1'))).toBeNull()
  expect(pineFixedFee(script('cash_per_order', 'fee'))).toBeNull()
})
