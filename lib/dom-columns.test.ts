// dom-columns.ts 覆盖：schema 完整性 + add/remove/reorder 纯函数（不可变性 + 幂等性）。
import { describe, expect, it } from 'vitest'
import {
  addDomColumn,
  DOM_COLUMN_DEFINITIONS,
  defaultDomColumnConfig,
  removeDomColumn,
  reorderDomColumn,
  visibleDomColumnDefinitions,
  type DomColumnId,
} from './dom-columns'

const ALL_IDS = Object.keys(DOM_COLUMN_DEFINITIONS) as DomColumnId[]

describe('DOM_COLUMN_DEFINITIONS schema completeness', () => {
  // 13 个 ATAS dom-ladder.md 出厂列 + Phase 2.1 新增 7 个 DOM 信号列（OBI/Spoof/吸收/墙单/缺口/主动/Δ）
  const ATAS_IDS: DomColumnId[] = [
    'price',
    'bids',
    'asks',
    'bidAskLadder',
    'myOrders',
    'latestTrade',
    'depthChanges',
    'liquidityMap',
    'orderFlow',
    'footprint',
    'rollingFootprint',
    'pnlOrders',
    'queue',
  ]
  const SIGNAL_IDS: DomColumnId[] = ['obi', 'spoofing', 'absorption', 'walls', 'gaps', 'aggression', 'domDelta']

  it('covers the 13 ATAS ids + 7 Phase 2.1 signal ids', () => {
    expect(ALL_IDS).toHaveLength(ATAS_IDS.length + SIGNAL_IDS.length)
    for (const id of ATAS_IDS) expect(DOM_COLUMN_DEFINITIONS[id]).toBeTruthy()
    for (const id of SIGNAL_IDS) expect(DOM_COLUMN_DEFINITIONS[id]).toBeTruthy()
  })

  it('signal columns declare requiresOrderflow and default hidden (Phase 2.1)', () => {
    for (const id of SIGNAL_IDS) {
      expect(DOM_COLUMN_DEFINITIONS[id].requiresOrderflow).toBe(true)
      expect(DOM_COLUMN_DEFINITIONS[id].visibleByDefault).toBe(false)
      expect(DOM_COLUMN_DEFINITIONS[id].requiresTrading).toBe(false)
    }
  })

  it('every definition has positive width bounds and a valid align value', () => {
    for (const id of ALL_IDS) {
      const def = DOM_COLUMN_DEFINITIONS[id]
      expect(def.defaultWidth).toBeGreaterThan(0)
      expect(def.minWidth).toBeGreaterThan(0)
      expect(def.defaultWidth).toBeGreaterThanOrEqual(def.minWidth)
      expect(['left', 'center', 'right']).toContain(def.align)
      expect(def.label).toBeTruthy()
    }
  })

  it('trading-gated columns (myOrders/pnlOrders) declare requiresTrading', () => {
    expect(DOM_COLUMN_DEFINITIONS.myOrders.requiresTrading).toBe(true)
    expect(DOM_COLUMN_DEFINITIONS.pnlOrders.requiresTrading).toBe(true)
    expect(DOM_COLUMN_DEFINITIONS.price.requiresTrading).toBe(false)
  })

  it('footprint/rollingFootprint DOM-embedded columns are not visible by default (per dom-ladder.md: not implemented)', () => {
    expect(DOM_COLUMN_DEFINITIONS.footprint.visibleByDefault).toBe(false)
    expect(DOM_COLUMN_DEFINITIONS.rollingFootprint.visibleByDefault).toBe(false)
  })
})

describe('defaultDomColumnConfig', () => {
  it('only includes columns marked visibleByDefault, in the canonical order', () => {
    const config = defaultDomColumnConfig()
    for (const id of config.visible) {
      expect(DOM_COLUMN_DEFINITIONS[id].visibleByDefault).toBe(true)
    }
    expect(config.order).toEqual(ALL_IDS)
  })
})

describe('addDomColumn / removeDomColumn', () => {
  it('adds a column not currently visible, without mutating the input', () => {
    const config = defaultDomColumnConfig()
    const before = { ...config, visible: [...config.visible] }
    const next = addDomColumn(config, 'liquidityMap')
    expect(next.visible).toContain('liquidityMap')
    expect(config).toEqual(before) // 不可变性
  })

  it('is idempotent when adding an already-visible column (returns same reference)', () => {
    const config = defaultDomColumnConfig()
    const next = addDomColumn(config, config.visible[0])
    expect(next).toBe(config)
  })

  it('removes a visible column, without mutating the input', () => {
    const config = addDomColumn(defaultDomColumnConfig(), 'queue')
    const next = removeDomColumn(config, 'queue')
    expect(next.visible).not.toContain('queue')
    expect(config.visible).toContain('queue') // 原对象不变
  })

  it('is idempotent when removing a column that is not visible (returns same reference)', () => {
    const config = defaultDomColumnConfig()
    const next = removeDomColumn(config, 'queue') // not visible by default
    expect(next).toBe(config)
  })
})

describe('reorderDomColumn', () => {
  it('moves a column to the target index within the full order array', () => {
    const config = defaultDomColumnConfig()
    const next = reorderDomColumn(config, 'price', 5)
    expect(next.order.indexOf('price')).toBe(5)
    expect(next.order).toHaveLength(config.order.length)
  })

  it('clamps out-of-range target indices instead of throwing', () => {
    const config = defaultDomColumnConfig()
    const next = reorderDomColumn(config, 'price', 9999)
    expect(next.order.indexOf('price')).toBe(config.order.length - 1)
  })

  it('is a no-op (same reference) for an unknown column id', () => {
    const config = defaultDomColumnConfig()
    const next = reorderDomColumn(config, 'not-a-real-column' as DomColumnId, 0)
    expect(next).toBe(config)
  })

  it('does not mutate the input config', () => {
    const config = defaultDomColumnConfig()
    const before = [...config.order]
    reorderDomColumn(config, 'asks', 0)
    expect(config.order).toEqual(before)
  })
})

describe('visibleDomColumnDefinitions', () => {
  it('returns definitions in order, filtered to only visible columns', () => {
    const config = defaultDomColumnConfig()
    const defs = visibleDomColumnDefinitions(config)
    expect(defs.map((d) => d.id)).toEqual(config.order.filter((id) => config.visible.includes(id)))
  })
})
