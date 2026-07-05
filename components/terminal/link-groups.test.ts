// 联动组纯函数覆盖（issue #7 验收要求："组内传播、A 组路由、独立隔离为纯函数并有 vitest 覆盖"）。

import { describe, expect, it } from 'vitest'
import {
  changeInstanceGroup,
  cycleGroup,
  defaultGroupQuotes,
  pinIndependentSymbol,
  resolveInstanceSymbol,
  routeGlobalEntrySymbol,
  setGroupSymbol,
  type GroupQuoteMap,
} from './link-groups'

describe('defaultGroupQuotes', () => {
  it('seeds all four groups to the same initial symbol', () => {
    expect(defaultGroupQuotes('BTC-USDT')).toEqual({ A: 'BTC-USDT', B: 'BTC-USDT', C: 'BTC-USDT', D: 'BTC-USDT' })
  })
})

describe('resolveInstanceSymbol', () => {
  const groupQuotes: GroupQuoteMap = { A: 'BTC-USDT', B: 'ETH-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' }

  it('resolves group A/B/C/D panels from the shared group-quote map', () => {
    expect(resolveInstanceSymbol({ group: 'A', config: {} }, groupQuotes, 'FALLBACK')).toBe('BTC-USDT')
    expect(resolveInstanceSymbol({ group: 'B', config: {} }, groupQuotes, 'FALLBACK')).toBe('ETH-USDT')
    expect(resolveInstanceSymbol({ group: 'C', config: {} }, groupQuotes, 'FALLBACK')).toBe('SOL-USDT')
    expect(resolveInstanceSymbol({ group: 'D', config: {} }, groupQuotes, 'FALLBACK')).toBe('DOGE-USDT')
  })

  it('resolves an independent (group:null) panel from its own config.symbol, ignoring the group map', () => {
    expect(resolveInstanceSymbol({ group: null, config: { symbol: 'AAPL' } }, groupQuotes, 'FALLBACK')).toBe('AAPL')
  })

  it('falls back to fallbackSymbol when an independent panel has no pinned symbol yet', () => {
    expect(resolveInstanceSymbol({ group: null, config: {} }, groupQuotes, 'FALLBACK')).toBe('FALLBACK')
  })

  it('falls back to fallbackSymbol when config.symbol is not a string (defensive)', () => {
    expect(resolveInstanceSymbol({ group: null, config: { symbol: 42 } }, groupQuotes, 'FALLBACK')).toBe('FALLBACK')
  })
})

describe('setGroupSymbol', () => {
  it('updates only the targeted group, leaving the other three untouched', () => {
    const before: GroupQuoteMap = { A: 'BTC-USDT', B: 'ETH-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' }
    const after = setGroupSymbol(before, 'B', 'XRP-USDT')
    expect(after).toEqual({ A: 'BTC-USDT', B: 'XRP-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' })
    // 组隔离的关键断言：A/C/D 三组的值和引用都不该受影响
    expect(after.A).toBe(before.A)
    expect(after.C).toBe(before.C)
    expect(after.D).toBe(before.D)
  })

  it('is a no-op (same reference) when the symbol is already the current value', () => {
    const before: GroupQuoteMap = { A: 'BTC-USDT', B: 'ETH-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' }
    const after = setGroupSymbol(before, 'A', 'BTC-USDT')
    expect(after).toBe(before)
  })
})

describe('routeGlobalEntrySymbol (GO bar / watchlist click)', () => {
  it('always routes into group A regardless of which group is "active" in the UI', () => {
    const before: GroupQuoteMap = { A: 'BTC-USDT', B: 'ETH-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' }
    const after = routeGlobalEntrySymbol(before, 'MATIC-USDT')
    expect(after.A).toBe('MATIC-USDT')
    expect(after.B).toBe('ETH-USDT')
    expect(after.C).toBe('SOL-USDT')
    expect(after.D).toBe('DOGE-USDT')
  })
})

describe('cycleGroup', () => {
  it('cycles A -> B -> C -> D -> null -> A', () => {
    expect(cycleGroup('A')).toBe('B')
    expect(cycleGroup('B')).toBe('C')
    expect(cycleGroup('C')).toBe('D')
    expect(cycleGroup('D')).toBe(null)
    expect(cycleGroup(null)).toBe('A')
  })
})

describe('changeInstanceGroup', () => {
  const groupQuotes: GroupQuoteMap = { A: 'BTC-USDT', B: 'ETH-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' }

  it('is a no-op when the target group equals the current group', () => {
    const panel = { group: 'A' as const, config: {} }
    expect(changeInstanceGroup(panel, 'A', groupQuotes)).toBe(panel)
  })

  it('moving from a group to another group just flips the group field (symbol resolves fresh from the new group)', () => {
    const panel = { group: 'A' as const, config: { foo: 1 } }
    const next = changeInstanceGroup(panel, 'B', groupQuotes)
    expect(next.group).toBe('B')
    expect(next.config).toEqual({ foo: 1 })
  })

  it('moving from a group to independent (null) freezes the current group symbol into config.symbol', () => {
    const panel = { group: 'B' as const, config: {} as Record<string, unknown> }
    const next = changeInstanceGroup(panel, null, groupQuotes)
    expect(next.group).toBe(null)
    expect(next.config.symbol).toBe('ETH-USDT')
  })

  it('moving from independent back into a group preserves its already-pinned symbol as history but now reads from the group', () => {
    const panel = { group: null, config: { symbol: 'AAPL' } }
    const next = changeInstanceGroup(panel, 'C', groupQuotes)
    expect(next.group).toBe('C')
  })
})

describe('pinIndependentSymbol', () => {
  it('sets config.symbol on an independent panel without touching the group map', () => {
    const panel = { group: null, config: {} as Record<string, unknown> }
    const next = pinIndependentSymbol(panel, 'TSLA')
    expect(next.config.symbol).toBe('TSLA')
    expect(next.group).toBe(null)
  })

  it('is a defensive no-op on a grouped panel (should never be called this way by real UI)', () => {
    const panel = { group: 'A' as const, config: {} }
    expect(pinIndependentSymbol(panel, 'TSLA')).toBe(panel)
  })
})

describe('end-to-end scenario from issue #7: two footprint panels in A and B, GO bar hits only A', () => {
  it('changing group B from a panel header only affects group B members; A stays put', () => {
    let groupQuotes = defaultGroupQuotes('BTC-USDT')
    const panelA = { id: 'fp-a', group: 'A' as const, config: {} }
    const panelB = { id: 'fp-b', group: 'B' as const, config: {} }

    // GO bar 敲 ETH-USDT：只应该影响 A 组
    groupQuotes = routeGlobalEntrySymbol(groupQuotes, 'ETH-USDT')
    expect(resolveInstanceSymbol(panelA, groupQuotes, 'X')).toBe('ETH-USDT')
    expect(resolveInstanceSymbol(panelB, groupQuotes, 'X')).toBe('BTC-USDT') // B 组不受影响

    // 从 B 组面板头部改品种：只应该影响 B 组
    groupQuotes = setGroupSymbol(groupQuotes, 'B', 'SOL-USDT')
    expect(resolveInstanceSymbol(panelA, groupQuotes, 'X')).toBe('ETH-USDT') // A 组不受影响
    expect(resolveInstanceSymbol(panelB, groupQuotes, 'X')).toBe('SOL-USDT')
  })
})
