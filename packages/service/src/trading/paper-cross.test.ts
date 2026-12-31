import { describe, expect, it } from 'vite-plus/test'
import { dec, ZERO } from '@katanaview/ledger'
import { bestConversion } from './paper-cross.ts'
import { planRoute } from './paper-route.ts'

function sale() {
  const markets = [100, 99, 102].map((price, i) => ({
    account: String(i),
    spec: {
      ref: 'ABC-USD.' + i,
      base: 'ABC',
      quote: 'USD',
      kind: 'spot' as const,
      qtyStep: '1',
      tickSize: '1',
      minQty: '1',
      contractSize: '1',
    },
    rates: { commissionRate: '0', commissionMin: '0', transferRate: '0', stampRate: '0' },
    cash: ZERO,
    held: dec(i === 2 ? '1' : '2'),
    book: { bids: [{ price, amount: 2 }], asks: [] },
  }))
  const venues = markets.map(({ account, spec }) => ({ account, instrument: spec.ref }))
  const result = planRoute({ venues, side: 'sell', qty: '2' }, markets, 'q', 1000)
  if (!result.ok) throw Error('no sale')
  return result.quote
}

describe('比较可执行的两段换入路径', () => {
  it('分散换出收到 202，单户只收 198 却能换入更多。只比较同量路径，并重算第一段与台账使用的明细', () => {
    const first = sale()
    expect(first.total).toBe('202')
    const best = bestConversion(first, (sales) => {
      const legs = sales.map(({ account, qty, price }) => {
        const ask = account === '1' ? '9' : '10'
        return {
          account,
          instrument: 'XYZ-USD.' + account,
          qty: dec(qty).times(price).dividedToIntegerBy(ask).toFixed(),
          price: ask,
          fee: '0',
        }
      })
      const spent = legs.reduce((sum, l) => sum.plus(dec(l.price).times(l.qty)), ZERO)
      const cash = sales.reduce((sum, l) => sum.plus(dec(l.price).times(l.qty)), ZERO)
      return {
        base: 'XYZ',
        qty: legs.reduce((sum, l) => sum.plus(l.qty), ZERO).toFixed(),
        spent: spent.toFixed(),
        remainder: cash.minus(spent).toFixed(),
        fees: '0',
        legs,
      }
    })
    expect(best).toMatchObject({
      total: '198',
      average: '99',
      fees: '0',
      qty: '2',
      legs: [{ account: '1', qty: '2' }],
      conversion: {
        qty: '22',
        spent: '198',
        paths: [
          { account: null, qty: '20', selected: false },
          { account: '0', qty: '20', selected: false },
          { account: '1', qty: '22', selected: true },
        ],
      },
    })
    expect(best!.venues.map((v) => v.routed)).toEqual(['0', '2', '0'])
    expect(best!.comparison).toBeUndefined()
    expect(first.total).toBe('202')
  })

  it('缺第二段可用深度的候选不参加排序，同量同换入量按中间币结余选择', () => {
    const first = sale()
    const result = bestConversion(first, (sales) =>
      sales.length > 1
        ? null
        : {
            base: 'XYZ',
            qty: '10',
            fees: '0',
            spent: '197',
            remainder: sales[0]!.account === '0' ? '3' : '1',
            legs: [{ account: sales[0]!.account, instrument: 'XYZ', qty: '10', price: '19.7', fee: '0' }],
          },
    )
    expect(result?.legs[0]!.account).toBe('0')
    expect(result?.conversion?.paths?.[0]?.qty).toBeNull()
    expect(bestConversion(first, () => null)).toBeNull()
  })
})
