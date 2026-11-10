// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { setDisplayZone } from '../../time/current'
import { resolveSettings } from '../kit/config'
import type { MenuEntry, PanelAction, PanelContext } from '../kit/types'
import { chartSpec } from './spec'
import { TIME_AXIS_TARGET } from './settings-layout'
import { timeAxisEntries } from './time-axis-menu'

type Item = Extract<MenuEntry, { type: 'item' }>
const find = (entries: readonly MenuEntry[], label: string): Item => {
  const found = entries.find((entry): entry is Item => entry.type === 'item' && entry.label === label)
  if (!found) throw new Error(`没有「${label}」`)
  return found
}

function setup(settings: Record<string, unknown> = {}, symbol: string | null = null) {
  const actions: PanelAction[] = []
  const opened: (string | undefined)[] = []
  const ctx = {
    settings: resolveSettings(chartSpec, settings as never),
    instance: { symbol },
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
    openSettings: (target?: string) => opened.push(target),
  } as unknown as PanelContext
  return { ctx, actions, opened }
}

afterEach(() => setDisplayZone('local'))

const label = (entry: MenuEntry) => (entry.type === 'separator' ? '——' : entry.label)

describe('时间轴右键菜单（#294）', () => {
  it('四项与顺序照 TradingView：重置时间坐标、时区、交易日间隔、更多设置…', () => {
    const { ctx } = setup()
    expect(timeAxisEntries(ctx, { resetTimeScale: () => {} }).map(label)).toEqual([
      '重置时间坐标',
      '时区',
      '交易日间隔',
      '更多设置…',
    ])
  })

  it('重置时间坐标：带快捷键 Ctrl+Alt+Q，点了调引擎的 resetTimeScale；图没连上时灰着', () => {
    const { ctx } = setup()
    let reset = 0
    const reset1 = find(timeAxisEntries(ctx, { resetTimeScale: () => (reset += 1) }), '重置时间坐标')
    expect(reset1.keys).toMatch(/Q/)
    reset1.onSelect()
    expect(reset).toBe(1)
    const idle = find(timeAxisEntries(ctx, undefined), '重置时间坐标')
    expect(idle.disabled).toBe(true)
  })

  it('时区子菜单列跟随全局、交易所、UTC、本地，勾当前那个（默认跟随全局）；选另一个改 timezone', () => {
    const ids = { 跟随全局: 'global', 交易所: 'exchange', UTC: 'utc', 本地: 'local' } as const
    for (const [timezone, checked] of [
      [undefined, '跟随全局'],
      ['exchange', '交易所'],
      ['local', '本地'],
      ['utc', 'UTC'],
    ] as const) {
      const { ctx, actions } = setup(timezone ? { timezone } : {})
      const zones = timeAxisEntries(ctx, undefined).find((entry) => entry.type === 'submenu')
      if (zones?.type !== 'submenu') throw new Error('没有时区子菜单')
      expect(zones.entries.map(label)).toEqual(['跟随全局', '交易所', 'UTC', '本地'])
      expect(zones.entries.filter((entry) => entry.type === 'item' && entry.checked).map(label)).toEqual([checked])
      const other = zones.entries.find((entry): entry is Item => entry.type === 'item' && !entry.checked)!
      other.onSelect()
      expect(actions).toEqual([{ type: 'set', key: 'timezone', value: ids[label(other) as keyof typeof ids] }])
    }
  })

  it('时区子菜单与设置页的下拉是同一份清单（顺序也一样）', () => {
    const field = chartSpec.fields.find((item) => item.key === 'timezone')
    const zones = timeAxisEntries(setup().ctx, undefined).find((entry) => entry.type === 'submenu')
    if (field?.type !== 'enum' || zones?.type !== 'submenu') throw new Error('缺时区')
    expect(zones.entries.map(label)).toEqual(field.options.map(([, name]) => name))
  })

  it('「跟随全局」「交易所」后面的灰字写出现在解析成哪个时区；UTC、本地不写', () => {
    const hints = (symbol: string | null) => {
      const zones = timeAxisEntries(setup({}, symbol).ctx, undefined).find((entry) => entry.type === 'submenu')
      if (zones?.type !== 'submenu') throw new Error('没有时区子菜单')
      return Object.fromEntries(zones.entries.map((entry) => [label(entry), entry.type === 'item' ? entry.hint : '']))
    }
    setDisplayZone('Asia/Tokyo')
    expect(hints('AAPL.XNAS')).toEqual({
      跟随全局: '东京 UTC+9',
      交易所: expect.stringMatching(/^纽约 UTC-[45]$/),
      UTC: undefined,
      本地: undefined,
    })
    setDisplayZone('local')
    expect(hints('BTCUSDT.BINANCE')).toMatchObject({ 跟随全局: expect.stringMatching(/^本地 UTC/), 交易所: 'UTC' })
    // 品种没有交易所（或没选品种）：交易所退到全局的显示时区，灰字照实写
    setDisplayZone('utc')
    expect(hints(null)).toMatchObject({ 跟随全局: 'UTC', 交易所: 'UTC' })
  })

  it('交易日间隔：勾着与 sessionBreaks 一致（默认没勾），点了翻转它', () => {
    const off = setup()
    const entry = find(timeAxisEntries(off.ctx, undefined), '交易日间隔')
    expect(entry.checked).toBe(false)
    entry.onSelect()
    expect(off.actions).toEqual([{ type: 'set', key: 'sessionBreaks', value: true }])

    const on = setup({ sessionBreaks: true })
    const checked = find(timeAxisEntries(on.ctx, undefined), '交易日间隔')
    expect(checked.checked).toBe(true)
    checked.onSelect()
    expect(on.actions).toEqual([{ type: 'set', key: 'sessionBreaks', value: false }])
  })

  it('更多设置…：打开设置对话框的时间轴页', () => {
    const { ctx, opened } = setup()
    find(timeAxisEntries(ctx, undefined), '更多设置…').onSelect()
    expect(opened).toEqual([TIME_AXIS_TARGET])
  })
})
