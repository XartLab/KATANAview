// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountFill, AccountOrder, AccountPosition } from '@katanaview/market/wire/account'
import { describe, expect, it } from 'vite-plus/test'
import type { OkxMeta } from '../mapping.ts'
import { toPosition } from './mapping.ts'
import { reportedAlgo, reportedBalances, reportedFill, reportedOrder, reportedPositions } from './ledger-sink.ts'

it('算法单只带交易所号也能认领，实际下单量和未知状态不代表成交', () => {
  const raw = { algoId: '42', instId: 'BTC-USDT', uTime: '100', actualSz: '2' }
  expect(reportedAlgo({ ...raw, state: 'future' })).toBeNull()
  expect(reportedAlgo({ ...raw, state: 'effective' })).toEqual({ clientId: '', algoId: '42', at: 100, state: 'active' })
  expect(reportedAlgo({ ...raw, state: 'canceled' })).toMatchObject({ algoId: '42', state: 'canceled' })
  expect(reportedAlgo({ ...raw, state: 'order_failed' })).toMatchObject({ algoId: '42', state: 'rejected' })
})

// 台账一律存基础币数量（与回放一致）：永续的张数用 mapping.ts 的 baseAmount 换算，不另写一套。
const PERP = 'BTCUSDT-PERP.OKX'
const INVERSE = 'BTCUSD-PERP.OKX'
const SPOT = 'BTCUSDT.OKX'
const meta = (ref: string, patch: Partial<OkxMeta>): OkxMeta => ({
  instId: ref,
  ref,
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  ctVal: 0.01,
  inverse: false,
  ...patch,
})
const metas = new Map([
  [PERP, meta(PERP, {})],
  [INVERSE, meta(INVERSE, { ctVal: 100, inverse: true, quote: 'USD' })],
  [SPOT, meta(SPOT, { product: 'spot', ctVal: 1 })],
])

const order = (patch: Partial<AccountOrder> = {}): AccountOrder =>
  ({
    id: 'O-1',
    clientId: '',
    ref: PERP,
    side: 'buy',
    kind: 'limit',
    state: 'live',
    size: 3,
    filled: 1,
    price: 60000,
    avgFillPrice: 60000,
    createdAt: 1,
    updatedAt: 2,
    external: true,
    ...patch,
  }) as AccountOrder
const fill = (patch: Partial<AccountFill> = {}): AccountFill =>
  ({
    tradeId: 'T-1',
    orderId: 'O-1',
    ref: PERP,
    side: 'buy',
    size: 3,
    price: 60000,
    time: 1,
    fee: 0,
    feeCcy: '',
    liquidity: 'taker',
    ...patch,
  }) as AccountFill
const position = (patch: Partial<AccountPosition> = {}): AccountPosition =>
  ({ id: 'P-1', ref: PERP, qty: 3, avgPrice: 60000, ...patch }) as AccountPosition

describe('OKX 账户回报：数量换成基础币', () => {
  it('BTC-USDT-SWAP 面值 0.01：3 张 = 0.03 BTC（持仓、成交、委托都一样；空仓带负号）', () => {
    const of = (patch: Partial<AccountPosition>) =>
      reportedPositions({ positions: [position(patch)] } as never, metas).positions
    expect([of({}), of({ qty: -3 })]).toMatchObject([[{ qty: '0.03' }], [{ qty: '-0.03' }]])
    // 同一个合约的全仓、逐仓：台账只记净数，写明是两份
    expect(
      reportedPositions({ positions: [position({ qty: 5 }), position({ id: 'P-2', qty: -3 })] } as never, metas),
    ).toMatchObject({ positions: [{ qty: '0.02', split: true }], unsized: [] })
    expect(reportedFill(fill(), metas)).toMatchObject({ qty: '0.03', price: '60000' })
    expect(reportedOrder(order(), metas)).toMatchObject({ qty: '0.03', filledQty: '0.01', price: '60000' })
    expect(reportedOrder(order({ algoId: '42', algoClOrdId: 'parent' }), metas)).toMatchObject({
      algoId: '42',
      algoClOrdId: 'parent',
    })
  })

  it('面值 0.1：几张都换成干净的小数，尾差不进台账（带尾差会被步长检查拒掉，整笔成交漏记）', () => {
    const tenth = new Map([[PERP, meta(PERP, { ctVal: 0.1 })]])
    for (let size = 1; size <= 2000; size += 1) {
      const exact = `${Math.floor(size / 10)}${size % 10 ? `.${size % 10}` : ''}`
      expect(reportedFill(fill({ size }), tenth)?.qty).toBe(exact)
      expect(reportedOrder(order({ size, filled: size }), tenth)).toMatchObject({ qty: exact, filledQty: exact })
    }
    // 全仓 3 张减逐仓 1 张：净数也不带尾差
    expect(
      reportedPositions({ positions: [position({ qty: 3 }), position({ id: 'P-2', qty: -1 })] } as never, tenth)
        .positions,
    ).toMatchObject([{ qty: '0.2' }])
  })

  it('交易所给的强平价、保证金率、保证金、杠杆原样进台账，没给的是 null', () => {
    const books = (patch: Partial<AccountPosition>) =>
      reportedPositions({ positions: [position({ marginMode: 'cross', ...patch })] } as never, metas).books
    expect(books({ liquidationPrice: 61044.2, marginRatio: 12.5, margin: 32, leverage: 20 })).toMatchObject([
      { mode: 'cross', risk: { liquidationPrice: '61044.2', marginRatio: '12.5', margin: '32', leverage: '20' } },
    ])
    expect(books({ liquidationPrice: null, marginRatio: null, margin: null, leverage: null })).toMatchObject([
      { risk: { liquidationPrice: null, marginRatio: null, margin: null, leverage: null } },
    ])
    // 强平距离按交易所自己的标记价算：100 对 99 差 1%，行情最新价 112 不参与
    expect(books({ markPrice: 100, liquidationPrice: 99, marginRatio: 1.4 })).toMatchObject([
      { risk: { mark: '100', distancePercent: '1', distanceGap: '1', level: 'danger' } },
    ])
    // 保证金率跌到 100%：就是到线了，没返回强平价也一样
    expect(books({ markPrice: 100, liquidationPrice: null, marginRatio: 1 })).toMatchObject([
      { risk: { distancePercent: '0', level: 'reached' } },
    ])
  })

  it('现货数量本来就是基础币，不再乘面值；反向合约 张数 × 面值 ÷ 价格', () => {
    expect(reportedFill(fill({ ref: SPOT, size: 0.5 }), metas)).toMatchObject({ qty: '0.5' })
    // 6 张 × 100 美元 ÷ 60000 = 0.01 BTC
    expect(reportedFill(fill({ ref: INVERSE, size: 6 }), metas)).toMatchObject({ qty: '0.01' })
  })

  it('目录里没有的品种、反向合约没有价格：换算不了，这一条不报（不猜单位）', () => {
    expect(reportedFill(fill({ ref: 'XYZ.OKX' }), metas)).toBeNull()
    expect(reportedOrder(order({ ref: INVERSE, price: null, avgFillPrice: null }), metas)).toBeNull()
  })

  it('持仓换算不了数量也要报有仓；连品种都认不出，说明这一份不全', () => {
    const report = (ref: string | null) => reportedPositions({ positions: [position({ ref })] } as never, metas)
    expect(report('XYZ.OKX')).toEqual({ positions: [], books: [], unsized: ['XYZ.OKX'] })
    expect(report(null)).toEqual({ positions: [], books: [], unsized: [], positionsUnsure: true })
  })
})

describe('OKX 仓位的方向：单向 / 双向 × 多 / 空 × 全仓 / 逐仓', () => {
  const cases = (['net_mode', 'long_short_mode'] as const).flatMap((mode) =>
    ([1, -1] as const).flatMap((sign) => (['cross', 'isolated'] as const).map((mgnMode) => ({ mode, sign, mgnMode }))),
  )
  it.each(cases)('$mode 方向 $sign $mgnMode：数量带方向，强平距离在对的一侧', ({ mode, sign, mgnMode }) => {
    const hedge = mode === 'long_short_mode'
    const side = sign > 0 ? 'long' : 'short'
    const books = (over: Record<string, string> = {}) =>
      reportedPositions(
        {
          config: { positionMode: mode },
          positions: [
            toPosition({
              posId: 'P-1',
              instId: 'BTC-USDT-SWAP',
              instType: 'SWAP',
              // 双向持仓的空仓 pos 是正数，单向的是负数
              posSide: hedge ? side : 'net',
              pos: hedge ? '3' : String(3 * sign),
              avgPx: '100',
              markPx: '100',
              upl: '0',
              liqPx: sign > 0 ? '80' : '120',
              mgnRatio: '4',
              lever: '10',
              mgnMode,
              uTime: '1',
              ...over,
            }),
          ],
        } as never,
        metas,
      ).books
    expect(books()).toMatchObject([
      {
        qty: sign > 0 ? '0.03' : '-0.03',
        leg: hedge ? side : 'net',
        mode: mgnMode,
        risk: { distancePercent: '20', distanceGap: '20', level: 'none' },
      },
    ])
    expect(books({ markPx: sign > 0 ? '79' : '121', mgnRatio: '' })).toMatchObject([{ risk: { level: 'reached' } }])
    expect(books({ mgnRatio: '1' })).toMatchObject([{ risk: { level: 'reached' } }])
  })
})

describe('OKX 账户回报：余额与权益（#1660）', () => {
  const balance = (ccy: string, equity: number, usd: number, frozen = 0) => ({
    ccy,
    equity,
    cash: equity,
    available: equity - frozen,
    frozen,
    equityUsd: usd,
    unrealizedPnl: 0,
    updatedAt: 1,
  })

  it('各币种权益、可用、冻结与折美元总权益写成十进制字符串', () => {
    expect(
      reportedBalances({
        equityUsd: 40000,
        balances: [balance('USDT', 10000, 10000, 1000), balance('BTC', 0.5, 30000)],
      }),
    ).toEqual({
      equityUsd: '40000',
      items: [
        { ccy: 'USDT', equity: '10000', cash: '10000', available: '9000', frozen: '1000', equityUsd: '10000' },
        { ccy: 'BTC', equity: '0.5', cash: '0.5', available: '0.5', frozen: '0', equityUsd: '30000' },
      ],
    })
  })

  it('小数不写成指数（台账只认普通十进制）', () => {
    expect(reportedBalances({ equityUsd: 0.0000001, balances: [] })?.equityUsd).toBe('0.0000001')
  })

  it('还没读到余额（没有总权益也没有币种）：不报', () => {
    expect(reportedBalances({ equityUsd: null, balances: [] })).toBeNull()
  })
})
