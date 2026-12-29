// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  formatAmount,
  formatAvgPrice,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  formatSignedMoney,
  formatSignedPercent,
  moneyPlaces,
  placesFor,
  qtyPlaces,
  signedQty,
  tickPlaces,
} from './format.ts'
import { dec } from './num.ts'
import { formatFeeAmount, reconcileNet } from './format.ts'
import { BTC_PERP } from './test-data.ts'
import type { InstrumentSpec } from './types.ts'

// 数字的写法（#336）：价格、均价、数量、金额、手续费各一条规则，期望值是手算的。

const spec = (extra: Partial<InstrumentSpec>): InstrumentSpec => ({
  ...BTC_PERP,
  allowShort: true,
  rev: 0,
  deletedAt: null,
  ...extra,
})

describe('价格：按品种精度写，带千分位', () => {
  it('补到精度，不够的补 0、多的四舍五入（五成双）', () => {
    expect(formatPrice('81703', 1)).toBe('81,703.0')
    expect(formatPrice('107135.699', 1)).toBe('107,135.7')
    expect(formatPrice('100.1', 3)).toBe('100.100')
    expect(formatPrice('0.125', 2)).toBe('0.12')
    expect(formatPrice('1234567.5', 0)).toBe('1,234,568')
  })

  it('不知道精度：最多 8 位、去掉多余的 0，仍带千分位', () => {
    expect(formatPrice('100.12345678', null)).toBe('100.12345678')
    expect(formatPrice('105091.98380762', null)).toBe('105,091.98380762')
    expect(formatPrice('1234.50000000001', null)).toBe('1,234.5')
  })
})

describe('均价：最多比价格多两位', () => {
  it('没有多出来的位数不补 0，价格的精度补满', () => {
    expect(formatAvgPrice('100.5', 2)).toBe('100.50')
    expect(formatAvgPrice('100.123456', 2)).toBe('100.1235')
    expect(formatAvgPrice('105091.98380762', 1)).toBe('105,091.984')
    expect(formatAvgPrice('105091.98380762', null)).toBe('105,091.98380762')
  })
})

describe('数量：按数量步长的位数写', () => {
  it('步长 0.001 写 3 位，整手的数就整，带千分位', () => {
    expect(formatQty('0.1', 3)).toBe('0.100')
    expect(formatQty('0.03715228', 3)).toBe('0.037')
    expect(formatQty('1234.5', 3)).toBe('1,234.500')
    expect(formatQty('1500', 0)).toBe('1,500')
  })

  it('不知道步长：最多 8 位、去掉多余的 0', () => {
    expect(formatQty('0.03715228', null)).toBe('0.03715228')
    expect(formatQty('1234.50000000001', null)).toBe('1,234.5')
  })

  it('带符号的数量：+ 与真正的减号', () => {
    expect(signedQty('-4571.1', 1)).toBe('−4,571.1')
    expect(signedQty('0.02', 3)).toBe('+0.020')
  })
})

describe('金额：按计价币种的位数写', () => {
  it('法币取 ISO 4217 的小数位（Intl），稳定币 2 位，别的币最多 8 位', () => {
    expect(formatMoneyAmount('1234.567', 'USDT')).toBe('1,234.57')
    expect(formatMoneyAmount('1234.567', 'JPY')).toBe('1,235')
    expect(formatMoneyAmount('1234.5678', 'BHD')).toBe('1,234.568')
    expect(formatMoneyAmount('1234.567', 'usdc')).toBe('1,234.57')
    expect(moneyPlaces('EUR')).toBe(2)
    expect(moneyPlaces('BTC')).toBeNull()
    expect(formatMoneyAmount('0.123456789', 'BTC')).toBe('0.12345679')
    expect(formatMoneyAmount('105091.98380762', 'USDT')).toBe('105,091.98')
  })

  it('手续费不截位：小额手续费按币种位数会写成 0.00', () => {
    expect(formatMoneyAmount('0.0012', 'USDT')).toBe('0.00')
    expect(formatAmount('0.0012')).toBe('0.0012')
    expect(formatAmount('0.123456789')).toBe('0.12345679')
  })

  it('带号的金额：零与写出来是零的不带号', () => {
    expect(formatSignedMoney('52.23960783', 'USDT')).toBe('+52.24')
    expect(formatSignedMoney('-3', 'USDT')).toBe('−3.00')
    expect(formatSignedMoney('0', 'USDT')).toBe('0.00')
    expect(formatSignedMoney('-0.001', 'USDT')).toBe('0.00')
    expect(formatSignedMoney('1234.6', 'JPY')).toBe('+1,235')
  })
})

describe('带号的百分数', () => {
  it('两位小数，正号、真正的减号；零不带号', () => {
    expect(formatSignedPercent(dec('2.5'))).toBe('+2.50%')
    expect(formatSignedPercent(dec('-1'))).toBe('−1.00%')
    expect(formatSignedPercent(dec('0'))).toBe('0.00%')
    expect(formatSignedPercent(dec('0.005'))).toBe('+0.00%')
    expect(formatSignedPercent(dec('1234.567'))).toBe('+1,234.57%')
  })
})

describe('从品种规格取位数', () => {
  it('最小价位与数量步长的小数位；"0" 与没有规格是不知道', () => {
    expect(tickPlaces(spec({ tickSize: '0.01' }))).toBe(2)
    expect(tickPlaces(spec({ tickSize: '5' }))).toBe(0)
    expect(tickPlaces(spec({ tickSize: '0' }))).toBeNull()
    expect(tickPlaces(undefined)).toBeNull()
    expect(qtyPlaces(spec({ qtyStep: '0.001' }))).toBe(3)
    expect(qtyPlaces(spec({ qtyStep: '100' }))).toBe(0)
    expect(qtyPlaces(spec({ qtyStep: '0' }))).toBeNull()
    // 加密品种不补零：0.1 BTC 不写成 0.10000 BTC
    expect(qtyPlaces(spec({ kind: 'linear', qtyStep: '0.00001' }))).toBeNull()
  })

  it('价格精度：品种目录的优先，没有取最小价位；数量只看台账的步长', () => {
    const s = spec({ tickSize: '0.1', qtyStep: '0.001' })
    expect(placesFor(s)).toEqual({ price: 1, qty: 3 })
    expect(placesFor(s, 2)).toEqual({ price: 2, qty: 3 })
    expect(placesFor(undefined, 2)).toEqual({ price: 2, qty: null })
  })
})

describe('手续费金额：2 位小数，小于 0.01 的给 4 位有效数字', () => {
  it('不拖一长串小数，也不把小额写成 0.00', () => {
    expect(formatFeeAmount('148.40524188')).toBe('148.41')
    expect(formatFeeAmount('1234567.891')).toBe('1,234,567.89')
    expect(formatFeeAmount('0.0024150')).toBe('0.002415')
    expect(formatFeeAmount('0.00494441')).toBe('0.004944')
    expect(formatFeeAmount('0.5')).toBe('0.50')
    expect(formatFeeAmount('0')).toBe('0')
  })
})

describe('毛盈亏 − 手续费 = 净盈亏：显示的位数上也对得上', () => {
  it('取整后对得上就不提示', () => {
    expect(reconcileNet('13.52', '0.9782215', '12.5417785', 'USDT')).toBeNull()
  })
  it('取整后差 0.01：以净盈亏为准，返回显示出来的三个数和差', () => {
    expect(reconcileNet('10.004', '0.006', '9.998', 'USDT')).toEqual({
      gross: '10.00',
      fee: '0.006',
      net: '10.00',
      diff: '0.01',
    })
  })
})
