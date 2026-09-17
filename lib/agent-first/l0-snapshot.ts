import { DEFAULT_GROUP_QUOTES, type Workspace } from '@/lib/workspace-model'
import { normalizeCryptoSymbol } from '@/lib/market-data-real-sources'
import type { PanelMeta } from '@/lib/panel-spec'
import type { FeedStatus } from '@/lib/kd-feed'
import type { HistoricalReplayState } from '@/lib/historical-replay'
import type { TradingLockState } from '@/lib/risk-gate'
import { l0StateSchema, type L0State } from './l0-schema'

type PanelInstance = Workspace['panels'][number]
type PanelType = PanelInstance['type']

export type L0SnapshotInput = {
  workspaces: Workspace[]
  activeWorkspaceId: string
  feedStatus: FeedStatus
  replayState: HistoricalReplayState | null
  tradingLock: TradingLockState
  capturedAt: number
  panelMeta: (type: PanelType) => PanelMeta
}

type Instrument = L0State['workspaces'][number]['groupQuotes']['A']

function instrumentFromCode(rawCode: string): Instrument {
  const code = rawCode.trim()
  const upperCode = code.toUpperCase()
  if (upperCode.endsWith('.SS')) return { code, venue: 'SSE' }
  if (upperCode.endsWith('.SZ')) return { code, venue: 'SZSE' }
  if (upperCode.endsWith('.BJ')) return { code, venue: 'BSE' }
  if (normalizeCryptoSymbol(code)) return { code, venue: 'BINANCE' }
  return { code, venue: 'unknown' }
}

function hasCompleteGroupQuotes(value: Workspace['groupQuotes']): value is NonNullable<Workspace['groupQuotes']> {
  return (
    value != null &&
    typeof value.A === 'string' &&
    typeof value.B === 'string' &&
    typeof value.C === 'string' &&
    typeof value.D === 'string'
  )
}

function snapshotGroupQuotes(workspace: Workspace): L0State['workspaces'][number]['groupQuotes'] {
  const groupQuotes = hasCompleteGroupQuotes(workspace.groupQuotes)
    ? workspace.groupQuotes
    : DEFAULT_GROUP_QUOTES
  return {
    A: instrumentFromCode(groupQuotes.A),
    B: instrumentFromCode(groupQuotes.B),
    C: instrumentFromCode(groupQuotes.C),
    D: instrumentFromCode(groupQuotes.D),
  }
}

function snapshotPanel(panel: PanelInstance, panelMeta: (type: PanelType) => PanelMeta) {
  const meta = panelMeta(panel.type)
  const pinnedSymbol = panel.group === null && typeof panel.config.symbol === 'string' && panel.config.symbol
    ? panel.config.symbol
    : null
  return {
    id: panel.id,
    panelType: panel.type,
    containerId: panel.containerId,
    linkGroup: panel.group,
    pinnedInstrument: pinnedSymbol ? instrumentFromCode(pinnedSymbol) : null,
    settings: { ...panel.config },
    mode: meta.lane.mode,
    tier: meta.lane.tier,
    transport: meta.lane.transport,
  }
}

function snapshotWorkspace(workspace: Workspace, panelMeta: (type: PanelType) => PanelMeta) {
  // RGL 的 Infinity 是末尾落位哨兵；JSON 快照保存等价的有限底部坐标。
  let bottom = workspace.layout.reduce((end, item) => Number.isFinite(item.y) ? Math.max(end, item.y + item.h) : end, 0)
  const layout = workspace.layout.map(({ i, x, y, w, h, minW, minH }) => {
    const top = y === Infinity ? bottom : y
    bottom = Math.max(bottom, top + h)
    return { i, x, y: top, w, h, ...(minW === undefined ? {} : { minW }), ...(minH === undefined ? {} : { minH }) }
  })
  return {
    id: workspace.id,
    name: workspace.name,
    ...(workspace.templateId === undefined ? {} : { templateId: workspace.templateId }),
    ...(workspace.universe === undefined ? {} : { universe: workspace.universe }),
    panelInstances: workspace.panels.map((panel) => snapshotPanel(panel, panelMeta)),
    containers: workspace.containers.map((container) => ({
      id: container.id,
      memberIds: [...container.memberIds],
      activeId: container.activeId,
    })),
    groupQuotes: snapshotGroupQuotes(workspace),
    layout,
  }
}

function snapshotReplay(replayState: HistoricalReplayState | null) {
  if (replayState === null) return null
  return {
    status: replayState.status,
    instrument: instrumentFromCode(replayState.symbol),
    interval: replayState.interval,
    cursor: replayState.cursor,
    windowBars: replayState.windowBars,
    playing: replayState.status === 'playing',
    stepIntervalMs: replayState.speedMs,
    candlesLoaded: replayState.candles.length,
    aggTradesTruncated: replayState.aggTradesTruncated,
  }
}

export function buildL0Snapshot(input: L0SnapshotInput): L0State {
  return l0StateSchema.parse({
    schemaVersion: 1,
    capturedAt: input.capturedAt,
    activeWorkspaceId: input.activeWorkspaceId,
    workspaces: input.workspaces.map((workspace) => snapshotWorkspace(workspace, input.panelMeta)),
    feedConnection: {
      mode: input.feedStatus.mode,
      quality: input.feedStatus.quality,
      seq: input.feedStatus.seq,
      clock: input.feedStatus.clock,
      replay: input.feedStatus.replay,
      playing: input.feedStatus.playing,
    },
    replaySession: snapshotReplay(input.replayState),
    tradingLock: {
      locked: input.tradingLock.locked,
    },
  })
}
