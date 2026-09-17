import { describe, expect, it } from 'vitest'
import schemaDocument from '../../docs/agent-first/L0-state.schema.json'
import { buildL0Snapshot, type L0SnapshotInput } from './l0-snapshot'
import {
  accountKindSchema,
  evidenceKindSchema,
  feedModeSchema,
  l0StateSchema,
  linkGroupSchema,
  panelModeSchema,
  panelTierSchema,
  panelTransportSchema,
} from './l0-schema'

type Workspace = L0SnapshotInput['workspaces'][number]
type PanelMeta = ReturnType<L0SnapshotInput['panelMeta']>
type HistoricalReplayState = NonNullable<L0SnapshotInput['replayState']>
type FeedStatus = L0SnapshotInput['feedStatus']
type TradingLockState = L0SnapshotInput['tradingLock']

const panelMeta: PanelMeta = {
  label: 'test',
  icon: 'T',
  w: 4,
  h: 4,
  minW: 1,
  minH: 1,
  lane: {
    mode: 'FIXTURE',
    tier: 'HOT',
    transport: 'kd-feed',
  },
}

const workspace = (id: string, panels: Workspace['panels'], groupQuotes?: Workspace['groupQuotes']): Workspace => ({
  id,
  name: id === 'ws-1' ? 'Primary' : 'Secondary',
  panels,
  containers: panels.map((panel) => ({
    id: panel.containerId,
    memberIds: [panel.id],
    activeId: panel.id,
  })),
  layout: [],
  theme: 'dark',
  filters: {},
  universe: 'all',
  groupQuotes,
})

const feedStatus: FeedStatus = {
  mode: 'REPLAY',
  protocol: 'kd-protocol v0',
  seq: 42,
  clock: 2,
  quality: 'LIVE',
  replay: true,
  playing: true,
}

const replayState: HistoricalReplayState = {
  status: 'playing',
  symbol: 'BTC-USDT',
  exchangeSymbol: 'BTCUSDT',
  interval: '1m',
  candles: [],
  aggTrades: [],
  aggTradesTruncated: true,
  cursor: 7,
  windowBars: 5,
  speedMs: 250,
  source: 'binance-usds-m-futures',
  sequence: 3,
}

const tradingLock: TradingLockState = { locked: true, mode: 'PAPER' }

function buildFixture() {
  const firstPanel = { id: 'p-1', type: 'watchlist' as const, containerId: 'c-1', group: 'A' as const, config: {} }
  const pinnedPanel = {
    id: 'p-2',
    type: 'tvterminal' as const,
    containerId: 'c-2',
    group: null,
    config: { symbol: '600519.SS', layout: 'compact' },
  }
  const thirdPanel = { id: 'p-3', type: 'orderbook' as const, containerId: 'c-3', group: 'B' as const, config: { levels: 10 } }
  return buildL0Snapshot({
    workspaces: [workspace('ws-1', [firstPanel, pinnedPanel], { A: 'AAPL', B: 'BTC-USDT', C: '600519.SS', D: '830799.BJ' }), workspace('ws-2', [thirdPanel])],
    activeWorkspaceId: 'ws-1',
    feedStatus,
    replayState,
    tradingLock,
    capturedAt: 1_758_096_000_000,
    panelMeta: () => panelMeta,
  })
}

type SchemaDocument = {
  required: string[]
  $defs: Record<string, { properties?: Record<string, { enum?: unknown[] }> }>
}

const document = schemaDocument as SchemaDocument

function schemaEnum(definition: string, property: string): unknown[] {
  return document.$defs[definition].properties?.[property]?.enum ?? []
}

function zodValues(schema: { options: readonly unknown[] }): unknown[] {
  return [...schema.options]
}

describe('L0 snapshot contract', () => {
  it('projects workspaces, replay, feed, and lock into the JSON contract', () => {
    const snapshot = buildFixture()
    const result = l0StateSchema.safeParse(snapshot)

    expect(result.success).toBe(true)
    expect(snapshot.workspaces).toHaveLength(2)
    expect(snapshot.workspaces.flatMap((item) => item.panelInstances)).toHaveLength(3)
    expect(snapshot.workspaces[0].panelInstances[1].pinnedInstrument).toEqual({ code: '600519.SS', venue: 'SSE' })
    expect(snapshot.replaySession?.playing).toBe(true)
    expect(snapshot.tradingLock.locked).toBe(true)
  })

  it('keeps required keys and enum values aligned with the JSON schema', () => {
    for (const key of document.required) expect(Object.keys(l0StateSchema.shape)).toContain(key)

    expect(zodValues(panelModeSchema)).toEqual(schemaEnum('面板实例', 'mode'))
    expect(zodValues(panelTierSchema)).toEqual(schemaEnum('面板实例', 'tier'))
    expect(zodValues(panelTransportSchema)).toEqual(schemaEnum('面板实例', 'transport'))
    expect(l0StateSchema.shape.workspaces).toBeDefined()
    const zodLinkGroupValues = [...linkGroupSchema.options[0].options, null]
    expect(zodLinkGroupValues).toEqual(schemaEnum('面板实例', 'linkGroup'))
    expect(zodValues(feedModeSchema)).toEqual(schemaEnum('行情连接', 'mode'))
    expect(zodValues(accountKindSchema)).toEqual(schemaEnum('交易账户', 'kind'))
    expect(zodValues(evidenceKindSchema)).toEqual(schemaEnum('运行证据', 'kind'))
    expect(linkGroupSchema.safeParse(null).success).toBe(true)
    expect(linkGroupSchema.safeParse('E').success).toBe(false)
  })

  it('rejects invalid link groups and missing trading locks', () => {
    const snapshot = buildFixture()
    const invalidGroup = structuredClone(snapshot)
    ;(invalidGroup.workspaces[0].panelInstances[0] as { linkGroup: unknown }).linkGroup = 'E'
    expect(l0StateSchema.safeParse(invalidGroup).success).toBe(false)

    const withoutTradingLock = Object.fromEntries(Object.entries(snapshot).filter(([key]) => key !== 'tradingLock'))
    expect(l0StateSchema.safeParse(withoutTradingLock).success).toBe(false)
  })

  it('保留布局坐标和可选尺寸，兼容没有 layout 的旧快照', () => {
    const ws = workspace('ws-layout', [])
    ws.layout = [{ i: 'c-1', x: 1.5, y: 2, w: 6, h: 8, minW: 3, minH: 4, static: true }]
    const snapshot = buildL0Snapshot({ workspaces: [ws], activeWorkspaceId: ws.id, feedStatus, replayState, tradingLock, capturedAt: 1, panelMeta: () => panelMeta })
    expect(snapshot.workspaces[0].layout).toEqual([{ i: 'c-1', x: 1.5, y: 2, w: 6, h: 8, minW: 3, minH: 4 }])
    delete snapshot.workspaces[0].layout
    expect(l0StateSchema.parse(snapshot)).toEqual(snapshot)
    const item = { i: 'c-1', x: 0, y: 0, w: 6, h: 8 }
    snapshot.workspaces[0].layout = [item]
    expect(l0StateSchema.parse(snapshot).workspaces[0].layout).toEqual([item])
    expect(l0StateSchema.safeParse({ ...snapshot, workspaces: [{ ...snapshot.workspaces[0], layout: [{ ...item, unknown: true }] }] }).success).toBe(false)
    expect(schemaDocument.$defs['工作区'].required).not.toContain('layout')
    expect(schemaDocument.$defs['工作区'].properties.layout.items.$ref).toBe('#/$defs/布局项')
  })

  it('把 RGL 末尾哨兵落成可往返 JSON 的布局，且不修改 GUI 输入', () => {
    const ws = workspace('ws-layout', [])
    ws.layout = [{ i: 'existing', x: 0, y: 3, w: 4, h: 10 }, { i: 'new', x: 0, y: Infinity, w: 6, h: 8 }]
    const snapshot = buildL0Snapshot({ workspaces: [ws], activeWorkspaceId: ws.id, feedStatus, replayState, tradingLock, capturedAt: 1, panelMeta: () => panelMeta })
    expect(snapshot.workspaces[0].layout?.[1]).toEqual({ i: 'new', x: 0, y: 13, w: 6, h: 8 })
    expect(l0StateSchema.parse(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot)
    expect(ws.layout[1].y).toBe(Infinity)
  })
})
