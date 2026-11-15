// SPDX-License-Identifier: AGPL-3.0-only
import type { ServedSource, ServiceClock } from '@katanaview/market/wire'
import { describe, expect, it } from 'vite-plus/test'
import { createDerivativesWatch, perpSource, WATCH_MAX } from './derivatives-watch.ts'

const clock = {} as ServiceClock

/** 记下每个源上谁在订、谁取消了的假数据源。 */
function fakes() {
  const live = new Map<string, number>()
  const resolve = (id: string): ServedSource | null =>
    id === 'okx' || id === 'binance'
      ? ({
          feed: {
            subscribeLiquidations: ({ symbol }: { symbol: string }) => {
              live.set(symbol, (live.get(symbol) ?? 0) + 1)
              return () => live.set(symbol, (live.get(symbol) ?? 1) - 1)
            },
          },
        } as unknown as ServedSource)
      : null
  return { live, resolve }
}
const active = (live: Map<string, number>) =>
  [...live]
    .filter(([, n]) => n > 0)
    .map(([ref]) => ref)
    .sort()

describe('强平常驻订阅', () => {
  it('只认永续，数据源 id 取场所后缀的小写', () => {
    expect(perpSource('BTCUSDT-PERP.OKX')).toBe('okx')
    expect(perpSource('BTCUSDT-PERP.BINANCE')).toBe('binance')
    expect(perpSource('BTCUSDT.OKX')).toBeNull()
    expect(perpSource('BTCUSDT')).toBeNull()
  })

  it('列表是全量：新增的订上、去掉的取消、没变的不重订；现货与不认识的源跳过', () => {
    const { live, resolve } = fakes()
    const watch = createDerivativesWatch()
    expect(watch.set(['A-PERP.OKX', 'B-PERP.BINANCE', 'C.OKX', 'D-PERP.NOPE'], resolve, clock)).toBe(2)
    expect(active(live)).toEqual(['A-PERP.OKX', 'B-PERP.BINANCE'])
    expect(watch.set(['B-PERP.BINANCE', 'E-PERP.OKX', 'E-PERP.OKX'], resolve, clock)).toBe(2)
    expect(active(live)).toEqual(['B-PERP.BINANCE', 'E-PERP.OKX'])
    expect(live.get('B-PERP.BINANCE')).toBe(1)
    watch.close()
    expect(active(live)).toEqual([])
  })

  it('超过上限的按列表顺序截掉', () => {
    const { live, resolve } = fakes()
    const watch = createDerivativesWatch()
    const refs = Array.from({ length: WATCH_MAX + 5 }, (_, index) => `S${index}-PERP.OKX`)
    expect(watch.set(refs, resolve, clock)).toBe(WATCH_MAX)
    expect(active(live)).toHaveLength(WATCH_MAX)
    expect(live.has(refs[WATCH_MAX]!)).toBe(false)
  })
})
