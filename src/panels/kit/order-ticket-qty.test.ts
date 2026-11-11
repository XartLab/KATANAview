// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec, parseDec } from '@katanaview/ledger'
import {
  contractsForPct,
  fromContracts,
  orderContracts,
  pctOfAvailable,
  switchUnit,
  toContracts,
  unitFor,
  unitsOf,
  type QtyBasis,
  type QtyUnit,
} from './order-ticket-qty'

// 永续：一张合约 0.01 币、价 60000、杠杆 20、最小下单量 1 张
const perp: QtyBasis = { contractSize: '0.01', price: '60000', leverage: 20 }
const STEP = '1'
const UNITS: QtyUnit[] = ['contract', 'base', 'notional', 'margin']

describe('数量单位换算（#1044）', () => {
  it('四种单位对同一笔 5 张：币、名义价值、保证金', () => {
    const five = dec('5')
    expect(fromContracts(five, 'base', perp)?.toFixed()).toBe('0.05')
    expect(fromContracts(five, 'notional', perp)?.toFixed()).toBe('3000')
    expect(fromContracts(five, 'margin', perp)?.toFixed()).toBe('150')
  })

  it('张 ↔ 币 ↔ 名义价值 ↔ 保证金来回换，回到原单位时误差不超过一个最小下单量', () => {
    for (const from of UNITS) {
      for (const to of UNITS) {
        const typed = from === 'contract' ? '37' : from === 'base' ? '0.37' : from === 'notional' ? '2220' : '111'
        const there = switchUnit(typed, from, to, perp, STEP)
        const back = switchUnit(there, to, from, perp, STEP)
        const a = toContracts(parseDec(typed)!, from, perp)!
        const b = toContracts(parseDec(back)!, from, perp)!
        expect(a.minus(b).abs().lte(STEP), `${from} → ${to} → ${from}: ${typed} → ${there} → ${back}`).toBe(true)
      }
    }
  })

  it('切到保证金/名义价值再切回，张数不丢（价格不凑整也一样）', () => {
    const odd: QtyBasis = { contractSize: '0.01', price: '60001', leverage: 20 }
    for (const n of ['1', '5', '37']) {
      for (const via of ['margin', 'notional'] as const) {
        const there = switchUnit(n, 'contract', via, odd, STEP)
        // 提交时按金额单位向下取整成张，必须还是原来的张数
        expect(orderContracts(there, via, odd, STEP)?.toFixed(), `${n} 张 → ${via} ${there}`).toBe(n)
      }
    }
  })

  it('切单位真的换算：5 张换成保证金是 150，不是照抄 5', () => {
    expect(switchUnit('5', 'contract', 'margin', perp, STEP)).toBe('150')
    expect(switchUnit('150', 'margin', 'contract', perp, STEP)).toBe('5')
  })

  it('换算结果向下取整到最小下单量；张直接用，不取整（合不合法交给网关）', () => {
    // 100 USDT 名义价值 = 0.1667 张 → 不足 1 张，下不了
    expect(orderContracts('100', 'notional', perp, STEP)).toBeNull()
    // 3500 USDT = 5.83 张 → 5 张
    expect(orderContracts('3500', 'notional', perp, STEP)?.toFixed()).toBe('5')
    // 保证金 175 USDT × 20 = 3500 名义价值 → 同样 5 张
    expect(orderContracts('175', 'margin', perp, STEP)?.toFixed()).toBe('5')
    expect(orderContracts('2.5', 'contract', perp, STEP)?.toFixed()).toBe('2.5')
  })

  it('取整结果就是提交给网关的张数（小字显示的数）：币 0.057 → 5 张', () => {
    expect(orderContracts('0.057', 'base', perp, STEP)?.toFixed()).toBe('5')
  })

  it('缺价或缺杠杆时名义价值、保证金换不了（不猜）', () => {
    expect(toContracts(dec('100'), 'notional', { ...perp, price: null })).toBeNull()
    expect(toContracts(dec('100'), 'margin', { ...perp, leverage: null })).toBeNull()
    expect(switchUnit('5', 'contract', 'notional', { ...perp, price: null }, STEP)).toBe('')
  })

  it('现货只有币和名义价值；存着的单位在这个品种上用不了就回到第一个', () => {
    expect(unitsOf(false)).toEqual(['base', 'notional'])
    expect(unitsOf(true)).toEqual(['contract', 'base', 'notional', 'margin'])
    expect(unitFor('margin', false)).toBe('base')
    expect(unitFor('margin', true)).toBe('margin')
    expect(unitFor('junk', true)).toBe('contract')
  })
})

describe('百分比滑块', () => {
  it('永续：可用保证金 × 百分比 × 杠杆 ÷ 价 ÷ 面值，向下取整', () => {
    // 1000 × 50% × 20 = 10000 USDT 名义价值 = 16.67 张 → 16
    expect(contractsForPct(50, '1000', perp, STEP)?.toFixed()).toBe('16')
    expect(contractsForPct(0, '1000', perp, STEP)?.toFixed()).toBe('0')
    expect(contractsForPct(100, '1000', perp, STEP)?.toFixed()).toBe('33')
  })

  it('现货没有杠杆：可用余额 × 百分比 ÷ 价', () => {
    const spot: QtyBasis = { contractSize: '1', price: '150', leverage: null }
    expect(contractsForPct(50, '1000', spot, '0.001')?.toFixed()).toBe('3.333')
  })

  it('缺可用额或缺价是 null；读数跟着数量走，可以落在档位之间', () => {
    expect(contractsForPct(50, null, perp, STEP)).toBeNull()
    expect(contractsForPct(50, '1000', { ...perp, price: null }, STEP)).toBeNull()
    // 8 张 = 4800 USDT 名义价值 = 240 保证金 = 可用 1000 的 24%
    expect(pctOfAvailable(dec('8'), '1000', perp)).toBeCloseTo(24, 6)
    expect(pctOfAvailable(null, '1000', perp)).toBeNull()
    expect(pctOfAvailable(dec('8'), '0', perp)).toBeNull()
  })
})
