// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import {
  accountMargin,
  afterFill,
  bracketFor,
  initialMarginOf,
  liquidationPriceOf,
  maintenanceMarginOf,
  notionalOf,
  orderReserveOf,
  type MarginInstrumentIn,
} from './margin.ts'
import type { MaintenanceBracket } from './margin-rules.ts'

// 永续合约保证金计算的单测（决策记录 0026）。每个数都是手算的，算式写在用例里；强平价另有一条用币安帮助中心的官方算例核对
// （两个仓位都对上到 0.01），默认档位与挂单冻结规则仍是待核对项，见 margin-rules.ts。

const to = (value: string | null, places: number) => (value === null ? null : dec(value).toFixed(places))

const ONE_TIER: MaintenanceBracket[] = [{ upTo: null, rate: '0.004', cum: '0' }]
// 三档，速算额让分界处连续：50,000 处 0.004×50,000 = 0.005×50,000 − 50 = 200；250,000 处 0.005×250,000 − 50 = 0.01×250,000 − 1,300 = 1,200
const THREE_TIERS: MaintenanceBracket[] = [
  { upTo: '50000', rate: '0.004', cum: '0' },
  { upTo: '250000', rate: '0.005', cum: '50' },
  { upTo: null, rate: '0.01', cum: '1300' },
]

describe('名义价值与初始保证金', () => {
  it('名义价值 = |数量| × 价格 × 乘数；初始保证金 = 名义价值 ÷ 杠杆', () => {
    // 1.5 × 60,000 × 1 = 90,000；空头取绝对值；乘数 0.01 时 200 × 3,000 × 0.01 = 6,000
    expect(notionalOf('1.5', '60000', '1')).toBe('90000')
    expect(notionalOf('-1.5', '60000', '1')).toBe('90000')
    expect(notionalOf('200', '3000', '0.01')).toBe('6000')
    // 90,000 ÷ 20 = 4,500；60,000 ÷ 3 = 20,000（不整除时保留 18 位小数，不用浮点）
    expect(initialMarginOf('90000', 20)).toBe('4500')
    expect(initialMarginOf('60000', 3)).toBe('20000')
    expect(initialMarginOf('100', 3)).toBe('33.333333333333333333')
  })

  it('不用浮点：0.1 + 0.2 这类数照样精确', () => {
    expect(notionalOf('0.3', '0.1', '1')).toBe('0.03')
    expect(initialMarginOf(notionalOf('3', '0.1', '1'), 10)).toBe('0.03')
  })
})

describe('维持保证金：按名义价值分档', () => {
  it('档位：不超过 upTo 的第一档；最后一档不封顶', () => {
    expect(bracketFor(THREE_TIERS, '10').rate).toBe('0.004')
    expect(bracketFor(THREE_TIERS, '50000').rate).toBe('0.004')
    expect(bracketFor(THREE_TIERS, '50000.01').rate).toBe('0.005')
    expect(bracketFor(THREE_TIERS, '1000000').rate).toBe('0.01')
  })

  it('维持保证金 = 名义价值 × 率 − 速算额，在分界处连续', () => {
    // 50,000：0.004 × 50,000 = 200，两档给同一个数
    expect(maintenanceMarginOf('50000', THREE_TIERS[0])).toBe('200')
    expect(maintenanceMarginOf('50000', THREE_TIERS[1])).toBe('200')
    // 100,000：0.005 × 100,000 − 50 = 450
    expect(maintenanceMarginOf('100000', bracketFor(THREE_TIERS, '100000'))).toBe('450')
    // 300,000：0.01 × 300,000 − 1,300 = 1,700
    expect(maintenanceMarginOf('300000', bracketFor(THREE_TIERS, '300000'))).toBe('1700')
  })

  it('不会算出负数', () => {
    expect(maintenanceMarginOf('100', { rate: '0.004', cum: '5' })).toBe('0')
  })
})

describe('预估强平价（线性合约，不含手续费与资金费）', () => {
  const base = { contractSize: '1', rate: '0.004', cum: '0', otherMaintenance: '0' }

  it('逐仓多头：1 个 @60,000，10 倍（保证金 6,000）', () => {
    // 令 6,000 + (P − 60,000) = 0.004·P  →  P = 54,000 / 0.996 = 54,216.87
    // 验算：P 处亏 60,000 − 54,216.87 = 5,783.13，剩 216.87 = 维持保证金 0.004 × 54,216.87 = 216.87
    expect(to(liquidationPriceOf({ ...base, qty: '1', entry: '60000', funds: '6000' }), 2)).toBe('54216.87')
  })

  it('逐仓空头：2 个 @3,000，5 倍（保证金 2 × 3,000 ÷ 5 = 1,200），维持保证金率 1%', () => {
    // 令 1,200 − 2·(P − 3,000) = 0.01 × 2 × P  →  P = (1,200 + 6,000) / (2 × 1.01) = 7,200 / 2.02 = 3,564.36
    // 验算：P 处亏 2 × 564.36 = 1,128.71，剩 71.29 = 维持保证金 0.01 × 2 × 3,564.36 = 71.29
    expect(to(liquidationPriceOf({ ...base, rate: '0.01', qty: '-2', entry: '3000', funds: '1200' }), 2)).toBe(
      '3564.36',
    )
  })

  it('全仓多头：钱包 10,000，1 个 @60,000，没有别的仓位', () => {
    // 令 10,000 + (P − 60,000) = 0.004·P  →  P = 50,000 / 0.996 = 50,200.80
    expect(to(liquidationPriceOf({ ...base, qty: '1', entry: '60000', funds: '10000' }), 2)).toBe('50200.80')
  })

  it('全仓多头，别的全仓仓位浮亏 500、维持保证金 200：能动用的资金 9,500，要多留 200', () => {
    // P = (60,000 + 200 − 9,500) / 0.996 = 50,700 / 0.996 = 50,903.61
    expect(
      to(liquidationPriceOf({ ...base, qty: '1', entry: '60000', funds: '9500', otherMaintenance: '200' }), 2),
    ).toBe('50903.61')
  })

  it('币安官方算例（单向仓位、全仓，两个仓位互为「其他合约」）', () => {
    // 出处：币安帮助中心「How to Calculate Liquidation Price of USDⓈ-M Futures Contracts」，2026-10-18 读取：
    // https://www.binance.com/en/support/faq/detail/b3c689c1f50a44cabb3a84e663b81d93
    // WB = 1,535,443.01。ETHUSDT 多 3,683.979 @1,456.84，率 10%、cum 135,365，其他合约 TMM1 = 71,200.81144、UPNL1 = −56,354.57
    // → 官方强平价 1,153.26；BTCUSDT 多 109.488 @32,481.98，率 2.5%、cum 16,300，TMM1 = 356,512.508、UPNL1 = −448,192.89 → 26,316.89。
    // 这里的 funds（X）= WB + UPNL1，otherMaintenance（M）= TMM1。
    const eth = liquidationPriceOf({
      contractSize: '1',
      qty: '3683.979',
      entry: '1456.84',
      rate: '0.10',
      cum: '135365',
      funds: dec('1535443.01').plus(dec('-56354.57')).toString(),
      otherMaintenance: '71200.81144',
    })
    const btc = liquidationPriceOf({
      contractSize: '1',
      qty: '109.488',
      entry: '32481.98',
      rate: '0.025',
      cum: '16300',
      funds: dec('1535443.01').plus(dec('-448192.89')).toString(),
      otherMaintenance: '356512.508',
    })
    expect(to(eth, 2)).toBe('1153.26')
    expect(to(btc, 2)).toBe('26316.89')
  })

  it('设计稿样稿的例子：钱包 20,000，合并后 2 个 @105,144.55，率 0.4%，全仓', () => {
    // P = (2 × 105,144.55 − 20,000) / (2 × 0.996) = 190,289.1 / 1.992 = 95,526.6566…，样稿写到 0.1 位：95,526.7
    const price = liquidationPriceOf({ ...base, qty: '2', entry: '105144.55', funds: '20000' })
    expect(to(price, 1)).toBe('95526.7')
    expect(to(price, 4)).toBe('95526.6566')
  })

  it('用速算额：多头 P = (60,000 − 50 − 6,000) / 0.995 = 53,950 / 0.995 = 54,221.11（比 cum 为 0 时的 54,216.87 高一点）', () => {
    expect(
      to(liquidationPriceOf({ ...base, rate: '0.005', cum: '50', qty: '1', entry: '60000', funds: '6000' }), 2),
    ).toBe('54221.11')
  })

  it('合约乘数：200 张 × 0.01 = 2 个标的，结果同 2 个 @3,000', () => {
    // 全仓，钱包 1,000：P = (2 × 3,000 − 1,000) / (2 × 0.996) = 5,000 / 1.992 = 2,510.04
    expect(to(liquidationPriceOf({ ...base, contractSize: '0.01', qty: '200', entry: '3000', funds: '1000' }), 2)).toBe(
      '2510.04',
    )
  })

  it('钱包够大、价格走不到零下：多头没有强平价（null）', () => {
    // (100 − 1,000) / 0.996 < 0
    expect(liquidationPriceOf({ ...base, qty: '1', entry: '100', funds: '1000' })).toBeNull()
  })

  it('没有仓位没有强平价', () => {
    expect(liquidationPriceOf({ ...base, qty: '0', entry: '100', funds: '1000' })).toBeNull()
  })
})

const inst = (patch: Partial<MarginInstrumentIn> = {}): MarginInstrumentIn => ({
  ref: 'BTC@t',
  contractSize: '1',
  mode: 'cross',
  leverage: 20,
  brackets: ONE_TIER,
  mark: '105724.8',
  ...patch,
})
const book = (...list: MarginInstrumentIn[]) => new Map(list.map((item) => [item.ref, item]))

describe('账户的保证金与可用保证金', () => {
  it('设计稿样稿的口径：钱包 20,000，多 1 @105,789.1、20 倍全仓、最新价 105,724.8', () => {
    const out = accountMargin({
      balance: '20000',
      instruments: book(inst()),
      positions: [{ ref: 'BTC@t', qty: '1', entry: '105789.1' }],
      orders: [],
    })
    // 占用保证金 105,789.1 ÷ 20 = 5,289.455；浮动盈亏 105,724.8 − 105,789.1 = −64.3
    // 可用 = 20,000 − 64.3 − 5,289.455 = 14,646.245（样稿四舍五入写 14,646.24）
    expect(out).toMatchObject({
      crossMargin: '5289.455',
      isolatedMargin: '0',
      reserved: '0',
      available: '14646.245',
      equity: '19935.7',
      missingPrice: [],
    })
    expect(out.positions[0]).toMatchObject({
      notional: '105724.8',
      initialMargin: '5289.455',
      // 维持保证金 105,724.8 × 0.004 = 422.8992
      maintenanceMargin: '422.8992',
      unrealized: '-64.3',
    })
  })

  it('逐仓：保证金开仓时押好，浮动盈亏不算进可用保证金', () => {
    const out = accountMargin({
      balance: '20000',
      instruments: book(inst({ mode: 'isolated' })),
      positions: [{ ref: 'BTC@t', qty: '1', entry: '105789.1' }],
      orders: [],
    })
    // 可用 = 20,000 − 5,289.455 = 14,710.545（浮亏 −64.3 在逐仓保证金里消化，不拿账户的钱）
    expect(out).toMatchObject({ crossMargin: '0', isolatedMargin: '5289.455', available: '14710.545' })
    // 逐仓强平价：保证金 5,289.455，P = (105,789.1 − 5,289.455) / 0.996 = 100,499.645 / 0.996 = 100,903.26
    expect(to(out.positions[0].liquidationPrice, 2)).toBe('100903.26')
  })

  it('全仓强平价和逐仓分开算：同一仓位，全仓用整个钱包，所以更远', () => {
    const args = {
      balance: '20000',
      positions: [{ ref: 'BTC@t', qty: '1', entry: '105789.1' }],
      orders: [],
    }
    const cross = accountMargin({ ...args, instruments: book(inst()) })
    const isolated = accountMargin({ ...args, instruments: book(inst({ mode: 'isolated' })) })
    // 全仓 P = (105,789.1 − 20,000) / 0.996 = 85,789.1 / 0.996 = 86,133.63
    expect(to(cross.positions[0].liquidationPrice, 2)).toBe('86133.63')
    expect(dec(cross.positions[0].liquidationPrice!).lt(dec(isolated.positions[0].liquidationPrice!))).toBe(true)
  })

  it('两个全仓仓位互相占用：BTC 的强平价要扣掉 ETH 的浮亏和维持保证金', () => {
    const eth = inst({ ref: 'ETH@t', leverage: 10, mark: '2950' })
    const out = accountMargin({
      balance: '10000',
      instruments: book(inst({ mark: '60000' }), eth),
      positions: [
        { ref: 'BTC@t', qty: '1', entry: '60000' },
        { ref: 'ETH@t', qty: '10', entry: '3000' },
      ],
      orders: [],
    })
    // ETH：浮亏 10 × (2,950 − 3,000) = −500，名义价值 29,500，维持保证金 0.004 × 29,500 = 118
    // BTC：X = 10,000 − 0（无逐仓）+ (−500) = 9,500，M = 118 → P = (60,000 + 118 − 9,500) / 0.996 = 50,618 / 0.996 = 50,821.29
    const btc = out.positions.find((row) => row.ref === 'BTC@t')!
    expect(btc.liquidationPrice && to(btc.liquidationPrice, 2)).toBe('50821.29')
    // 可用 = 10,000 − 500（ETH 浮亏）− 3,000（BTC 60,000 ÷ 20）− 3,000（ETH 30,000 ÷ 10）= 3,500
    expect(out.available).toBe('3500')
  })

  it('一个全仓一个逐仓：逐仓押的保证金从全仓的钱里先拿走', () => {
    const eth = inst({ ref: 'ETH@t', mode: 'isolated', leverage: 10, mark: '3000' })
    const out = accountMargin({
      balance: '10000',
      instruments: book(inst({ mark: '60000' }), eth),
      positions: [
        { ref: 'BTC@t', qty: '1', entry: '60000' },
        { ref: 'ETH@t', qty: '10', entry: '3000' },
      ],
      orders: [],
    })
    // BTC 全仓：X = 10,000 − 逐仓保证金 3,000 = 7,000 → P = (60,000 − 7,000) / 0.996 = 53,212.85
    const btc = out.positions.find((row) => row.ref === 'BTC@t')!
    expect(to(btc.liquidationPrice, 2)).toBe('53212.85')
    expect(out).toMatchObject({ crossMargin: '3000', isolatedMargin: '3000', available: '4000' })
  })

  it('缺最新价：算不出可用保证金，点名缺哪个品种（不猜）', () => {
    const out = accountMargin({
      balance: '20000',
      instruments: book(inst({ mark: null })),
      positions: [{ ref: 'BTC@t', qty: '1', entry: '105789.1' }],
      orders: [],
    })
    expect(out.available).toBeNull()
    expect(out.equity).toBeNull()
    expect(out.missingPrice).toEqual(['BTC@t'])
    expect(out.positions[0]).toMatchObject({ notional: null, unrealized: null, liquidationPrice: null })
  })

  it('没记过资金（balance 是 null）：可用保证金和全仓强平价都算不出，逐仓强平价不需要钱包', () => {
    const out = accountMargin({
      balance: null,
      instruments: book(inst({ mode: 'isolated' })),
      positions: [{ ref: 'BTC@t', qty: '1', entry: '105789.1' }],
      orders: [],
    })
    expect(out.available).toBeNull()
    expect(to(out.positions[0].liquidationPrice, 2)).toBe('100903.26')
    const cross = accountMargin({
      balance: null,
      instruments: book(inst()),
      positions: [{ ref: 'BTC@t', qty: '1', entry: '105789.1' }],
      orders: [],
    })
    expect(cross.positions[0].liquidationPrice).toBeNull()
  })

  it('空仓空单：什么都没占用，可用 = 钱包', () => {
    const out = accountMargin({ balance: '500', instruments: book(inst()), positions: [], orders: [] })
    expect(out).toMatchObject({ available: '500', equity: '500', crossMargin: '0', reserved: '0', positions: [] })
  })
})

describe('挂单冻结的保证金（买卖两边取大）', () => {
  const instrument = inst({ leverage: 10, mark: '100' })
  const order = (side: 'buy' | 'sell', qty: string, price: string | null) => ({ ref: 'BTC@t', side, qty, price })

  it('空仓挂买 2 @100，10 倍：冻结 2 × 100 ÷ 10 = 20', () => {
    expect(orderReserveOf(instrument, '0', [order('buy', '2', '100')])).toBe('20')
  })

  it('空仓同时挂买 2 @100 和卖 2 @110：不叠加，取较大的一边，2 × 110 ÷ 10 = 22（括号单的止盈止损由 Gateway 先剔除，它们是出场单）', () => {
    expect(orderReserveOf(instrument, '0', [order('buy', '2', '100'), order('sell', '2', '110')])).toBe('22')
  })

  it('持多 5：卖 3 是减仓，冻结 0；卖 8 翻成空 3，仓位绝对值变小，冻结 0；卖 12 翻成空 7，多出来的 2 个按挂单价冻结', () => {
    expect(orderReserveOf(instrument, '5', [order('sell', '3', '100')])).toBe('0')
    expect(orderReserveOf(instrument, '5', [order('sell', '8', '100')])).toBe('0')
    // |−7| − |5| = 2；2 × 100 ÷ 10 = 20
    expect(orderReserveOf(instrument, '5', [order('sell', '12', '100')])).toBe('20')
  })

  it('同一边几张单：多出来的量按各张挂单价的加权均价算', () => {
    // 空仓买 1 @100 + 买 3 @200：成本 100 + 600 = 700，全部多出来，700 ÷ 10 = 70
    expect(orderReserveOf(instrument, '0', [order('buy', '1', '100'), order('buy', '3', '200')])).toBe('70')
    // 持空 2，买 4 @100 + 买 2 @400：合计 6，翻成多 4，多出来 |4| − |−2| = 2；成本 400 + 800 = 1,200 × (2 ÷ 6) = 400；400 ÷ 10 = 40
    expect(orderReserveOf(instrument, '-2', [order('buy', '4', '100'), order('buy', '2', '400')])).toBe('40')
  })

  it('市价单没有价，用最新价；也没有最新价就算不出（null）', () => {
    expect(orderReserveOf(instrument, '0', [order('buy', '2', null)])).toBe('20')
    expect(orderReserveOf({ ...instrument, mark: null }, '0', [order('buy', '2', null)])).toBeNull()
  })

  it('从可用保证金里扣：钱包 1,000，空仓，挂买 2 @100 → 可用 980', () => {
    const out = accountMargin({
      balance: '1000',
      instruments: book(instrument),
      positions: [],
      orders: [order('buy', '2', '100')],
    })
    expect(out).toMatchObject({ reserved: '20', available: '980' })
  })
})

describe('成交之后的仓位', () => {
  it('同向加仓取加权均价', () => {
    // (1 × 100 + 3 × 200) ÷ 4 = 175
    expect(afterFill('1', '100', '3', '200')).toEqual({ qty: '4', entry: '175' })
    expect(afterFill('0', null, '2', '50')).toEqual({ qty: '2', entry: '50' })
  })

  it('减仓均价不变；平掉后没有仓位；反向超过原仓位以成交价重新开', () => {
    expect(afterFill('4', '175', '-1', '300')).toEqual({ qty: '3', entry: '175' })
    expect(afterFill('4', '175', '-4', '300')).toEqual({ qty: '0', entry: '300' })
    expect(afterFill('4', '175', '-6', '300')).toEqual({ qty: '-2', entry: '300' })
    expect(afterFill('-4', '175', '6', '100')).toEqual({ qty: '2', entry: '100' })
  })
})
