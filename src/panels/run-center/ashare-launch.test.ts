// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  amountShortfall,
  ashareDefaults,
  ashareInstrumentOf,
  ashareProperty,
  boardLot,
  buyCount,
  lotCost,
} from './ashare-launch'
import { engineInstrumentFor } from './run-center-model'

// A 股启动表单：单位是人民币，数量按一手；默认金额按这只票的一手和现价算，不沿用引擎给加密品种的 50 / 1000。

const NOW = Date.UTC(2026, 11, 28, 2)

describe('一手', () => {
  it('按品种的交易规则：主板 100 股一手，科创板 200 股起、每次加 1 股', () => {
    expect(boardLot(ashareInstrumentOf('600519.XSHG')!, NOW)).toMatchObject({ min: 100, step: 100 })
    expect(boardLot(ashareInstrumentOf('688981.XSHG')!, NOW)).toMatchObject({ min: 200, step: 1 })
  })

  it('不是沪深北的品种没有这条', () => {
    expect(ashareInstrumentOf('BTC-USDT-SWAP.OKX')).toBeNull()
  })
})

describe('单位与默认金额', () => {
  const lot = { min: 100, step: 100, limitPercent: 10 }

  it('引擎写的 USDT 在 A 股节点上是人民币，别的单位不动', () => {
    expect(ashareProperty({ title: '每期金额', unit: 'USDT' })).toEqual({ title: '每期金额', unit: 'CNY' })
    expect(ashareProperty({ title: '间隔', unit: '天' })).toEqual({ title: '间隔', unit: '天' })
  })

  it('一手要多少钱按现价算', () => {
    expect(lotCost(lot, 12.34)).toBe('1234')
    expect(lotCost(lot, null)).toBeNull()
    expect(lotCost(lot, 0)).toBeNull()
  })

  it('默认每期金额买得起涨停价上的一手（向上取整到百元），总投入照引擎两项默认值的比例', () => {
    const engine = { amount: { default: '50' }, capital: { default: '1000' } }
    expect(ashareDefaults(lot, 12.34, engine)).toEqual({ amount: '1400', capital: '28000' })
    expect(ashareDefaults(lot, 12.34, { ...engine, capital: { default: '200' } })?.capital).toBe('5600')
    expect(ashareDefaults(lot, null, engine)).toBeNull()
  })

  it('引擎把默认值声明成数值（number / integer 类型的参数）照样按比例填', () => {
    const engine = { amount: { default: 50 }, capital: { default: 1000 } }
    expect(ashareDefaults(lot, 12.34, engine)).toEqual({ amount: '1400', capital: '28000' })
  })

  it('引擎没给出两项默认值就不替人填总投入', () => {
    expect(ashareDefaults(lot, 12.34, { amount: { default: '50' } })).toEqual({ amount: '1400', capital: '' })
    expect(ashareDefaults(lot, 12.34, { amount: { default: '0' }, capital: { default: '1000' } })?.capital).toBe('')
  })

  it('约买几期后停按当前两格的值算', () => {
    expect(buyCount('1400', '28000')).toBe(20)
    expect(buyCount('1400', '5000')).toBe(3)
    expect(buyCount('', '5000')).toBeNull()
    expect(buyCount('1400', '1000')).toBeNull()
    expect(buyCount('abc', '1000')).toBeNull()
  })

  it('金额买不起一手要指出来；空着或还没有现价不判', () => {
    expect(amountShortfall('50', '1234')).toBe(true)
    expect(amountShortfall('1234', '1234')).toBe(false)
    expect(amountShortfall('', '1234')).toBe(false)
    expect(amountShortfall('50', null)).toBe(false)
  })
})

describe('图表品种带进表单', () => {
  it('A 股的图表品种和引擎品种同一种写法，直接认', () => {
    expect(engineInstrumentFor('600519.XSHG', ['600519.XSHG', '000001.XSHE'])).toBe('600519.XSHG')
    expect(engineInstrumentFor('600000.XSHG', ['600519.XSHG'])).toBeNull()
  })
})
