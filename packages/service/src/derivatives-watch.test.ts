// SPDX-License-Identifier: AGPL-3.0-only
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { describe, expect, it } from 'vite-plus/test'
import { createDerivativesWatch, perpSource, WATCH_MAX, type WatchScope } from './derivatives-watch.ts'

const clock = {} as ServiceClock

/** 记下每个源上谁在订、谁取消了的假数据源；sources 清单变了用 changed() 通知；connect 控制哪些源现在连着。 */
function fakes() {
  const live = new Map<string, number>()
  let calls = 0
  const listeners = new Set<() => void>()
  const connected = new Set(['okx', 'binance'])
  const generation = new Map<string, object>()
  const sourceOf = (id: string): ServedSource => {
    let current = generation.get(id)
    if (!current) generation.set(id, (current = {}))
    const feed = {
      subscribeLiquidations: ({ symbol }: { symbol: string }) => {
        calls += 1
        live.set(symbol, (live.get(symbol) ?? 0) + 1)
        return () => live.set(symbol, (live.get(symbol) ?? 1) - 1)
      },
    }
    const cache = sources.get(current)
    if (cache) return cache
    const made = { feed } as unknown as ServedSource
    sources.set(current, made)
    return made
  }
  const sources = new WeakMap<object, ServedSource>()
  const scope: WatchScope = {
    clock,
    resolve: (id) => (connected.has(id) ? sourceOf(id) : null),
    sources: {
      list: () => [],
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
  return {
    live,
    subscribed: () => calls,
    scope,
    changed: () => listeners.forEach((listener) => listener()),
    connect: (id: string) => connected.add(id),
    /** 适配器换掉：同一个源 id 之后拿到的是新的对象。 */
    replace: (id: string) => generation.delete(id),
  }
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

  it('列表是全量：新增的订上、去掉的取消、没变的不重订；现货与不认识的源不算', () => {
    const f = fakes()
    const watch = createDerivativesWatch()
    expect(watch.set(['A-PERP.OKX', 'B-PERP.BINANCE', 'C.OKX', 'D-PERP.NOPE'], f.scope)).toEqual({
      watching: 2,
      requested: 3,
    })
    expect(active(f.live)).toEqual(['A-PERP.OKX', 'B-PERP.BINANCE'])
    expect(watch.set(['B-PERP.BINANCE', 'E-PERP.OKX', 'E-PERP.OKX'], f.scope)).toEqual({ watching: 2, requested: 2 })
    expect(active(f.live)).toEqual(['B-PERP.BINANCE', 'E-PERP.OKX'])
    expect(f.live.get('B-PERP.BINANCE')).toBe(1)
    watch.close()
    expect(active(f.live)).toEqual([])
  })

  it('超过上限的订不上，返回值如实说；订不上的（源没连）不占名额', () => {
    const f = fakes()
    const watch = createDerivativesWatch()
    const refs = Array.from({ length: WATCH_MAX + 5 }, (_, index) => `S${index}-PERP.OKX`)
    expect(watch.set(refs, f.scope)).toEqual({ watching: WATCH_MAX, requested: WATCH_MAX + 5 })
    expect(f.live.has(refs[WATCH_MAX]!)).toBe(false)
    watch.close()
    const g = fakes()
    g.scope.resolve = (id) =>
      id === 'binance' ? ({ feed: { subscribeLiquidations: () => () => {} } } as unknown as ServedSource) : null
    const mixed = createDerivativesWatch()
    const list = [
      ...Array.from({ length: 10 }, (_, index) => `O${index}-PERP.OKX`),
      ...Array.from({ length: WATCH_MAX }, (_, index) => `B${index}-PERP.BINANCE`),
    ]
    expect(mixed.set(list, g.scope).watching).toBe(WATCH_MAX)
  })

  it('源晚连：清单变了之后补订；适配器换了：退旧订新', () => {
    const f = fakes()
    const connected = f.scope.resolve
    let up = false
    f.scope.resolve = (id, at) => (id === 'okx' && !up ? null : connected(id, at))
    const watch = createDerivativesWatch()
    expect(watch.set(['A-PERP.OKX'], f.scope).watching).toBe(0)
    up = true
    f.changed()
    expect(active(f.live)).toEqual(['A-PERP.OKX'])
    f.replace('okx')
    f.changed()
    // 旧的退订（0）、新的订上（1）：同一品种名上只留一份订阅，没有重复也没有漏
    expect(f.live.get('A-PERP.OKX')).toBe(1)
    expect(f.subscribed()).toBe(2)
    watch.close()
    expect(active(f.live)).toEqual([])
  })
})
