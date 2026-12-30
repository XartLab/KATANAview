// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { D } from './num.ts'
import { pairFills, unrealizedPnl } from './pairing.ts'
import { fill, INDEX_FUTURE, INVERSE, PERP, SPOT, STOCK, usdt } from './test-data.ts'

describe('配对：FIFO', () => {
  it('一开一平：盈亏、跳数、手续费分摊', () => {
    const result = pairFills(
      [
        fill('f1', 'buy', '2', '100', 0, { fees: [usdt('0.4')] }),
        fill('f2', 'sell', '2', '101.5', 5, { fees: [usdt('0.6')] }),
      ],
      PERP,
    )
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]).toMatchObject({
      closeId: 'f2',
      openId: 'f1',
      direction: 'long',
      qty: '2',
      pnl: '3',
      ticks: '15',
      pnlCurrency: 'USDT',
      fees: [{ currency: 'USDT', amount: '1' }],
    })
    expect(result.position.qty).toBe('0')
    expect(result.realizedPnl).toEqual([{ currency: 'USDT', amount: '3' }])
    expect(result.fees).toEqual([{ currency: 'USDT', amount: '1' }])
  })

  it('部分平仓：先进先出拆分队头批次，剩下的留在仓位里', () => {
    const result = pairFills(
      [fill('f1', 'buy', '3', '100', 0), fill('f2', 'buy', '2', '110', 1), fill('f3', 'sell', '4', '120', 2)],
      PERP,
    )
    expect(result.matches.map((m) => [m.openId, m.qty, m.pnl])).toEqual([
      ['f1', '3', '60'],
      ['f2', '1', '10'],
    ])
    expect(result.position).toEqual({
      qty: '1',
      avgPrice: '110',
      lots: [{ id: 'f2', direction: 'long', qty: '1', price: '110', time: expect.any(Number) as number, fees: [] }],
    })
  })

  it('反手：一笔成交跨过零仓位，拆成平和开，手续费按数量比例分，尾差归最后一段', () => {
    const result = pairFills(
      [fill('f1', 'buy', '1', '100', 0), fill('f2', 'sell', '3', '90', 1, { fees: [usdt('0.1')] })],
      PERP,
    )
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]).toMatchObject({ qty: '1', pnl: '-10' })
    expect(result.matches[0].fees).toEqual([{ currency: 'USDT', amount: '0.033333333333333333' }])
    expect(result.position).toMatchObject({ qty: '-2', avgPrice: '90' })
    // 平的那段 + 开的那段 = 原手续费，一分不差
    expect(result.fees).toEqual([{ currency: 'USDT', amount: '0.1' }])
    const opened = pairFills(
      [
        fill('f1', 'buy', '1', '100', 0),
        fill('f2', 'sell', '3', '90', 1, { fees: [usdt('0.1')] }),
        fill('f3', 'buy', '2', '80', 2),
      ],
      PERP,
    )
    // 反手开出的空仓上带着 0.1 - 0.0333… = 0.0666…，平仓时随 f3 一起分出去
    expect(opened.matches[1].fees).toEqual([{ currency: 'USDT', amount: '0.066666666666666667' }])
    expect(opened.matches[1]).toMatchObject({ direction: 'short', pnl: '20', ticks: '100' })
  })

  it('同一时刻多笔：先 time 再 seq 再 id，次序是确定的', () => {
    const a = fill('f1', 'buy', '1', '100', 0, { seq: 2 })
    const b = fill('f2', 'sell', '1', '105', 0, { seq: 1 })
    // b 的 seq 更小，先到：空仓卖出开空，再买入平空
    const result = pairFills([a, b], PERP)
    expect(result.matches[0]).toMatchObject({ direction: 'short', pnl: '5' })
    // 顺序与输入无关
    expect(pairFills([b, a], PERP)).toEqual(result)
    // seq 也一样时按 id
    const c = fill('fa', 'buy', '1', '100', 0, { seq: 1 })
    const d = fill('fb', 'sell', '1', '105', 0, { seq: 1 })
    expect(pairFills([d, c], PERP).matches[0].direction).toBe('long')
  })

  it('佣金币种不同：按币种分别汇总，不换算', () => {
    const result = pairFills(
      [
        fill('f1', 'buy', '1', '100', 0, {
          fees: [usdt('0.04'), { kind: 'commission', amount: '0.001', currency: 'BNB' }],
        }),
        fill('f2', 'sell', '1', '110', 1, { fees: [usdt('0.05')] }),
      ],
      PERP,
    )
    expect(result.matches[0].fees).toEqual([
      { currency: 'BNB', amount: '0.001' },
      { currency: 'USDT', amount: '0.09' },
    ])
    expect(result.fees).toEqual(result.matches[0].fees)
  })

  it('手续费分摊的尾差：拆成三份加起来恰好是原值', () => {
    const result = pairFills(
      [
        fill('f1', 'buy', '3', '100', 0, { fees: [usdt('0.1')] }),
        fill('f2', 'sell', '1', '101', 1),
        fill('f3', 'sell', '1', '101', 2),
        fill('f4', 'sell', '1', '101', 3),
      ],
      PERP,
    )
    const parts = result.matches.map((m) => m.fees[0].amount)
    // 每一份都舍入到 18 位，三份加起来仍恰好是 0.1：尾差由最后一段吃掉
    expect(parts.reduce((total, part) => total.plus(part), new D(0)).toFixed()).toBe('0.1')
    expect(new Set(parts).size).toBeGreaterThan(1)
  })

  it('平的比仓位多（不能做空的品种）：超出部分缺开仓数据，不算盈亏', () => {
    const result = pairFills(
      [fill('f1', 'buy', '100', '10', 0), fill('f2', 'sell', '300', '11', 1, { fees: [usdt('3')] })],
      STOCK,
    )
    expect(result.matches).toHaveLength(2)
    expect(result.matches[0]).toMatchObject({ qty: '100', pnl: '100' })
    expect(result.matches[1]).toMatchObject({
      qty: '200',
      openId: null,
      pnl: null,
      ticks: null,
      flags: ['missingOpen'],
    })
    expect(result.matches[1].fees).toEqual([{ currency: 'USDT', amount: '2' }])
    expect(result.position.qty).toBe('0')
    // 完全没有持仓的卖出也一样
    expect(pairFills([fill('f1', 'sell', '5', '11', 0)], SPOT).matches[0].flags).toEqual(['missingOpen'])
  })

  it('现货买入手续费用基础币扣：数量减去手续费，费用按成交价折成计价币', () => {
    const result = pairFills(
      [fill('f1', 'buy', '1', '60000', 0, { fees: [{ kind: 'commission', amount: '0.001', currency: 'BTC' }] })],
      SPOT,
    )
    expect(result.position).toMatchObject({ qty: '0.999' })
    expect(result.fees).toEqual([{ currency: 'USDT', amount: '60' }])
  })

  it('合约乘数、反向合约、期初仓位', () => {
    const future = pairFills([fill('f1', 'buy', '2', '4000', 0), fill('f2', 'sell', '2', '4010', 1)], INDEX_FUTURE)
    expect(future.matches[0]).toMatchObject({ pnl: '6000', pnlCurrency: 'CNY', ticks: '50' })
    const inverse = pairFills([fill('f1', 'buy', '10', '50000', 0), fill('f2', 'sell', '10', '62500', 1)], INVERSE)
    // 10 张 × 100 美元 × (1/50000 − 1/62500) = 0.004 BTC
    expect(inverse.matches[0]).toMatchObject({ pnl: '0.004', pnlCurrency: 'BTC' })
    const opening = pairFills(
      [fill('o1', 'buy', '500', '8', 0, { kind: 'opening' }), fill('f2', 'sell', '500', '9', 10)],
      STOCK,
    )
    expect(opening.matches[0]).toMatchObject({ openId: 'o1', pnl: '500' })
  })

  it('最小价位不知道（"0"）时不算跳数', () => {
    const result = pairFills([fill('f1', 'buy', '1', '100', 0), fill('f2', 'sell', '1', '101', 1)], {
      ...PERP,
      tickSize: '0',
    })
    expect(result.matches[0].ticks).toBeNull()
    expect(result.matches[0].pnl).toBe('1')
  })

  it('十进制：0.1 + 0.2 不出灰尘，仓位减到零就是零', () => {
    const result = pairFills(
      [fill('f1', 'buy', '0.1', '100', 0), fill('f2', 'buy', '0.2', '100', 1), fill('f3', 'sell', '0.3', '100', 2)],
      PERP,
    )
    expect(result.matches).toHaveLength(2)
    expect(result.position.qty).toBe('0')
    expect(result.position.lots).toEqual([])
  })
})

describe('配对：均价法与对冲', () => {
  it('均价法：加仓更新均价，减仓按均价结算，反手后均价是新成交价', () => {
    const result = pairFills(
      [
        fill('f1', 'buy', '1', '100', 0),
        fill('f2', 'buy', '3', '120', 1),
        fill('f3', 'sell', '2', '130', 2),
        fill('f4', 'sell', '4', '90', 3),
      ],
      PERP,
      'average',
    )
    // 均价 = (100 + 360) / 4 = 115
    expect(result.matches[0]).toMatchObject({
      qty: '2',
      openPrice: '115',
      pnl: '30',
      flags: ['averaged'],
      openId: null,
    })
    // f4：先平剩下的 2 手（90 - 115）× 2 = -50，余 2 手反手开空
    expect(result.matches[1]).toMatchObject({ qty: '2', pnl: '-50' })
    expect(result.position).toMatchObject({ qty: '-2', avgPrice: '90' })
  })

  it('对冲账户：多空两条腿各自配对，卖出不会去平多头腿', () => {
    const long = pairFills([fill('f1', 'buy', '1', '100', 0), fill('f3', 'sell', '1', '110', 2)], PERP, 'fifo', 'long')
    const short = pairFills([fill('f2', 'sell', '2', '100', 1), fill('f4', 'buy', '1', '90', 3)], PERP, 'fifo', 'short')
    expect(long.matches[0].pnl).toBe('10')
    expect(short.matches[0]).toMatchObject({ direction: 'short', pnl: '10', qty: '1' })
    expect(short.position.qty).toBe('-1')
    // 多头腿上卖得比持仓多：超出的部分缺开仓数据，不会开出空头
    const over = pairFills([fill('f1', 'buy', '1', '100', 0), fill('f2', 'sell', '2', '110', 1)], PERP, 'fifo', 'long')
    expect(over.matches[1].flags).toEqual(['missingOpen'])
  })
})

describe('浮动盈亏', () => {
  it('有最新价才算，没有就是 null', () => {
    const result = pairFills([fill('f1', 'buy', '2', '100', 0), fill('f2', 'sell', '3', '110', 1)], PERP)
    expect(result.position.qty).toBe('-1')
    expect(unrealizedPnl(result.position, PERP, '105')).toEqual({ currency: 'USDT', amount: '5' })
    expect(unrealizedPnl(result.position, PERP, null)).toBeNull()
  })
})
