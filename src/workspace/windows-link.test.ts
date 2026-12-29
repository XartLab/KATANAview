// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { LinkMessage } from '../panels/kit/link-bus'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from './model'
import { createWindowsEnv, type TestWindow } from './windows-test-env'

// 联动组跨窗口（决策记录 0028）：窗口 1 看一个工作区，窗口 2 看另一个；两边各有一张联动组 A 的图。
// 一边的品种、周期、十字线、时间范围经联动通道传到另一边同组的面板上，而且不回声。

const crosshair: LinkMessage = { type: 'crosshair', at: { time: 1, symbol: 'BTCUSDT.BINANCE', price: 5 } }
const range: LinkMessage = { type: 'range', from: 1, to: 2 }

async function pair(group: 'A' | 'B' = 'A') {
  const env = createWindowsEnv()
  const w1 = env.openWindow()
  const first = w1.controller.store.state.workspace.activeWorkspaceId
  await w1.controller.claimWorkspace(first)
  w1.controller.createWorkspace('ws-2')
  await env.flush()
  const w2 = env.openWindow()
  await w2.controller.claimWorkspace('ws-2')
  const chart = (window: TestWindow, workspaceId: string, set: 'A' | 'B' | null) => {
    const id = window.controller.addWidget(workspaceId, 'p1', 'chart')!
    window.controller.panelAction(id, { type: 'group', group: set })
    return id
  }
  const a = chart(w1, first, 'A')
  const b = chart(w2, 'ws-2', group)
  await env.flush()
  const symbolOf = (window: TestWindow, id: string) =>
    window.controller.store.state.workspace.workspaces
      .flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
      .find((widget) => widget.id === id)!.symbol
  return { env, w1, w2, a, b, first, symbolOf }
}

describe('联动组跨窗口', () => {
  it('一边换品种，另一边同组的面板跟着换；别的组不动', async () => {
    const { env, w1, w2, a, b, symbolOf } = await pair()
    const other = w2.controller.addWidget('ws-2', 'p2', 'chart')!
    w2.controller.panelAction(other, { type: 'group', group: 'B' })
    expect(w1.controller.panelAction(a, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })).toEqual({ ok: true })
    expect(symbolOf(w2, b)).toBe('BTCUSDT.BINANCE')
    expect(symbolOf(w2, other)).toBeNull()
    // 另一边收到后存了档，窗口 1 不会因此把它再改一遍或发回去。
    await env.flush()
    expect(symbolOf(w1, a)).toBe('BTCUSDT.BINANCE')
    w2.controller.panelAction(b, { type: 'symbol', symbol: 'ETHUSDT.BINANCE' })
    expect(symbolOf(w1, a)).toBe('ETHUSDT.BINANCE')
  })

  it('Agent 试穿中换的品种不发给别的窗口：接受了才发，还原就不发（决策记录 0037）', async () => {
    const { w1, w2, a, b, first, symbolOf } = await pair()
    // 试穿只在窗口正看着的工作区上。
    w1.controller.activateWorkspace(first)
    const tryOn = (symbol: string) =>
      w1.controller.tryOn({ agent: 'script:x', agentName: 'x', workspaceId: first }, () =>
        w1.controller.panelAction(a, { type: 'symbol', symbol }),
      )
    tryOn('BTCUSDT.BINANCE')
    expect(symbolOf(w1, a)).toBe('BTCUSDT.BINANCE')
    expect(symbolOf(w2, b)).toBeNull()
    w1.controller.revertTrial()
    expect(symbolOf(w2, b)).toBeNull()
    tryOn('ETHUSDT.BINANCE')
    expect(symbolOf(w2, b)).toBeNull()
    w1.controller.acceptTrial()
    expect(symbolOf(w2, b)).toBe('ETHUSDT.BINANCE')
  })

  it('不在联动组里（组为空）的面板不发也不收', async () => {
    const { w1, w2, a, b, symbolOf } = await pair()
    w1.controller.panelAction(a, { type: 'group', group: null })
    w1.controller.panelAction(a, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
    expect(symbolOf(w2, b)).toBeNull()
    w2.controller.panelAction(b, { type: 'symbol', symbol: 'ETHUSDT.BINANCE' })
    expect(symbolOf(w1, a)).toBe('BTCUSDT.BINANCE')
  })

  it('周期：两边的工作区都开了「同步周期」才跟', async () => {
    const { w1, w2, a, b, first } = await pair()
    const timeframe = (window: TestWindow, id: string) =>
      window.controller.store.state.workspace.workspaces
        .flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
        .find((widget) => widget.id === id)!.config.settings.timeframe
    w1.controller.setSync(first, 'interval', true)
    w1.controller.panelAction(a, { type: 'set', key: 'timeframe', value: 'H4' })
    // 窗口 2 的工作区没开：不跟。
    expect(timeframe(w2, b)).toBeUndefined()
    w2.controller.setSync('ws-2', 'interval', true)
    w1.controller.panelAction(a, { type: 'set', key: 'timeframe', value: 'H1' })
    expect(timeframe(w2, b)).toBe('H1')
    // 另一边改，这边同样跟。
    w2.controller.panelAction(b, { type: 'set', key: 'timeframe', value: 'M15' })
    expect(timeframe(w1, a)).toBe('M15')
  })

  it('十字线、时间范围：发给另一个窗口同组同类的面板，要两边的开关都开；发的窗口自己不回收', async () => {
    const { w1, w2, a, b, first } = await pair()
    const got1: LinkMessage[] = []
    const got2: LinkMessage[] = []
    w1.controller.link.subscribe(a, (message) => got1.push(message))
    w2.controller.link.subscribe(b, (message) => got2.push(message))
    w1.controller.link.publish(a, crosshair)
    expect(got2).toEqual([])
    w1.controller.setSync(first, 'crosshair', true)
    w1.controller.link.publish(a, crosshair)
    // 窗口 2 的工作区没开十字线开关：收不到。
    expect(got2).toEqual([])
    w2.controller.setSync('ws-2', 'crosshair', true)
    w1.controller.link.publish(a, crosshair)
    expect(got2).toEqual([crosshair])
    // 时间归「时间」开关管，没开就不传。
    w1.controller.link.publish(a, range)
    expect(got2).toEqual([crosshair])
    w1.controller.setSync(first, 'time', true)
    w2.controller.setSync('ws-2', 'time', true)
    w1.controller.link.publish(a, range)
    expect(got2).toEqual([crosshair, range])
    // 不回环：窗口 1 自己没收到任何东西；窗口 2 收到后也没有再发回来。
    expect(got1).toEqual([])
    w2.controller.link.publish(b, range)
    expect(got1).toEqual([range])
    expect(got2).toEqual([crosshair, range])
  })

  it('价格范围不归工作区开关管，只看同组', async () => {
    const { w1, w2, a, b } = await pair()
    const got: LinkMessage[] = []
    w2.controller.link.subscribe(b, (message) => got.push(message))
    const priceRange: LinkMessage = { type: 'priceRange', symbol: 'BTCUSDT.BINANCE', low: 1, high: 2 }
    w1.controller.link.publish(a, priceRange)
    expect(got).toEqual([priceRange])
  })

  it('不同组、不同类的面板收不到', async () => {
    const { w1, w2, a, first } = await pair('B')
    const dom = w2.controller.addWidget('ws-2', 'p2', 'dom')!
    w2.controller.panelAction(dom, { type: 'group', group: 'A' })
    const got: LinkMessage[] = []
    w2.controller.link.subscribe(dom, (message) => got.push(message))
    w1.controller.setSync(first, 'crosshair', true)
    w2.controller.setSync('ws-2', 'crosshair', true)
    w1.controller.link.publish(a, crosshair)
    expect(got).toEqual([])
  })
})

// 板块、交易日两个通道（#444、决策记录 0030 第 5 条）：分析组件的这两个设置改了，同组的分析组件跟着改。
describe('联动组的板块与交易日', () => {
  const settingOf = (window: TestWindow, id: string, key: string) =>
    window.controller.store.state.workspace.workspaces
      .flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
      .find((widget) => widget.id === id)!.config.settings[key]

  async function boards() {
    const env = createWindowsEnv()
    // 联动测试在同一格里加三张分析页，交易首屏的 p1 已有六张，再加三张会超过八张上限。
    env.data.set(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const w1 = env.openWindow()
    const first = w1.controller.store.state.workspace.activeWorkspaceId
    await w1.controller.claimWorkspace(first)
    const board = (pane: string, group: 'A' | 'B' | null) => {
      const id = w1.controller.addWidget(first, pane, 'analysis')!
      expect(id).not.toBeNull()
      expect(w1.controller.panelAction(id, { type: 'group', group })).toEqual({ ok: true })
      return id
    }
    return { env, w1, first, board }
  }

  it('同一窗口：一个改板块，同组的另一个跟着改；不同组的不跟', async () => {
    const { w1, board } = await boards()
    const a = board('p1', 'A')
    const b = board('p1', 'A')
    const other = board('p1', 'B')
    expect(w1.controller.panelAction(a, { type: 'set', key: 'sector', value: '机器人' })).toEqual({ ok: true })
    expect(settingOf(w1, b, 'sector')).toBe('机器人')
    expect(settingOf(w1, other, 'sector')).toBeUndefined()
    w1.controller.panelAction(b, { type: 'set', key: 'tradeDate', value: '2026-09-30' })
    expect(settingOf(w1, a, 'tradeDate')).toBe('2026-09-30')
  })

  it('板块、交易日跟周期一样不进撤销：撤销别的设置不把后来同步来的板块换掉，同组不分叉', async () => {
    const { w1, board } = await boards()
    const a = board('p1', 'A')
    const b = board('p1', 'A')
    w1.controller.panelAction(a, { type: 'set', key: 'count', value: 400 })
    w1.controller.panelAction(b, { type: 'set', key: 'sector', value: '机器人' })
    expect(settingOf(w1, a, 'sector')).toBe('机器人')
    expect(w1.controller.panelAction(a, { type: 'undo' })).toEqual({ ok: true })
    expect(settingOf(w1, a, 'count')).toBeUndefined()
    expect(settingOf(w1, a, 'sector')).toBe('机器人')
    expect(settingOf(w1, b, 'sector')).toBe('机器人')
  })

  it('两个通道默认开着；关掉工作区的「组内同步：板块」就不跟，交易日照跟', async () => {
    const { w1, first, board } = await boards()
    const a = board('p1', 'A')
    const b = board('p1', 'A')
    w1.controller.setSync(first, 'sector', false)
    w1.controller.panelAction(a, { type: 'set', key: 'sector', value: '机器人' })
    expect(settingOf(w1, b, 'sector')).toBeUndefined()
    w1.controller.panelAction(a, { type: 'set', key: 'tradeDate', value: '2026-09-30' })
    expect(settingOf(w1, b, 'tradeDate')).toBe('2026-09-30')
  })

  it('交易日跨类型同步（#2423 整页换日）：工具条换日两张图跟着换，图上点的日子分析组件也跟；板块仍只在同类间', async () => {
    const { w1, board } = await boards()
    const tool = board('p1', 'A')
    const first = w1.controller.store.state.workspace.activeWorkspaceId
    const chart = (timeframe: string) => {
      const id = w1.controller.addWidget(first, 'p1', 'chart')!
      expect(w1.controller.panelAction(id, { type: 'group', group: 'A' })).toEqual({ ok: true })
      expect(w1.controller.panelAction(id, { type: 'set', key: 'timeframe', value: timeframe })).toEqual({ ok: true })
      return id
    }
    const intraday = chart('M1')
    const daily = chart('D')
    expect(w1.controller.panelAction(daily, { type: 'set', key: 'tradeDate', value: '2026-09-29' })).toEqual({
      ok: true,
    })
    expect(settingOf(w1, tool, 'tradeDate')).toBe('2026-09-29')
    w1.controller.panelAction(tool, { type: 'set', key: 'tradeDate', value: '2026-09-30' })
    expect(settingOf(w1, intraday, 'tradeDate')).toBe('2026-09-30')
    expect(settingOf(w1, daily, 'tradeDate')).toBe('2026-09-30')
    w1.controller.panelAction(tool, { type: 'set', key: 'sector', value: '机器人' })
    expect(settingOf(w1, daily, 'sector')).toBeUndefined()
  })

  it('交易日跨窗口也跨类型：这边工具条换日，另一边同组的图表跟', async () => {
    const { env, w1, board } = await boards()
    const tool = board('p1', 'A')
    w1.controller.createWorkspace('ws-2')
    await env.flush()
    const w2 = env.openWindow()
    await w2.controller.claimWorkspace('ws-2')
    const chart = w2.controller.addWidget('ws-2', 'p1', 'chart')!
    w2.controller.panelAction(chart, { type: 'group', group: 'A' })
    await env.flush()
    w1.controller.panelAction(tool, { type: 'set', key: 'tradeDate', value: '2026-09-30' })
    await env.flush()
    expect(settingOf(w2, chart, 'tradeDate')).toBe('2026-09-30')
  })

  it('跨窗口：经桥消息，另一边同组的分析组件也跟', async () => {
    const { env, w1, board } = await boards()
    const a = board('p1', 'A')
    w1.controller.createWorkspace('ws-2')
    await env.flush()
    const w2 = env.openWindow()
    await w2.controller.claimWorkspace('ws-2')
    const b = w2.controller.addWidget('ws-2', 'p1', 'analysis')!
    w2.controller.panelAction(b, { type: 'group', group: 'A' })
    await env.flush()
    w1.controller.panelAction(a, { type: 'set', key: 'sector', value: '机器人' })
    expect(settingOf(w2, b, 'sector')).toBe('机器人')
    // 另一边关了板块同步：不收。
    w2.controller.setSync('ws-2', 'sector', false)
    w1.controller.panelAction(a, { type: 'set', key: 'sector', value: '算力' })
    expect(settingOf(w2, b, 'sector')).toBe('机器人')
  })
})
