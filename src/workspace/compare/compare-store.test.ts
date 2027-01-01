// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { COMPARE_LINK, comparePairOf, isCompareMember } from '../../panels/kit/compare-link'
import type { LinkMessage } from '../../panels/kit/link-bus'
import { resolveSettings } from '../../panels/kit/config'
import { specFor } from '../../panels/registry'
import { groupEntries } from '../../panels/kit/toolbar/common-tools'
import type { PanelContext } from '../../panels/kit/types'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY, type StoragePort } from '../model'
import { createConsoleController, TEMPLATE_STORAGE_KEY } from '../store'
import { compareBarState, setCompareFrame } from './compare-bar-model'

// 多股对比（复盘吧 Z97，#3005）在控制器上走一遍：一键排出一页、成员之间跨品种同步十字线 / 范围 / 交易日、周期不跨。

beforeAll(() => activateLocale('zh-CN'))

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

const SYMBOLS = ['605990.XSHG', '000001.XSHE', '300750.XSHE', '688981.XSHG', '600000.XSHG']

function setup(seed?: (storage: StoragePort) => void) {
  const storage = memory()
  storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
  seed?.(storage)
  const controller = createConsoleController(storage)
  const result = controller.openCompare(SYMBOLS)
  if (!result.ok || !result.id) throw new Error('openCompare failed')
  const workspace = () => controller.store.state.workspace.workspaces.find((item) => item.id === result.id)!
  const widgets = () => workspace().layout.panes.flatMap((pane) => pane.widgets)
  const settings = (id: string) => {
    const widget = widgets().find((item) => item.id === id)!
    return resolveSettings(specFor(widget.kind), widget.config.settings)
  }
  return { controller, workspace, widgets, settings }
}

// 只给「预设装不上」那一条用：让某一个设置项被拒。
const broken = vi.hoisted(() => ({ key: null as string | null }))
vi.mock('../../panels/kit/config', async (original) => {
  const real = await original<typeof import('../../panels/kit/config')>()
  return {
    ...real,
    setSetting: (...args: Parameters<typeof real.setSetting>) =>
      args[2] === broken.key ? '装不上' : real.setSetting(...args),
  }
})

const fresh = () => {
  const storage = memory()
  storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
  return { storage, controller: createConsoleController(storage) }
}

describe('一键排出一页', () => {
  it('品种代码超过存档上限：不开页、说是哪一个；正好到上限的开得出、重载读得回来', () => {
    const code = (length: number) => `${'A'.repeat(length - 5)}.XSHG`
    const long = fresh()
    const count = long.controller.store.state.workspace.workspaces.length
    expect(long.controller.openCompare(['600519.XSHG', code(33)])).toMatchObject({
      ok: false,
      message: expect.stringContaining(code(33)),
    })
    expect(long.controller.store.state.workspace.workspaces).toHaveLength(count)
    const fit = fresh()
    expect(fit.controller.openCompare(['600519.XSHG', code(32)]).ok).toBe(true)
    const reloaded = createConsoleController(fit.storage).store.state.workspace.workspaces
    expect(reloaded).toHaveLength(fit.controller.store.state.workspace.workspaces.length)
  })

  it('第五对默认成对：联动组菜单勾的是「同一只的两张」，不是「不联动」；点了「不联动」才换过去', () => {
    const { controller } = fresh()
    const result = controller.openCompare(SYMBOLS)
    if (!result.ok || !result.id) throw new Error('openCompare failed')
    const ninth = () =>
      controller.store.state.workspace.workspaces
        .find((item) => item.id === result.id)!
        .layout.panes.flatMap((pane) => pane.widgets)[8]!
    const checked = () =>
      groupEntries({ instance: ninth(), sync: {}, dispatch: () => {} } as unknown as PanelContext).flatMap((entry) =>
        entry.type === 'item' && entry.checked && !entry.disabled ? [entry.label] : [],
      )
    expect(checked()).toEqual(['同一只的两张一起换'])
    controller.panelAction(ninth().id, { type: 'group', group: null })
    expect(checked()).toEqual(['不联动'])
  })

  for (const pair of [0, 4])
    it(`第 ${pair + 1} 对点了「不联动」：之后两张各换各的`, () => {
      const { controller } = fresh()
      const ten = Array.from({ length: 5 }, (_, index) => `60000${index}.XSHG`)
      const result = controller.openCompare(ten)
      if (!result.ok || !result.id) throw new Error('openCompare failed')
      const widgets = () =>
        controller.store.state.workspace.workspaces
          .find((item) => item.id === result.id)!
          .layout.panes.flatMap((pane) => pane.widgets)
      const [daily, intraday] = [widgets()[pair * 2]!.id, widgets()[pair * 2 + 1]!.id]
      controller.panelAction(daily, { type: 'group', group: null })
      controller.panelAction(intraday, { type: 'group', group: null })
      controller.panelAction(intraday, { type: 'symbol', symbol: '300750.XSHE' })
      expect(widgets().find((item) => item.id === daily)!.symbol).toBe(ten[pair])
      expect(widgets().find((item) => item.id === intraday)!.symbol).toBe('300750.XSHE')
    })

  for (const [name, copy] of [
    ['克隆', 'clone'],
    ['在新标签页中打开', 'tab'],
  ] as const)
    it(`单图${name}的副本不带配对：只给副本换组，原两张仍一起换股`, () => {
      const { controller, workspace, widgets } = setup()
      const before = widgets()
      const marked = before.filter((item) => comparePairOf(item) !== null)
      const pair = marked.filter((item) => comparePairOf(item) === comparePairOf(marked.at(-1)!))
      const pane = workspace().layout.panes.find((item) => item.widgets.some((w) => w.id === pair[0].id))!
      const all = () =>
        controller.store.state.workspace.workspaces.flatMap((w) => w.layout.panes.flatMap((p) => p.widgets))
      const known = new Set(all().map((item) => item.id))
      if (copy === 'clone') controller.cloneWidget(workspace().id, pane.id)
      else controller.copyWidgetToWorkspace(workspace().id, pane.id, 'ws-copy')
      const clone = all().find((item) => !known.has(item.id))!
      expect(comparePairOf(clone)).toBeNull()
      expect(clone.config.settings?.[COMPARE_LINK]).toBe(pair[0].config.settings?.[COMPARE_LINK])
      if (copy !== 'clone') return
      controller.panelAction(clone.id, { type: 'group', group: 'B' })
      controller.panelAction(pair[0].id, { type: 'symbol', symbol: '600519.XSHG' })
      const symbolOf = (id: string) => widgets().find((item) => item.id === id)!.symbol
      expect(pair.map((item) => symbolOf(item.id))).toEqual(['600519.XSHG', '600519.XSHG'])
      expect(symbolOf(clone.id)).not.toBe('600519.XSHG')
    })

  it('10 只各自成对：换任一张的品种，只有同一对的两张跟着换（第五只起没有联动组字母也一样）', () => {
    const storage = memory()
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const controller = createConsoleController(storage)
    const ten = Array.from({ length: 10 }, (_, index) => `6000${String(index).padStart(2, '0')}.XSHG`)
    const result = controller.openCompare(ten)
    if (!result.ok || !result.id) throw new Error('openCompare failed')
    const widgets = () =>
      controller.store.state.workspace.workspaces
        .find((item) => item.id === result.id)!
        .layout.panes.flatMap((pane) => pane.widgets)
    for (let pair = 0; pair < 10; pair += 1) {
      const before = widgets().map((widget) => widget.symbol)
      const next = `30000${pair}.XSHE`
      expect(controller.panelAction(widgets()[pair * 2]!.id, { type: 'symbol', symbol: next })).toMatchObject({
        ok: true,
      })
      expect(widgets().map((widget) => widget.symbol)).toEqual(
        before.map((symbol, index) => (Math.floor(index / 2) === pair ? next : symbol)),
      )
    }
  })

  for (const key of ['chartType', 'compareLink'])
    it(`预设里 ${key} 装不上：整页不开，说明原因`, () => {
      const storage = memory()
      storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
      const controller = createConsoleController(storage)
      const count = controller.store.state.workspace.workspaces.length
      broken.key = key
      try {
        expect(controller.openCompare(SYMBOLS)).toMatchObject({ ok: false, message: expect.stringContaining('装不上') })
      } finally {
        broken.key = null
      }
      expect(controller.store.state.workspace.workspaces).toHaveLength(count)
    })

  it('5 只是 10 张图：每只日 K + 分时，品种对得上；都是成员；前四只的那一对同组，第五只不进组', () => {
    const { workspace, widgets, settings } = setup()
    const all = widgets()
    expect(all).toHaveLength(10)
    expect(all.every(isCompareMember)).toBe(true)
    expect(all.map((widget) => widget.symbol)).toEqual(SYMBOLS.flatMap((symbol) => [symbol, symbol]))
    expect(all.map((widget) => widget.group)).toEqual(['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D', null, null])
    const [daily, intraday] = all
    expect(settings(daily.id)).toMatchObject({
      barType: 'time',
      timeframe: 'D',
      chartType: 'candles',
      newsMarks: false,
    })
    expect(settings(intraday.id)).toMatchObject({ timeframe: 'M1', chartType: 'baseline', baselineAtPrevClose: true })
    // 分时带均价线（不带标准差带），跟点「分时」预设得到的一样。
    expect(intraday.config.layers).toEqual([
      expect.objectContaining({ ref: 'vwap-twap', params: { band1: 0, band2: 0 } }),
    ])
    expect(workspace().sync).toMatchObject({ crosshair: true, time: true, tradeDate: true, interval: false })
    expect(workspace().name).toBe('多股对比 · 5 只')
    expect(workspace().autoName).toBeUndefined()
  })

  it('超过 10 只只取前 10 只并说一句；一只都没有失败', () => {
    const storage = memory()
    storage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState()))
    const controller = createConsoleController(storage)
    const many = Array.from({ length: 12 }, (_, index) => `6000${String(index).padStart(2, '0')}.XSHG`)
    const result = controller.openCompare(many)
    expect(result).toMatchObject({ ok: true, message: '最多对比 10 只，多的 2 只没放进去' })
    expect(controller.openCompare([])).toMatchObject({ ok: false })
  })
})

describe('评审 #3006 的两条（Codex P2）', () => {
  it('用户把分时存成图表的默认模板：日 K 不跟着成分时（图型、昨收基准、分时天数都显式覆盖）', () => {
    const { widgets, settings } = setup((storage) =>
      storage.setItem(
        TEMPLATE_STORAGE_KEY,
        JSON.stringify({
          chart: {
            items: {
              分时: {
                settings: { chartType: 'baseline', baselineAtPrevClose: true, timeframe: 'M1', intradayDays: '5' },
                columns: [],
                toolbar: { hidden: [], order: [] },
                layers: [],
              },
            },
            defaultName: '分时',
          },
        }),
      ),
    )
    const [daily, intraday] = widgets()
    expect(settings(daily.id)).toMatchObject({
      chartType: 'candles',
      baselineAtPrevClose: false,
      timeframe: 'D',
      intradayDays: '1',
    })
    expect(settings(intraday.id)).toMatchObject({ chartType: 'baseline', baselineAtPrevClose: true, timeframe: 'M1' })
  })

  it('工作区开着周期同步时条上切「周」：日 K 都是周线、分时都还是 1 分钟，周期同步开关切完照旧开着', () => {
    const { controller, workspace, widgets, settings } = setup()
    const first = widgets()[0].id
    controller.panelAction(first, { type: 'sync', flag: 'interval', value: true })
    const resolve = (widget: ReturnType<typeof widgets>[number]) =>
      resolveSettings(specFor(widget.kind), widget.config.settings)
    setCompareFrame(compareBarState(workspace(), resolve)!, controller.panelAction, 'W', workspace().sync.interval)
    const all = widgets()
    for (const [index, widget] of all.entries())
      expect(settings(widget.id).timeframe, `第 ${index} 张`).toBe(index % 2 === 0 ? 'W' : 'M1')
    expect(workspace().sync.interval).toBe(true)
  })
})

describe('跨品种同步', () => {
  it('点一只的日 K 写交易日：同页所有图（别的股票的分时、日 K）都换到那天；周期不跨品种', () => {
    const { controller, widgets, settings } = setup()
    const [daily, , otherDaily, otherIntraday] = widgets()
    expect(controller.panelAction(daily.id, { type: 'set', key: 'tradeDate', value: '2026-12-02' })).toEqual({
      ok: true,
    })
    for (const widget of widgets()) expect(settings(widget.id).tradeDate).toBe('2026-12-02')
    controller.panelAction(otherDaily.id, { type: 'set', key: 'timeframe', value: 'W' })
    expect(settings(otherDaily.id).timeframe).toBe('W')
    expect(settings(daily.id).timeframe).toBe('D')
    expect(settings(otherIntraday.id).timeframe).toBe('M1')
  })

  it('十字线与可见范围投递给同页别的股票的图；关了工作区的同步开关就不投', () => {
    const { controller, widgets } = setup()
    const [daily, intraday, otherDaily, otherIntraday] = widgets()
    const got = new Map<string, LinkMessage[]>()
    for (const widget of [intraday, otherDaily, otherIntraday]) {
      got.set(widget.id, [])
      controller.link.subscribe(widget.id, (message) => got.get(widget.id)!.push(message))
    }
    const crosshair: LinkMessage = { type: 'crosshair', at: { time: 1, symbol: daily.symbol, price: 10 } }
    controller.link.publish(daily.id, crosshair)
    controller.link.publish(daily.id, { type: 'range', from: 1, to: 2 })
    expect(got.get(otherDaily.id)).toEqual([crosshair, { type: 'range', from: 1, to: 2 }])
    expect(got.get(otherIntraday.id)).toHaveLength(2)
    controller.panelAction(daily.id, { type: 'sync', flag: 'crosshair', value: false })
    controller.link.publish(daily.id, crosshair)
    expect(got.get(otherDaily.id)).toHaveLength(2)
  })

  it('从提醒看图不拆开第五对对比组：新开独立图，原有五对品种与配对原样保留（#3470）', () => {
    const { controller, widgets } = setup()
    const before = widgets().map((item) => ({
      id: item.id,
      symbol: item.symbol,
      group: item.group,
      pair: comparePairOf(item),
    }))
    const fifthPair = before.slice(8, 10)
    expect(fifthPair.map((item) => item.group)).toEqual([null, null])
    expect(fifthPair[0]!.pair).not.toBeNull()
    expect(fifthPair[0]!.pair).toBe(fifthPair[1]!.pair)

    const opened = controller.showAlertOnChart('BTCUSDT.BINANCE', 1_700_000_000_000)
    expect(opened.ok).toBe(true)
    const openedId = opened.ok ? opened.id! : ''
    expect(before.some((item) => item.id === openedId)).toBe(false)

    const after = widgets()
    const openedWidget = after.find((item) => item.id === openedId)!
    expect(openedWidget).toMatchObject({ kind: 'chart', symbol: 'BTCUSDT.BINANCE', group: null })
    expect(comparePairOf(openedWidget)).toBeNull()
    for (const orig of before) {
      const now = after.find((item) => item.id === orig.id)!
      expect({ id: now.id, symbol: now.symbol, group: now.group, pair: comparePairOf(now) }).toEqual(orig)
    }

    // 第五对换品种仍一起联动；看第五只本身的提醒复用原图而不拆对。
    const same = controller.showAlertOnChart(SYMBOLS[4]!, 1_700_000_000_001)
    expect(same).toMatchObject({ ok: true, id: fifthPair[0]!.id })
    controller.panelAction(fifthPair[0]!.id, { type: 'symbol', symbol: '600519.XSHG' })
    expect(widgets().find((item) => item.id === fifthPair[1]!.id)!.symbol).toBe('600519.XSHG')
  })

  it('不是成员的图不跨品种：同页另开一张图收不到成员的十字线', () => {
    const { controller, workspace, widgets } = setup()
    // 加在第五只那一格（它不进联动组，新图也就不跟着进组）：只剩多股对比这一条路。
    const pane = workspace().layout.panes[8].id
    const extra = controller.addWidget(workspace().id, pane, 'chart')!
    const got: LinkMessage[] = []
    controller.link.subscribe(extra, (message) => got.push(message))
    controller.link.publish(widgets()[8].id, { type: 'crosshair', at: null })
    expect(got).toEqual([])
  })
})

describe('多股对比条', () => {
  it('读出几只、哪几张是日 K、周期、交易日与同步开关', () => {
    const { controller, workspace, widgets } = setup()
    const resolve = (widget: ReturnType<typeof widgets>[number]) =>
      resolveSettings(specFor(widget.kind), widget.config.settings)
    const state = compareBarState(workspace(), resolve)!
    expect(state).toMatchObject({ count: 5, frame: 'D', tradeDate: null, synced: true })
    expect(state.candles).toHaveLength(5)
    expect(state.intraday).toHaveLength(5)
    controller.panelAction(widgets()[0].id, { type: 'set', key: 'tradeDate', value: '2026-12-02' })
    controller.panelAction(widgets()[2].id, { type: 'set', key: 'timeframe', value: 'W' })
    expect(compareBarState(workspace(), resolve)).toMatchObject({ frame: null, tradeDate: '2026-12-02' })
  })
})
