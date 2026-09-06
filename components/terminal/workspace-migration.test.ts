// v1 -> v2 存档迁移覆盖：断言"无损"——layout 坐标 / 面板可见性 / id 全部保留，
// 不因升级 schema 丢失用户已保存的布局（issue #6 验收要求：迁移必须无损）。

import { describe, expect, it } from 'vitest'
import type { Layout } from 'react-grid-layout/legacy'
import type { PanelInstance } from './panel-registry'
import {
  isLegacyV1Shape,
  migrateFootprintPanels,
  migrateWorkspaceV1ToV2,
  migrateWorkspacesV1ToV2,
  normalizeStoredWorkspace,
  normalizeWorkspaceGroups,
  type LegacyWorkspaceV1,
} from './workspace-migration'

function legacyWorkspace(overrides: Partial<LegacyWorkspaceV1> = {}): LegacyWorkspaceV1 {
  return {
    id: 'ws-1',
    name: 'Live Market',
    panels: [
      { id: 'watchlist-1', type: 'watchlist' },
      { id: 'footprint-1', type: 'footprint' },
    ],
    layout: [
      { i: 'watchlist-1', x: 0, y: 0, w: 3, h: 16 },
      { i: 'footprint-1', x: 3, y: 0, w: 5, h: 16 },
    ] as Layout,
    ...overrides,
  }
}

describe('migrateWorkspaceV1ToV2', () => {
  it('turns every legacy panel into a single-tab container in place (group A, empty config)', () => {
    const legacy = legacyWorkspace()
    const migrated = migrateWorkspaceV1ToV2(legacy)

    expect(migrated.panels).toHaveLength(2)
    for (const p of migrated.panels) {
      expect(p.group).toBe('A')
      expect(p.config).toEqual({})
      expect(p.containerId).toBe(p.id) // 容器 id = 旧面板 id（无损映射的关键）
    }

    expect(migrated.containers).toHaveLength(2)
    for (const c of migrated.containers) {
      expect(c.memberIds).toHaveLength(1)
      expect(c.activeId).toBe(c.memberIds[0])
    }
  })

  it('is lossless: every original panel id/type survives, and layout coordinates are untouched', () => {
    const legacy = legacyWorkspace()
    const migrated = migrateWorkspaceV1ToV2(legacy)

    // 面板 id/type 逐一对应，无丢失无重排
    expect(migrated.panels.map((p) => ({ id: p.id, type: p.type }))).toEqual(legacy.panels)
    // layout 数组原样复用（同引用即可证明零改写：坐标/宽高一个字段都没碰）
    expect(migrated.layout).toEqual(legacy.layout)
    expect(migrated.layout).toBe(legacy.layout)
  })

  it('preserves workspace id, name, universe, and caseId', () => {
    const legacy = legacyWorkspace({ universe: 'crypto', caseId: 'btc-orderflow-demo' })
    const migrated = migrateWorkspaceV1ToV2(legacy)
    expect(migrated.id).toBe(legacy.id)
    expect(migrated.name).toBe(legacy.name)
    expect(migrated.universe).toBe('crypto')
    expect(migrated.caseId).toBe('btc-orderflow-demo')
  })

  it('handles an empty-panels legacy workspace (blank workspace) without throwing', () => {
    const legacy = legacyWorkspace({ panels: [], layout: [] })
    const migrated = migrateWorkspaceV1ToV2(legacy)
    expect(migrated.panels).toEqual([])
    expect(migrated.containers).toEqual([])
    expect(migrated.layout).toEqual([])
  })

  it('every container id in the migrated result has a matching layout item (no orphaned containers)', () => {
    const legacy = legacyWorkspace()
    const migrated = migrateWorkspaceV1ToV2(legacy)
    const layoutIds = new Set(migrated.layout.map((l: Layout[number]) => l.i))
    for (const c of migrated.containers) {
      expect(layoutIds.has(c.id)).toBe(true)
    }
  })
})

describe('migrateWorkspacesV1ToV2 (batch)', () => {
  it('migrates multiple workspaces independently, preserving order and per-workspace isolation', () => {
    const a = legacyWorkspace({ id: 'ws-a', panels: [{ id: 'chart-1', type: 'chart' }], layout: [{ i: 'chart-1', x: 0, y: 0, w: 4, h: 10 }] as Layout })
    const b = legacyWorkspace({ id: 'ws-b', panels: [{ id: 'news-1', type: 'news' }], layout: [{ i: 'news-1', x: 4, y: 0, w: 4, h: 10 }] as Layout })

    const migrated = migrateWorkspacesV1ToV2([a, b])

    expect(migrated).toHaveLength(2)
    expect(migrated[0].id).toBe('ws-a')
    expect(migrated[1].id).toBe('ws-b')
    expect(migrated[0].panels[0].containerId).toBe('chart-1')
    expect(migrated[1].panels[0].containerId).toBe('news-1')
  })
})

describe('isLegacyV1Shape', () => {
  it('detects v1 shape: panels missing containerId', () => {
    const v1 = [legacyWorkspace()]
    expect(isLegacyV1Shape(v1)).toBe(true)
  })

  it('detects v2 shape (has containerId) as not-legacy', () => {
    const v2 = [
      {
        id: 'ws-1',
        panels: [{ id: 'a', type: 'chart', containerId: 'ct-a', group: 'A', config: {} }],
      },
    ]
    expect(isLegacyV1Shape(v2)).toBe(false)
  })

  it('treats an empty workspaces array as not-legacy (nothing to migrate)', () => {
    expect(isLegacyV1Shape([])).toBe(false)
  })

  it('treats a workspace with an empty panels array as legacy (migration would be a no-op identity anyway)', () => {
    const v1Blank = [{ id: 'ws-1', panels: [] }]
    expect(isLegacyV1Shape(v1Blank)).toBe(true)
  })

  it('rejects non-array input', () => {
    expect(isLegacyV1Shape(null)).toBe(false)
    expect(isLegacyV1Shape(undefined)).toBe(false)
    expect(isLegacyV1Shape({})).toBe(false)
    expect(isLegacyV1Shape('not-an-array')).toBe(false)
  })
})

// 联动组字段防御性归一化（issue #7 验收要求："旧档无 linkGroup = 独立，读档不炸，加迁移测试"）
describe('normalizeWorkspaceGroups', () => {
  it('is a pure no-op (same reference) on an already-clean v2+groupQuotes workspace', () => {
    const ws = {
      panels: [{ group: 'A' as const }, { group: null }],
      groupQuotes: { A: 'BTC-USDT', B: 'ETH-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' },
    }
    expect(normalizeWorkspaceGroups(ws, 'FALLBACK')).toBe(ws)
  })

  it('downgrades a panel with a missing group field to independent (null), not to A', () => {
    const ws = {
      panels: [{} as { group?: unknown }],
      groupQuotes: { A: 'BTC-USDT', B: 'ETH-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' },
    }
    const next = normalizeWorkspaceGroups(ws, 'FALLBACK')
    expect(next.panels[0].group).toBe(null)
  })

  it('downgrades a panel with an invalid/garbage group value to independent (null)', () => {
    const ws = {
      panels: [{ group: 'Z' }, { group: 42 }, { group: 'a' /* lowercase, not valid */ }],
      groupQuotes: { A: 'BTC-USDT', B: 'ETH-USDT', C: 'SOL-USDT', D: 'DOGE-USDT' },
    }
    const next = normalizeWorkspaceGroups(ws, 'FALLBACK')
    expect(next.panels.every((p) => p.group === null)).toBe(true)
  })

  it('leaves valid A/B/C/D/null groups untouched', () => {
    const ws = {
      panels: [{ group: 'A' }, { group: 'B' }, { group: 'C' }, { group: 'D' }, { group: null }],
      groupQuotes: { A: 'X', B: 'X', C: 'X', D: 'X' },
    }
    const next = normalizeWorkspaceGroups(ws, 'FALLBACK')
    expect(next.panels.map((p) => p.group)).toEqual(['A', 'B', 'C', 'D', null])
  })

  it('fills in a missing groupQuotes field using the fallback symbol for all four groups (does not crash reading it)', () => {
    // no groupQuotes at all — pre-issue-#7 v2 archive shape
    const ws: { panels: { group: 'A' }[]; groupQuotes?: { A: string; B: string; C: string; D: string } } = {
      panels: [{ group: 'A' }],
    }
    const next = normalizeWorkspaceGroups(ws, 'AAPL')
    expect(next.groupQuotes).toEqual({ A: 'AAPL', B: 'AAPL', C: 'AAPL', D: 'AAPL' })
  })

  it('fills in a partially-corrupt groupQuotes (missing a group key) rather than leaving a hole', () => {
    const ws = {
      panels: [{ group: 'A' as const }],
      groupQuotes: { A: 'BTC-USDT', B: 'ETH-USDT' } as unknown as {
        A: string
        B: string
        C: string
        D: string
      },
    }
    const next = normalizeWorkspaceGroups(ws, 'FALLBACK')
    expect(next.groupQuotes).toEqual({ A: 'FALLBACK', B: 'FALLBACK', C: 'FALLBACK', D: 'FALLBACK' })
  })

  it('does not mutate the input object (pure function)', () => {
    const ws = { panels: [{ group: 'bogus' }] }
    const frozenPanels = ws.panels
    normalizeWorkspaceGroups(ws, 'FALLBACK')
    expect(ws.panels).toBe(frozenPanels)
    expect(ws.panels[0].group).toBe('bogus') // 原对象没被原地改写
  })
})

describe('normalizeStoredWorkspace', () => {
  it('defaults legacy archives without theme or filters to dark and an empty filter map', () => {
    const legacy = {
      id: 'legacy',
      name: '旧工作区',
      panels: [{ group: 'A' as const }],
      containers: [],
      layout: [],
      universe: 'all' as const,
    }

    const normalized = normalizeStoredWorkspace(legacy, 'BTC-USDT')

    expect(normalized).toMatchObject({
      id: 'legacy',
      name: '旧工作区',
      theme: 'dark',
      filters: {},
      universe: 'all',
    })
  })

  it('falls back to dark for an unsupported archived theme', () => {
    const normalized = normalizeStoredWorkspace(
      { panels: [{ group: 'A' as const }], theme: 'sepia', filters: {} },
      'BTC-USDT',
    )

    expect(normalized.theme).toBe('dark')
  })

  it('preserves unknown serializable filter keys and values', () => {
    const filters = {
      futureUniverse: ['BTC-USDT', 'ETH-USDT'],
      minimumLiquidity: 25,
      includePreMarket: true,
    }
    const normalized = normalizeStoredWorkspace(
      { panels: [{ group: 'A' as const }], theme: 'tv', filters },
      'BTC-USDT',
    )

    expect(normalized.theme).toBe('tv')
    expect(normalized.filters).toEqual(filters)
  })
})

// 旧足迹图（lightweight-charts 渲染器）→ 订单流图（packages/ofc）。
// 关键是「原地换类型」：id / containerId / group 必须逐字保留，否则 layout 的 `i` 键对不上，
// 用户已保存的坐标与 tab 栈会全部错位。
describe('migrateFootprintPanels', () => {
  const panels: PanelInstance[] = [
    { id: 'footprint-1', type: 'footprint', containerId: 'ct-footprint-1', group: 'B', config: { showPoc: false, barWidth: 22 } },
    { id: 'orderbook-1', type: 'orderbook', containerId: 'ct-orderbook-1', group: 'A', config: {} },
  ]

  it('原地把 footprint 换成 orderflowchart，id / containerId / group 逐字不变', () => {
    const { workspace, converted } = migrateFootprintPanels({ panels })

    expect(converted).toBe(1)
    expect(workspace.panels[0]).toEqual({
      id: 'footprint-1',
      type: 'orderflowchart',
      containerId: 'ct-footprint-1',
      group: 'B',
      config: {},
    })
  })

  it('不碰其它类型的面板，且原对象引用保持不变', () => {
    const { workspace } = migrateFootprintPanels({ panels })

    expect(workspace.panels[1]).toBe(panels[1])
  })

  it('没有 footprint 时原样返回同一个对象（converted = 0）', () => {
    const input = { panels: [panels[1]] }
    const { workspace, converted } = migrateFootprintPanels(input)

    expect(converted).toBe(0)
    expect(workspace).toBe(input)
  })

  it('幂等：对迁移结果再跑一次不会再改动任何东西', () => {
    const once = migrateFootprintPanels({ panels })
    const twice = migrateFootprintPanels(once.workspace)

    expect(twice.converted).toBe(0)
    expect(twice.workspace).toBe(once.workspace)
  })

  it('保留 workspace 上的其它字段（layout / name 等不受影响）', () => {
    const layout: Layout = [{ i: 'ct-footprint-1', x: 3, y: 18, w: 6, h: 18 }]
    const { workspace } = migrateFootprintPanels({ id: 'ws-1', name: '工作区 1', panels, layout })

    expect(workspace.id).toBe('ws-1')
    expect(workspace.name).toBe('工作区 1')
    expect(workspace.layout).toBe(layout)
  })
})
