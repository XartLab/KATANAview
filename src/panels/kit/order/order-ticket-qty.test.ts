// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec, parseDec } from '@katanaview/ledger'
import {
  contractsForPct,
  faceValueOf,
  fromContracts,
  orderContracts,
  pctOfAvailable,
  switchQty,
  switchUnit,
  toContracts,
  readQty,
  writeQty,
  unitFor,
  unitsOf,
  type QtyBasis,
  type QtyUnit,
} from './order-ticket-qty'

// 永续：一张合约 0.01 币、价 60000、杠杆 20、最小下单量 1 张
const perp: QtyBasis = { contractSize: '0.01', faceValue: '0.01', margin: true, price: '60000', leverage: 20 }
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
    const odd: QtyBasis = { ...perp, price: '60001' }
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
    const spot: QtyBasis = { contractSize: '1', faceValue: null, margin: false, price: '150', leverage: null }
    expect(contractsForPct(50, '1000', spot, '0.001')?.toFixed()).toBe('3.333')
  })

  it('缺可用额或缺价是 null；读数跟着数量走，可以落在档位之间', () => {
    expect(contractsForPct(50, null, perp, STEP)).toBeNull()
    expect(contractsForPct(50, '1000', { ...perp, price: null }, STEP)).toBeNull()
    // 8 张 = 4800 USDT 名义价值 = 240 保证金 = 可用 1000 的 24%
    expect(pctOfAvailable(dec('8'), '1000', perp)).toBeCloseTo(24, 6)
    expect(pctOfAvailable(dec('8'), '0', perp)).toBeNull()
  })

  it('数量空着时读数是 0%，滑块能从 0 拖起', () => {
    expect(pctOfAvailable(null, '1000', perp)).toBe(0)
    expect(pctOfAvailable(null, null, perp)).toBeNull()
  })

  it('永续的杠杆还没读到：滑块与按保证金的换算都不按 1 倍猜，是 null', () => {
    const unread: QtyBasis = { ...perp, leverage: null }
    expect(contractsForPct(50, '1000', unread, STEP)).toBeNull()
    expect(pctOfAvailable(dec('8'), '1000', unread)).toBeNull()
    expect(switchUnit('5', 'contract', 'margin', unread, STEP)).toBe('')
  })
})

describe('交易所永续的「张」要乘面值（#1757 审查）', () => {
  // OKX 永续：请求数量是基础币（contractSize 1），一张 0.01 币；写死 faceValue = 1 时「1 张」会发出 1 币，场所再除 ctVal 变成 100 张
  const okx: QtyBasis = { contractSize: '1', faceValue: '0.01', margin: true, price: '60000', leverage: 20 }

  it('输入 1 张，请求数量是 0.01 币', () => {
    expect(orderContracts('1', 'contract', okx, '0.01')?.toFixed()).toBe('0.01')
    expect(orderContracts('37', 'contract', okx, '0.01')?.toFixed()).toBe('0.37')
  })

  it('张 ↔ 币来回换：1 张 = 0.01 币，0.05 币 = 5 张', () => {
    expect(switchUnit('1', 'contract', 'base', okx, '0.01')).toBe('0.01')
    expect(switchUnit('0.05', 'base', 'contract', okx, '0.01')).toBe('5')
  })

  it('张的回显位数跟张的最小步长走：每张 1000 币、最小 0.1 张时，0.5 张不会被舍成 0 或 1', () => {
    const big: QtyBasis = { ...okx, faceValue: '1000' }
    // 请求数量是币，最小下单量 100 币 = 0.1 张
    expect(switchUnit('500', 'base', 'contract', big, '100')).toBe('0.5')
  })

  it('不知道面值就没有「张」可选，也换不了', () => {
    const unknown: QtyBasis = { ...okx, faceValue: null }
    expect(unitsOf(true, false)).not.toContain('contract')
    expect(unitsOf(true)).toContain('contract')
    expect(unitFor('contract', true, false)).toBe('base')
    expect(orderContracts('1', 'contract', unknown, '0.01')).toBeNull()
  })
})

describe('faceValueOf：下单面板「张」的面值来自品种目录的合约大小', () => {
  it('OKX 永续：乘数 1 × 每张 0.01 币 = 0.01，不再把小数乘数当 contract_multiplier（#1961）', () => {
    expect(faceValueOf({ contractMultiplier: 1, unitOfMeasureQty: 0.01 })).toBe('0.01')
    expect(faceValueOf({ contractMultiplier: 1, unitOfMeasureQty: 0.1 })).toBe('0.1')
  })

  it('目录没给合约大小（币安、现货）是 null，没有「张」可选，不按 1 猜', () => {
    expect(faceValueOf({})).toBeNull()
    expect(unitsOf(true, faceValueOf({}) !== null)).not.toContain('contract')
  })

  it('算出来的面值喂进换算：1 张 = 0.01 币', () => {
    const face = faceValueOf({ contractMultiplier: 1, unitOfMeasureQty: 0.01 })
    const okx: QtyBasis = { contractSize: '1', faceValue: face, margin: true, price: '60000', leverage: 20 }
    expect(orderContracts('1', 'contract', okx, '0.01')?.toFixed()).toBe('0.01')
  })
})

describe('按风险金额下单（止损决定数量，照 TradingView「SL enables quantity in risk」）', () => {
  // 100x 的永续，入场 1464.86、止损 1464.61：每币风险 0.25
  const eth: QtyBasis = {
    contractSize: '1',
    faceValue: '0.01',
    margin: true,
    price: '1464.86',
    leverage: 100,
    stopLoss: '1464.61',
  }

  it('风险 10 USDT → 40 币；打到止损正好亏 10', () => {
    expect(orderContracts('10', 'risk', eth, '0.01')?.toFixed()).toBe('40')
    expect(fromContracts(dec('40'), 'risk', eth)?.toFixed()).toBe('10')
  })

  it('空单的止损在上面也一样按距离算；缺止损、止损等于入场价时换不出', () => {
    expect(orderContracts('10', 'risk', { ...eth, stopLoss: '1465.11' }, '0.01')?.toFixed()).toBe('40')
    expect(orderContracts('10', 'risk', { ...eth, stopLoss: null }, '0.01')).toBeNull()
    expect(orderContracts('10', 'risk', { ...eth, stopLoss: '1464.86' }, '0.01')).toBeNull()
  })

  it('换成风险金额向上进两位，换回去不少一格；只有开了按风险才多这个单位', () => {
    expect(switchUnit('40', 'base', 'risk', eth, '0.01')).toBe('10')
    expect(switchUnit('10', 'risk', 'base', eth, '0.01')).toBe('40')
    expect(unitsOf(true)).not.toContain('risk')
    expect(unitsOf(true, true, true).at(-1)).toBe('risk')
    expect(unitFor('risk', true, true, false)).toBe('contract')
  })

  it('OKX 用户的「100x 下 10 USDT 保证金」：保证金单位折约 1000 USDT 名义（向下取整到最小下单量）', () => {
    expect(fromContracts(orderContracts('10', 'margin', eth, '0.0001')!, 'notional', eth)?.toFixed(2)).toBe('999.91')
  })
})

describe('数字和单位存成一个值（#3460）', () => {
  const two = writeQty(' 2 ', 'contract')

  it('永续填 2 张，换到现货单位成了币：当没填，要重新填', () => {
    expect(two).toBe('2 contract')
    expect(readQty(two, unitFor('contract', true))).toEqual({ typed: '2', refill: false })
    expect(readQty(two, unitFor('contract', false))).toEqual({ typed: '', refill: true })
  })

  it('只要单位跟填的时候不同就要重填：不知道一张折多少、关掉「止损决定数量」、单改了数量单位', () => {
    expect(readQty(two, unitFor('contract', true, false))).toEqual({ typed: '', refill: true })
    expect(readQty(writeQty('50', 'risk'), unitFor('risk', true, true, false))).toEqual({ typed: '', refill: true })
    for (const id of ['base', 'notional', 'margin', 'risk'] as const) expect(readQty(two, id).refill).toBe(true)
  })

  it('没填过不提示；没写单位的数不能信', () => {
    expect(writeQty('  ', 'base')).toBe('')
    expect(readQty('', 'base')).toEqual({ typed: '', refill: false })
    expect(readQty(undefined, 'base')).toEqual({ typed: '', refill: false })
    expect(readQty('2', 'contract')).toEqual({ typed: '', refill: true })
  })

  it('换单位时跟着换算；换算不出来、本来就要重填的，换完仍要重填', () => {
    const fine = switchQty('2 contract', 'contract', 'base', perp, STEP)
    expect(readQty(fine, 'base').refill).toBe(false)
    expect(readQty(fine, 'base').typed).not.toBe('')
    // 没开止损：算不出风险金额，不许变成「没填」去拿默认数量。
    for (const basis of [perp, { ...perp, price: null }])
      expect(readQty(switchQty('2 contract', 'contract', 'risk', basis, STEP), 'risk')).toEqual({
        typed: '',
        refill: true,
      })
    expect(readQty(switchQty('2 contract', 'base', 'notional', perp, STEP), 'notional').refill).toBe(true)
    expect(switchQty('', 'contract', 'base', perp, STEP)).toBe('')
  })
})

it('换单位后下单数量会变的不换算，要重填：0.0025 的风险进到 0.01，1 张会变 4 张', () => {
  const eth: QtyBasis = { contractSize: '1', faceValue: '0.01', margin: true, price: '1464.86', leverage: 100 }
  for (const stopLoss of ['1464.61', '1465.11']) {
    const basis = { ...eth, stopLoss }
    expect(readQty(switchQty('1 contract', 'contract', 'risk', basis, '0.01'), 'risk')).toEqual({
      typed: '',
      refill: true,
    })
    // 正好换得过去的照旧跟着换：4000 张 = 40 币 = 风险 10
    const even = readQty(switchQty('4000 contract', 'contract', 'risk', basis, '0.01'), 'risk')
    expect(even.refill).toBe(false)
    expect(orderContracts(even.typed, 'risk', basis, '0.01')?.toFixed()).toBe('40')
  }
})
