// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { catalogs } from '../../i18n/i18n'
import { emptyConfig, orderedTools, resolveSettings, setSetting } from '../kit/config'
import { textOf } from '../../i18n/text'
import { chartSpec } from './spec'
import type { PanelContext, ShellDialog } from '../kit/types'

// 数据源给不了的入口（交易时段、盘前盘后、市场事件、交易所时区）已经拿掉（#200）；
// 旧存档里还带着这些键，读的时候直接忽略，不写迁移。
const REMOVED = ['session', 'marketSessions', 'extendedShading', 'sessionBands', 'showEvents', 'eventGlyphs'] as const

const oldSave = {
  session: 'rth',
  marketSessions: ['ny', 'tokyo'],
  extendedShading: false,
  sessionBands: true,
  showEvents: false,
  eventGlyphs: false,
  timezone: 'exchange',
  grid: 'horizontal',
}

describe('图表设置里没有数据源给不了的入口', () => {
  it('设置页每一页都有字段：没有「市场时段」这种空页', () => {
    // 只断言拿掉的页不在、每页都有字段，不列全页名：别的改动加页（如「画布」）不该让这条测试红。
    // 「事件」页后来回来了，装的是新闻标记的设置（#2189），不再是空页；每页都有字段的断言守着它。
    const tabs = chartSpec.tabs.map(([id]) => id)
    expect(tabs).not.toContain('sessions')
    for (const [id] of chartSpec.tabs) expect(chartSpec.fields.some((field) => field.tab === id)).toBe(true)
  })

  it('交易会话、显示市场时段、盘前盘后阴影、时段色带、市场事件不再是设置项，工具条也没有「交易会话」', () => {
    const keys = chartSpec.fields.map((field) => field.key)
    for (const key of REMOVED) expect(keys).not.toContain(key)
    const toolIds = chartSpec.tools!.map((tool) => tool.id)
    expect(toolIds).not.toContain('session')
    // 旁边的还在：别误删。
    expect(toolIds).toEqual(expect.arrayContaining(['screenshot', 'goToDate', 'settings']))
  })

  it('时区四项：跟随全局（默认）、交易所、UTC、本地', () => {
    const timezone = chartSpec.fields.find((field) => field.key === 'timezone')
    expect(timezone?.type === 'enum' && timezone.options.map(([id]) => id)).toEqual([
      'global',
      'exchange',
      'utc',
      'local',
    ])
  })

  it('旧存档里这些键被忽略，别的设置照常生效；时区存的是什么读什么，没存是跟随全局', () => {
    const settings = resolveSettings(chartSpec, oldSave as never)
    for (const key of REMOVED) expect(Object.keys(settings)).not.toContain(key)
    expect(settings.timezone).toBe('exchange')
    expect(resolveSettings(chartSpec, {}).timezone).toBe('global')
    expect(settings.grid).toBe('horizontal')
    // 存的是 UTC 的照常读。
    expect(resolveSettings(chartSpec, { timezone: 'utc' }).timezone).toBe('utc')
  })

  it('旧存档里的这些键，下一次改设置时从存档里掉：只留还认得的合法项', () => {
    const config = { ...emptyConfig(), settings: oldSave } as never
    const next = setSetting(chartSpec, config, 'cursor', 'dot')
    if (typeof next === 'string') throw new Error(next)
    expect(next.settings).toEqual({ grid: 'horizontal', cursor: 'dot', timezone: 'exchange' })
  })

  it('旧存档的工具条里留着「交易会话」：排序与隐藏都不认它，别的工具照旧', () => {
    const state = { hidden: ['session', 'screenshot'], order: ['session', 'settings'] }
    const ordered = orderedTools(chartSpec.tools!, state)
    expect(ordered.map((entry) => entry.tool.id)).not.toContain('session')
    expect(ordered.find((entry) => entry.tool.id === 'screenshot')?.hidden).toBe(true)
    expect(ordered[0].tool.id).toBe('settings')
  })
})

describe('timeframe 设置', () => {
  it('预设和任意合法的周期 id 都能设，不合法的被拒', () => {
    const config = emptyConfig()
    for (const id of ['M7', 'S45', 'H3', 'D2', 'W2', 'MN6', 'Y', 'M1']) {
      const next = setSetting(chartSpec, config, 'timeframe', id)
      if (typeof next === 'string') throw new Error(`${id}：${next}`)
      expect(resolveSettings(chartSpec, next.settings).timeframe).toBe(id)
    }
    for (const id of ['M0', 'X9', 'M60', 'H24', 'D1', 'MN12', 'S60', 'M1440', 'M7 ', '', 'm7'])
      expect(setSetting(chartSpec, config, 'timeframe', id), id).toContain('不合法')
  })
})

describe('图表工具条（#352）', () => {
  const tools = chartSpec.tools!

  it('移除停靠读数与顶部鼠标菜单，保留绘图栏的光标设置（#3833 #3844）', () => {
    const ids = tools.map((tool) => tool.id)
    expect(ids).not.toContain('mouse')
    expect(ids).not.toContain('dataWindow')
    expect(chartSpec.fields.map((field) => field.key)).not.toContain('showDataWindow')
    expect(chartSpec.fields.map((field) => field.key)).toContain('cursor')
  })

  it('数量框不在工具条上了（挪到买卖条中间），设置里的数量还在', () => {
    expect(tools.map((tool) => tool.id)).not.toContain('qty')
    expect(chartSpec.fields.some((field) => field.key === 'orderQty')).toBe(true)
  })

  it('中英文混排统一：「Group」改成中文；Footprint 这类专有名词留着', () => {
    const labels = tools.map((tool) => textOf(tool.label))
    expect(labels.join('|')).not.toMatch(/DOM Trader|Group/)
  })

  it('没有读者的开关不放：市场深度交易开关与按钮都删了，等市场深度下单真做时再加回来（#1453）', () => {
    expect(tools.map((tool) => tool.id)).not.toContain('domTrader')
    expect(chartSpec.fields.map((field) => field.key)).not.toContain('domTrader')
  })

  it('每个工具都归了用途分组，且同一分组在各自一侧连在一起（分隔线才不会把一组切成两段）', () => {
    for (const side of ['left', 'right'] as const) {
      const seen: string[] = []
      for (const tool of tools.filter((item) => item.side === side)) {
        expect(tool.cluster, tool.id).toBeTruthy()
        if (seen.at(-1) !== tool.cluster) {
          expect(seen, `${tool.id} 的分组 ${tool.cluster} 被别的分组隔开了`).not.toContain(tool.cluster)
          seen.push(tool.cluster!)
        }
      }
    }
  })

  it('统计块排在图型后面，是只读的信息块：放不下就隐藏，不进 ⋮；而且最先收。标题栏没有最新价（2026-12-02 用户定）', () => {
    const ids = tools.map((tool) => tool.id)
    expect(ids).not.toContain('price')
    expect(ids.indexOf('marketStats')).toBeGreaterThan(ids.indexOf('chartType'))
    expect(tools.find((tool) => tool.id === 'marketStats')!.menu).toBeUndefined()
    const folds = tools.filter((tool) => !tool.keep).map((tool) => tool.fold ?? 5)
    expect(tools.find((tool) => tool.id === 'marketStats')!.fold).toBe(Math.max(...folds))
  })

  it('周期、图型、指标这几个最常用的最后收，品种与联动组不收', () => {
    const fold = (id: string) => tools.find((tool) => tool.id === id)!.fold!
    for (const id of ['quickTimeframes', 'timeframe', 'chartType', 'indicators', 'settings'])
      for (const rare of ['footprintSettings', 'linkPriceAxis', 'templates'])
        expect(fold(id), `${id} 应比 ${rare} 晚收`).toBeLessThan(fold(rare))
    expect(tools.filter((tool) => tool.keep).map((tool) => tool.id)).toEqual(['group', 'symbol'])
  })
})

describe('磁吸范围设置（#840）', () => {
  const field = chartSpec.fields.find((entry) => entry.key === 'magnetRadius')

  it('绘图页的数字项：默认 50、范围 10–100、单位 px；越界夹进范围', () => {
    if (!field || field.type !== 'number') throw new Error('没有磁吸范围')
    expect([field.tab, field.default, field.min, field.max, field.unit]).toEqual(['drawing', 50, 10, 100, 'px'])
    const config = emptyConfig()
    const ok = setSetting(chartSpec, config, 'magnetRadius', 20)
    if (typeof ok === 'string') throw new Error(ok)
    expect(resolveSettings(chartSpec, ok.settings).magnetRadius).toBe(20)
    for (const [typed, kept] of [
      [5, 10],
      [101, 100],
    ] as const) {
      const next = setSetting(chartSpec, config, 'magnetRadius', typed)
      if (typeof next === 'string') throw new Error(next)
      expect(resolveSettings(chartSpec, next.settings).magnetRadius).toBe(kept)
    }
  })

  it('只在磁吸选「弱」时起作用，其余灰掉', () => {
    if (!field || field.type !== 'number' || !field.disabledWhen) throw new Error('没有 disabledWhen')
    expect(field.disabledWhen({ magnet: 'weak' })).toBe(false)
    expect(field.disabledWhen({ magnet: 'off' })).toBe(true)
    expect(field.disabledWhen({ magnet: 'strong' })).toBe(true)
  })
})

describe('吸附到指标设置（#691）', () => {
  const field = chartSpec.fields.find((entry) => entry.key === 'snapToIndicators')

  it('绘图页的开关，默认关', () => {
    if (!field || field.type !== 'bool') throw new Error('没有吸附到指标')
    expect([field.tab, field.default]).toEqual(['drawing', false])
    const ok = setSetting(chartSpec, emptyConfig(), 'snapToIndicators', true)
    if (typeof ok === 'string') throw new Error(ok)
    expect(resolveSettings(chartSpec, ok.settings).snapToIndicators).toBe(true)
  })

  it('磁吸为弱或强时能开，磁吸关着灰掉', () => {
    if (!field?.disabledWhen) throw new Error('没有 disabledWhen')
    expect(field.disabledWhen({ magnet: 'weak' })).toBe(false)
    expect(field.disabledWhen({ magnet: 'strong' })).toBe(false)
    expect(field.disabledWhen({ magnet: 'off' })).toBe(true)
  })
})

describe('图表设置切到英文', () => {
  beforeAll(() => catalogs.activate('en'))
  afterAll(() => catalogs.activate('zh-CN'))

  it('页签、字段名、说明与选项显示英文', () => {
    expect(chartSpec.tabs.map(([, name]) => textOf(name)).slice(0, 3)).toEqual(['Pane', 'Source', 'Style'])
    expect(textOf(chartSpec.settingsTitle ?? '')).toBe('Main chart')
    const magnet = chartSpec.fields.find((item) => item.key === 'magnet')
    if (!magnet || magnet.type !== 'enum') throw new Error('没有磁吸')
    expect(textOf(magnet.label)).toBe('Magnet')
    expect(magnet.options.map(([, name]) => textOf(name))).toEqual(['Off', 'Weak', 'Strong'])
    expect(textOf(magnet.tip ?? '')).toContain('Snap to the OHLC of the bar')
  })
})

describe('工具条的提醒与全屏入口（2026-12-02 用户定，照 TradingView 顶栏）', () => {
  const tool = (id: string) => chartSpec.tools!.find((entry) => entry.id === id)!
  const ctxWith = (patch: Record<string, unknown>) => {
    const opened: ShellDialog[] = []
    const toggled: number[] = []
    const ctx = {
      instance: { id: 'w-alert', symbol: 'SIM1USDT-PERP.SIM' },
      openDialog: (dialog: ShellDialog) => opened.push(dialog),
      pane: { fullscreen: false, toggleFullscreen: () => toggled.push(1) },
      ...patch,
    } as unknown as PanelContext
    return { ctx, opened, toggled }
  }
  const item = (entry: ReturnType<NonNullable<ReturnType<typeof tool>['menu']>>) => {
    if (entry.type !== 'item') throw new Error('应是一个菜单项')
    return entry
  }

  it('绘图栏收起时标题栏不勾选，点一次就展开，旧存档同时关闭两项也能恢复', () => {
    for (const showDrawingRail of [true, false]) {
      const events: unknown[] = []
      const { ctx } = ctxWith({
        settings: { showDrawingRail, railCollapsed: true },
        dispatch: (event: unknown) => events.push(event),
      })
      const entry = item(tool('drawings').menu!(ctx))
      expect(entry.checked).toBe(false)
      entry.onSelect!()
      expect(events).toContainEqual({ type: 'set', key: 'railCollapsed', value: false })
      if (!showDrawingRail) expect(events).toContainEqual({ type: 'set', key: 'showDrawingRail', value: true })
    }
  })

  it('「提醒」排在指标之后、回放之前；开建提醒窗只带这张图的品种，价由窗自己按现价填（后复权的图上收盘不是真实价）', () => {
    const ids = chartSpec.tools!.map((entry) => entry.id)
    expect(ids.indexOf('alert')).toBeGreaterThan(ids.indexOf('indicators'))
    expect(ids.indexOf('alert')).toBeLessThan(ids.indexOf('replay'))
    const { ctx, opened } = ctxWith({})
    item(tool('alert').menu!(ctx)).onSelect!()
    expect(opened).toEqual([{ type: 'alert', symbol: 'SIM1USDT-PERP.SIM' }])
  })

  it('没有品种：「提醒」不可点，也不开窗', () => {
    const { ctx, opened } = ctxWith({ instance: { id: 'w-alert', symbol: null } })
    const entry = item(tool('alert').menu!(ctx))
    expect(entry.disabled).toBe(true)
    entry.onSelect!()
    expect(opened).toEqual([])
  })

  it('「全屏」走格子的全屏动作；全屏着的时候改叫「退出全屏」。工具条不再有「最大化」（面板菜单与双击头部照旧）', () => {
    expect(chartSpec.tools!.map((entry) => entry.id)).not.toContain('maximize')
    const normal = ctxWith({})
    const entry = item(tool('fullscreen').menu!(normal.ctx))
    expect(entry.label).toBe('全屏')
    entry.onSelect!()
    expect(normal.toggled).toHaveLength(1)
    const on = ctxWith({ pane: { fullscreen: true, toggleFullscreen: () => {} } })
    expect(item(tool('fullscreen').menu!(on.ctx)).label).toBe('退出全屏')
  })
})
