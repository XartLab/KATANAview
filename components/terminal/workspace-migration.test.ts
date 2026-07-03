// v1 -> v2 存档迁移覆盖：断言"无损"——layout 坐标 / 面板可见性 / id 全部保留，
// 不因升级 schema 丢失用户已保存的布局（issue #6 验收要求：迁移必须无损）。

import { describe, expect, it } from 'vitest'
import type { Layout } from 'react-grid-layout/legacy'
import {
  isLegacyV1Shape,
  migrateWorkspaceV1ToV2,
  migrateWorkspacesV1ToV2,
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
    const layoutIds = new Set(migrated.layout.map((l) => l.i))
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
