// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PANEL_META, type PanelType } from '@/lib/panel-meta'
import { buildL0Snapshot, type L0SnapshotInput } from '@/lib/agent-first/l0-snapshot'
import {
  applyPanelOpen, applyPanelClose, applyPanelActivate, applyPanelMove,
  applyPanelSplit, applyPanelConfigure, applyPanelSetGroup, applyPanelPinSymbol,
} from '@/lib/agent-first/verbs/panel-state'
import { Terminal } from './terminal'

type Workspaces = L0SnapshotInput['workspaces']
type PanelProps = {
  container: { id: string }
  onAddTab: (containerId: string, type: PanelType) => void
  onCloseTab: (instanceId: string) => void
  onSetActiveTab: (containerId: string, instanceId: string) => void
  onMoveTab: (instanceId: string, targetContainerId: string) => void
  onSplitTab: (instanceId: string) => void
  onConfigChange: (instanceId: string, config: Record<string, unknown>) => void
  onChangeGroup: (instanceId: string, group: Workspaces[number]['panels'][number]['group']) => void
  onPinSymbol: (instanceId: string, symbol: string) => void
}
const observed = vi.hoisted(() => new Map<string, PanelProps>())

// 捕获真实 Terminal → Dashboard 传给 PanelContainer 的回调，不另造状态更新器。
vi.mock('./panel-container', () => ({ PanelContainer: (props: PanelProps) => {
  const containerId = props.container.id
  observed.set(containerId, props)
  return null
} }))
vi.mock('react-grid-layout/legacy', () => ({ default: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
vi.mock('./command-bar', () => ({ CommandBar: () => null }))
vi.mock('./ticker-tape', () => ({ TickerTape: () => null }))
vi.mock('./market-case-ribbon', () => ({ MarketCaseRibbon: () => null }))
vi.mock('./replay-control-bar', () => ({ ReplayControlBar: () => null }))
vi.mock('./historical-replay-bar', () => ({ HistoricalReplayBar: () => null }))

const storageKey = 'terminal-workspaces-v2'
const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

function initialWorkspaces(): Workspaces {
  const workspace: Workspaces[number] = {
    id: 'ws-1', name: '面板平价', theme: 'dark', filters: {}, universe: 'all',
    groupQuotes: { A: 'AAPL', B: 'BTC-USDT', C: '600519.SS', D: 'ETH-USDT' },
    panels: [
      { id: 'p-1', type: 'chart', containerId: 'c-1', group: 'B', config: { interval: '5m', retained: true } },
      { id: 'p-2', type: 'tape', containerId: 'c-1', group: null, config: { symbol: 'ETH-USDT' } },
      { id: 'p-3', type: 'watchlist', containerId: 'c-2', group: 'A', config: {} },
    ],
    containers: [
      { id: 'c-1', memberIds: ['p-1', 'p-2'], activeId: 'p-1' },
      { id: 'c-2', memberIds: ['p-3'], activeId: 'p-3' },
    ],
    layout: [
      { i: 'c-1', x: 0, y: 0, w: 6, h: 16, minW: 3, minH: 8, static: true },
      { i: 'c-2', x: 6, y: 0, w: 3, h: 13, minW: 2, minH: 6 },
    ],
  }
  return [workspace]
}

function storedWorkspaces(): Workspaces {
  return JSON.parse(localStorage.getItem(storageKey)!).workspaces
}

function snapshot(workspaces: Workspaces) {
  return buildL0Snapshot({
    workspaces, activeWorkspaceId: 'ws-1', capturedAt: 0,
    feedStatus: { mode: 'FIXTURE PLAYBACK', protocol: 'kd-protocol v0', seq: 0, clock: 0, quality: 'FIXTURE', replay: false, playing: false },
    replayState: null, tradingLock: { locked: true, mode: 'PAPER' },
    panelMeta: (type) => PANEL_META[type as PanelType],
  })
}

let host: HTMLDivElement
let root: Root

beforeEach(async () => {
  observed.clear()
  localStorage.clear()
  localStorage.setItem('terminal-footprint-to-orderflowchart-migrated-v1', '1')
  localStorage.setItem(storageKey, JSON.stringify({ workspaces: initialWorkspaces(), activeId: 'ws-1' }))
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(<Terminal />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  localStorage.clear()
  vi.unstubAllGlobals()
})

const cases: { verb: string; gui: (props: PanelProps) => void; apply: (workspaces: Workspaces) => unknown }[] = [
  { verb: 'panel.open', gui: (props) => props.onAddTab('c-1', 'chart'), apply: (workspaces) => applyPanelOpen(snapshot(workspaces), { workspaceId: 'ws-1', containerId: 'c-1', panelType: 'chart' }) },
  { verb: 'panel.close', gui: (props) => props.onCloseTab('p-3'), apply: (workspaces) => applyPanelClose(snapshot(workspaces), { instanceId: 'p-3' }) },
  { verb: 'panel.activate', gui: (props) => props.onSetActiveTab('c-1', 'p-2'), apply: (workspaces) => applyPanelActivate(snapshot(workspaces), { containerId: 'c-1', instanceId: 'p-2' }) },
  { verb: 'panel.move', gui: (props) => props.onMoveTab('p-3', 'c-1'), apply: (workspaces) => applyPanelMove(snapshot(workspaces), { instanceId: 'p-3', targetContainerId: 'c-1' }) },
  { verb: 'panel.split', gui: (props) => props.onSplitTab('p-1'), apply: (workspaces) => applyPanelSplit(snapshot(workspaces), { instanceId: 'p-1' }) },
  { verb: 'panel.configure', gui: (props) => props.onConfigChange!('p-1', { interval: '1m' }), apply: (workspaces) => applyPanelConfigure(snapshot(workspaces), { instanceId: 'p-1', config: { interval: '1m' } }) },
  { verb: 'panel.setGroup', gui: (props) => props.onChangeGroup!('p-1', null), apply: (workspaces) => applyPanelSetGroup(snapshot(workspaces), { instanceId: 'p-1', linkGroup: null }) },
  { verb: 'panel.pinSymbol', gui: (props) => props.onPinSymbol!('p-2', '600519'), apply: (workspaces) => applyPanelPinSymbol(snapshot(workspaces), { instanceId: 'p-2', instrumentCode: '600519' }) },
]

describe('B 组真实 GUI 回调与 L1 动词平价', () => {
  it.each(cases)('$verb 的完整 L0 后置状态相同', async ({ gui, apply }) => {
    const before = storedWorkspaces()
    const expected = apply(before)
    const callbacks = observed.get('c-1')!
    expect(callbacks).toBeDefined()
    await act(async () => gui(callbacks))
    const after = storedWorkspaces()
    expect(snapshot(after)).toEqual(expected)
    expect(after[0].theme).toBe(before[0].theme)
    expect(after[0].filters).toEqual(before[0].filters)
    // L0 不携带 RGL 的 static 等 GUI 专有约束，反向投影不能丢弃它们。
    const originalLayout = before[0].layout.find((item) => item.i === 'c-1')!
    expect(after[0].layout.find((item) => item.i === 'c-1')).toEqual(originalLayout)
  })

  // panel.open 的前置断言（单例类型已有实例）在 GUI 侧不能变成从 React 更新器里抛出的异常：
  // 「+」加一个已存在的单例面板 = 激活已有实例，工作区结构不变。
  it('onAddTab 对已存在的单例类型是去重激活，不抛 VerbPreconditionError', async () => {
    const before = storedWorkspaces()
    expect(before[0].panels.some((panel) => panel.type === 'watchlist')).toBe(true)
    const callbacks = observed.get('c-1')!
    await act(async () => callbacks.onAddTab('c-1', 'watchlist'))
    const after = storedWorkspaces()
    expect(after[0].panels.map((panel) => panel.id)).toEqual(before[0].panels.map((panel) => panel.id))
    expect(after[0].containers).toEqual(before[0].containers)
    expect(after[0].layout).toEqual(before[0].layout)
  })
})
