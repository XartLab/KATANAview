// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { rewriteNumber, type Paths } from '../../kit/order/paths'
import { pathAt, valuesIn } from './path-fan'

const bars = [10, 20, 30, 40].map((time) => ({ time }))
const open = (...equity: ((number | null)[] | null)[]) =>
  ({
    run: { pineMarket: { bars } },
    paths: equity.map((line) => line && { equity: line }),
  }) as unknown as Paths

describe('一个数的每一条走法', () => {
  it('按时间跟图上的柱子对上，从开头算挣了多少', () => {
    expect(valuesIn(open([100, 110, 90, 130]), [20, 30])).toEqual([[10, -10]])
  })
  it('图上的柱子比回测的晚，停在最后的数；更早的是零', () => {
    expect(valuesIn(open([100, 110, 90, 130]), [40, 50])).toEqual([[30, 30]])
    expect(valuesIn(open([100, 110, 90, 130]), [5, 10])).toEqual([[0, 0]])
  })
  it('中间缺的沿用上一根，没算到的没有线', () => {
    expect(valuesIn(open([100, 110, null, 130], null), [30])).toEqual([[10], null])
  })
  it('认鼠标所在那一列离得最近的线，出了图不认', () => {
    const view = { xs: [0, 100], lines: [[10, 90], null, [50, 20]], width: 100, height: 100 }
    expect(pathAt(view, 95, 30)).toBe(2)
    expect(pathAt(view, 5, 15)).toBe(0)
    expect(pathAt(view, 101, 30)).toBeNull()
  })
  it('只换这一个数，原来带小数点的还带着', () => {
    expect(rewriteNumber('ta.ema(close, 20)', { start: 14, end: 16 }, 35)).toBe('ta.ema(close, 35)')
    expect(rewriteNumber('x * 1.5', { start: 4, end: 7 }, 2)).toBe('x * 2.0')
  })
})
