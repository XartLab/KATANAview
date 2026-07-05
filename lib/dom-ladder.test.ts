// dom-ladder.ts 覆盖：2.5s 自清空窗口精确边界 + 大单阈值判定 + 居中几何 + mode/pnl 循环 + 断连判定。
import { describe, expect, it } from 'vitest'
import {
  CURRENT_TRADES_STALE_WINDOW_MS,
  centerDeviationPx,
  centerScrollDelta,
  DOM_TRADER_MODES,
  domNotesStorageKey,
  filterFreshTrades,
  isFeedDisconnected,
  isLargeOrder,
  loadPersistedJson,
  nextPnlDisplayMode,
  savePersistedJson,
  type CurrentTradeEntry,
  type MinimalStorage,
} from './dom-ladder'
import { defaultDomColumnConfig, reorderDomColumn, type DomColumnConfig } from './dom-columns'

/** 内存 Storage mock：不依赖 jsdom/window.localStorage，纯 Map 实现同一份最小接口 */
function createMemoryStorage(): MinimalStorage {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  }
}

describe('CURRENT_TRADES_STALE_WINDOW_MS', () => {
  it('is exactly 2500ms per ATAS documented behaviour (not a rounded/approximate value)', () => {
    expect(CURRENT_TRADES_STALE_WINDOW_MS).toBe(2500)
  })
})

describe('filterFreshTrades (Buy/Sell Current Trades 2.5s self-clearing window)', () => {
  const mk = (atMs: number): CurrentTradeEntry => ({ price: 100, qty: 5, side: 'buy', atMs })

  it('acceptance #8: entry produced at t=0 still present at t=2400ms', () => {
    const entries = [mk(0)]
    const fresh = filterFreshTrades(entries, 2400)
    expect(fresh).toHaveLength(1)
  })

  it('acceptance #8: entry produced at t=0 is cleared by t=2600ms', () => {
    const entries = [mk(0)]
    const fresh = filterFreshTrades(entries, 2600)
    expect(fresh).toHaveLength(0)
  })

  it('boundary: exactly at the 2500ms edge is treated as expired (strict less-than)', () => {
    const entries = [mk(0)]
    expect(filterFreshTrades(entries, 2500)).toHaveLength(0)
    expect(filterFreshTrades(entries, 2499)).toHaveLength(1)
  })

  it('tolerance band (+/-50ms per acceptance criteria) both sides behave as documented', () => {
    const entries = [mk(1000)]
    expect(filterFreshTrades(entries, 1000 + 2450)).toHaveLength(1) // 2450ms elapsed, within tolerance of "still there"
    expect(filterFreshTrades(entries, 1000 + 2550)).toHaveLength(0) // 2550ms elapsed, within tolerance of "gone"
  })

  it('mixed-age batch: only entries within the window survive, order preserved', () => {
    const entries = [mk(0), mk(1000), mk(2000)]
    const fresh = filterFreshTrades(entries, 2600) // t=2600: entry at 0 (age 2600) expired, others fresh
    expect(fresh.map((e) => e.atMs)).toEqual([1000, 2000])
  })

  it('supports a custom window override for testing/tuning without touching the default', () => {
    const entries = [mk(0)]
    expect(filterFreshTrades(entries, 600, 500)).toHaveLength(0)
    expect(filterFreshTrades(entries, 400, 500)).toHaveLength(1)
  })
})

describe('isLargeOrder (大单挂单量高亮阈值判定)', () => {
  it('classifies at/above threshold as large, below as not', () => {
    expect(isLargeOrder(300, 300)).toBe(true)
    expect(isLargeOrder(301, 300)).toBe(true)
    expect(isLargeOrder(299, 300)).toBe(false)
  })

  it('zero and negative sizes are never large regardless of threshold', () => {
    expect(isLargeOrder(0, 1)).toBe(false)
    expect(isLargeOrder(-5, 1)).toBe(false)
  })
})

describe('centerScrollDelta / centerDeviationPx (Price 列居中几何)', () => {
  it('returns zero delta when the target row is already perfectly centered', () => {
    const container = { top: 0, height: 400 }
    const row = { top: 190, height: 20 } // row center = 200 = container center
    expect(centerScrollDelta(container, row)).toBe(0)
    expect(centerDeviationPx(container, row)).toBe(0)
  })

  it('returns a positive delta when the row sits below center (needs to scroll down)', () => {
    const container = { top: 0, height: 400 }
    const row = { top: 390, height: 20 } // row center = 400, container center = 200
    expect(centerScrollDelta(container, row)).toBe(200)
  })

  it('returns a negative delta when the row sits above center (needs to scroll up)', () => {
    const container = { top: 0, height: 400 }
    const row = { top: -10, height: 20 } // row center = 0, container center = 200
    expect(centerScrollDelta(container, row)).toBe(-200)
  })

  it('acceptance #5: deviation stays within 8px is representable/verifiable via this helper', () => {
    const container = { top: 100, height: 300 } // center = 250
    const row = { top: 245, height: 10 } // row center = 250 -> 0px deviation
    expect(centerDeviationPx(container, row)).toBeLessThanOrEqual(8)
    const offRow = { top: 400, height: 10 } // way off -> should exceed 8px
    expect(centerDeviationPx(container, offRow)).toBeGreaterThan(8)
  })
})

describe('DOM_TRADER_MODES (四态 mode)', () => {
  it('exposes exactly the four modes from dom-ladder.md section D', () => {
    expect(DOM_TRADER_MODES.map((m) => m.id)).toEqual([
      'onlyDom',
      'liquidityMap',
      'orderflowEclipses',
      'orderflowBlocks',
    ])
  })

  it('every mode has a non-empty human label', () => {
    for (const m of DOM_TRADER_MODES) {
      expect(m.label.length).toBeGreaterThan(0)
    }
  })
})

describe('nextPnlDisplayMode (trading.pnlDisplay 三态循环)', () => {
  it('cycles ticks -> cash -> percent -> ticks', () => {
    expect(nextPnlDisplayMode('ticks')).toBe('cash')
    expect(nextPnlDisplayMode('cash')).toBe('percent')
    expect(nextPnlDisplayMode('percent')).toBe('ticks')
  })
})

describe('isFeedDisconnected (断连判定)', () => {
  it('reports not disconnected when no frame has ever been observed (empty/loading state, not disconnected state)', () => {
    expect(isFeedDisconnected(null, 10_000, 3000)).toBe(false)
  })

  it('reports connected while within the threshold window', () => {
    expect(isFeedDisconnected(1000, 1000 + 2999, 3000)).toBe(false)
  })

  it('reports disconnected once elapsed time exceeds the threshold', () => {
    expect(isFeedDisconnected(1000, 1000 + 3001, 3000)).toBe(true)
  })
})

describe('loadPersistedJson / savePersistedJson (localStorage 列配置持久化)', () => {
  it('round-trips a DomColumnConfig through save then load', () => {
    const storage = createMemoryStorage()
    const config = reorderDomColumn(defaultDomColumnConfig(), 'price', 3)
    savePersistedJson(storage, 'test-key', config)
    const loaded = loadPersistedJson<DomColumnConfig>(storage, 'test-key')
    expect(loaded).toEqual(config)
  })

  it('acceptance #9: three different reorder sequences each restore identically after a simulated reload', () => {
    const storage = createMemoryStorage()
    const sequences: DomColumnConfig[] = [
      reorderDomColumn(defaultDomColumnConfig(), 'price', 0),
      reorderDomColumn(reorderDomColumn(defaultDomColumnConfig(), 'asks', 1), 'bids', 5),
      reorderDomColumn(defaultDomColumnConfig(), 'queue', 2),
    ]
    for (const seq of sequences) {
      savePersistedJson(storage, 'dom-columns', seq)
      // "simulated reload": a fresh load call with no in-memory reference to `seq`
      const restored = loadPersistedJson<DomColumnConfig>(storage, 'dom-columns')
      expect(restored).toEqual(seq)
    }
  })

  it('returns null for a missing key instead of throwing', () => {
    const storage = createMemoryStorage()
    expect(loadPersistedJson(storage, 'never-written')).toBeNull()
  })

  it('returns null for corrupted JSON instead of throwing', () => {
    const storage = createMemoryStorage()
    storage.setItem('bad-key', '{not valid json')
    expect(loadPersistedJson(storage, 'bad-key')).toBeNull()
  })

  it('swallows storage.setItem exceptions (e.g. quota exceeded) without throwing', () => {
    const throwingStorage: MinimalStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(() => savePersistedJson(throwingStorage, 'k', { a: 1 })).not.toThrow()
  })
})

describe('domNotesStorageKey', () => {
  it('namespaces notes storage per symbol so different symbols never collide', () => {
    expect(domNotesStorageKey('AAPL')).not.toBe(domNotesStorageKey('BTC-USDT'))
    expect(domNotesStorageKey('AAPL')).toContain('AAPL')
  })
})
