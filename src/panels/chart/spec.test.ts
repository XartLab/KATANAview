import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig, orderedTools, resolveSettings, setSetting } from '../kit/config'
import { chartSpec } from './spec'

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
  grid: 'both',
}

describe('图表设置里没有数据源给不了的入口', () => {
  it('设置页每一页都有字段：没有「市场时段」「事件」这种空页', () => {
    // 只断言拿掉的页不在、每页都有字段，不列全页名：别的改动加页（如「画布」）不该让这条测试红。
    const tabs = chartSpec.tabs.map(([id]) => id)
    expect(tabs).not.toContain('sessions')
    expect(tabs).not.toContain('events')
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
    expect(settings.grid).toBe('both')
    // 存的是 UTC 的照常读。
    expect(resolveSettings(chartSpec, { timezone: 'utc' }).timezone).toBe('utc')
  })

  it('旧存档里的这些键，下一次改设置时从存档里掉：只留还认得的合法项', () => {
    const config = { ...emptyConfig(), settings: oldSave } as never
    const next = setSetting(chartSpec, config, 'cursor', 'dot')
    if (typeof next === 'string') throw new Error(next)
    expect(next.settings).toEqual({ grid: 'both', cursor: 'dot', timezone: 'exchange' })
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
