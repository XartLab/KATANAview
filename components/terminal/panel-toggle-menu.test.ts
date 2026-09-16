import { describe, expect, it, vi } from 'vitest'

// Registry imports the orderflow panel, whose optional renderer package is unrelated
// to these pure discovery tests. Keep the test deterministic when that package is
// being edited by another workstream.
// 只替身引擎类（避免 canvas/WebGPU 初始化），其余导出（CLUSTER_KIND_ORDER / HEAT_SCHEMES / OFC_DEFAULT_OPTIONS …）
// 保留真实值——lib/orderflow-chart-settings.ts 在模块加载期就读它们。
vi.mock('@katana/ofc', async (importOriginal) => ({ ...(await importOriginal<typeof import('@katana/ofc')>()), OrderflowChartEngine: class {} }))
import { PANEL_SPECS } from './panel-registry'
import {
  PANEL_CATEGORIES,
  panelDiscoveryEntries,
  panelDiscoveryGroups,
  resetPanelDiscoveryFilters,
} from './panel-toggle-menu'

describe('panel discovery entries', () => {
  it('exposes every registered panel exactly once in the unfiltered view', () => {
    const entries = panelDiscoveryEntries()

    expect(entries).toHaveLength(PANEL_SPECS.length)
    expect(new Set(entries.map((entry) => entry.type)).size).toBe(PANEL_SPECS.length)
  })

  it('keeps the registry instance contract available to add callers', () => {
    const ticket = panelDiscoveryEntries().find((entry) => entry.type === 'ticket')
    const order = panelDiscoveryEntries().find((entry) => entry.type === 'order')

    expect(ticket?.multiInstance).toBe(true)
    expect(order?.multiInstance).toBe(false)
  })

  it('searches labels, stable types, and GO bar aliases case-insensitively', () => {
    expect(panelDiscoveryEntries('  footprint  ').map((entry) => entry.type)).toEqual(['footprint'])
    expect(panelDiscoveryEntries('orderflowdebug').map((entry) => entry.type)).toEqual(['orderflowdebug'])
    expect(panelDiscoveryEntries('  OFDEBUG ').map((entry) => entry.type)).toEqual(['orderflowdebug'])
  })

  it('filters entries to the selected category without changing registry order', () => {
    const entries = panelDiscoveryEntries('', '交易')

    expect(entries.length).toBeGreaterThan(0)
    expect(entries.every((entry) => entry.category === '交易')).toBe(true)
    expect(entries.map((entry) => entry.type)).toContain('ticket')
    expect(entries.map((entry) => entry.type)).not.toContain('chart')
  })

  it('keeps every registered type discoverable, including the deterministic fallback category', () => {
    const entries = panelDiscoveryEntries()

    expect(entries.map((entry) => entry.type)).toEqual(PANEL_SPECS.map((spec) => spec.type))
    expect(entries.every((entry) => entry.category.length > 0)).toBe(true)
  })
})

describe('panel discovery groups', () => {
  it('returns only non-empty category groups and preserves category order', () => {
    const groups = panelDiscoveryGroups()

    expect(groups.map((group) => group.label)).toEqual(PANEL_CATEGORIES.slice(1))
    expect(groups.every((group) => group.entries.length > 0)).toBe(true)
  })

  it('combines search and category filtering', () => {
    const groups = panelDiscoveryGroups('vbt', '分析')

    expect(groups).toHaveLength(1)
    expect(groups[0]?.label).toBe('分析')
    expect(groups[0]?.entries.map((entry) => entry.type)).toEqual([
      'vbtstats',
      'vbtsweep',
      'vbtmonthly',
      'vbtmaemfe',
    ])
  })

  it('resets both filters for every close path', () => {
    expect(resetPanelDiscoveryFilters()).toEqual({ query: '', category: '全部' })
  })
})
