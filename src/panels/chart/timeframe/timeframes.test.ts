// SPDX-License-Identifier: AGPL-3.0-only
import { checkedIntervalKey } from '../shared'
import { frameLabel } from '@katanaview/market/frames'
import { translateText } from '../../../i18n/translate-message'
import { describe, expect, it } from 'vite-plus/test'
import { coerce } from '../../kit/config'
import type { FieldSpec, PanelAction, PanelContext, Settings } from '../../kit/types'
import { BAR_SIZES, timeframeLabel } from '../shared'
import { TIMEFRAME_IDS } from '../../kit/timeframe-presets'
import { BAR_KINDS, currentInterval, intervalKey, isPair, type Interval } from '../../kit/chart-interval'
import {
  INTERVAL_KEY_PATTERN,
  SECTIONS,
  barInterval,
  chooseInterval,
  compareIntervals,
  defaultValue,
  draftFrame,
  favoriteForDigit,
  favoriteIntervals,
  favoriteKeys,
  intervalLabel,
  intervalSettings,
  parseInterval,
  presetsOf,
  sectionRows,
  shortLabel,
  showsLoadDays,
  timeSectionOf,
  toggleFavorite,
  validIntervalKey,
} from './timeframes'

const section = (id: string) => SECTIONS.find((item) => item.id === id)!
const keysOf = (id: string, settings: Settings = {}, customs: string[] = []) =>
  sectionRows(section(id), { settings: { barType: 'time', timeframe: 'M5', ...settings }, customs }).map(
    (row) => row.key,
  )

describe('周期面板的节与预设', () => {
  it('节的先后：秒、分钟、小时、日以上，再是 Tick、Volume、Delta、范围图、砖形图、Reversal、新价线图表、卡吉图、点数图', () => {
    expect(SECTIONS.map((item) => item.name)).toEqual([
      '秒',
      '分钟',
      '小时',
      '日以上',
      'Tick',
      'Volume',
      'Delta',
      '范围图',
      '砖形图',
      'Reversal',
      '新价线图表',
      '卡吉图',
      '点数图',
    ])
  })

  it('时间柱的周期各归一节、不重不漏，现有的都在', () => {
    const rows = SECTIONS.filter((item) => item.kind === 'time').flatMap((item) => keysOf(item.id))
    expect(rows).toEqual(TIMEFRAME_IDS)
    expect(keysOf('minutes')).toEqual(['M1', 'M2', 'M3', 'M5', 'M10', 'M15', 'M30', 'M45'])
    expect(keysOf('days')).toEqual(['D', 'D3', 'W', 'MN', 'MN3', 'MN6', 'Y'])
  })

  it('预设补齐 TradingView 周期下拉默认列表里缺的：5 / 10 / 15 / 30 / 45 秒、3 小时、6 个月', () => {
    expect(keysOf('seconds')).toEqual(['S1', 'S5', 'S10', 'S15', 'S30', 'S45'])
    expect(keysOf('hours')).toEqual(['H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12'])
    expect(keysOf('days')).toContain('MN6')
    // TradingView 的默认列表整张都在面板里：秒 1/5/10/15/30/45、分 1/2/3/5/10/15/30/45、时 1/2/3/4、日 1 日 1 周 1/3/6/12 月。
    const all = new Set(SECTIONS.filter((item) => item.kind === 'time').flatMap((item) => keysOf(item.id)))
    for (const id of ['S1', 'S5', 'S10', 'S15', 'S30', 'S45', 'M1', 'M2', 'M3', 'M5', 'M10', 'M15', 'M30', 'M45'])
      expect(all.has(id), id).toBe(true)
    for (const id of ['H1', 'H2', 'H3', 'H4', 'D', 'W', 'MN', 'MN3', 'MN6', 'Y']) expect(all.has(id), id).toBe(true)
    expect(translateText(frameLabel('S45'))).toBe('45 秒')
    expect(translateText(frameLabel('MN6'))).toBe('6 月')
  })

  it('非时间柱的预设：TradingView 有的用它的，没有的用 ATAS 的，再补上我们的默认大小', () => {
    expect(keysOf('tick')).toEqual(['tick:1', 'tick:10', 'tick:100', 'tick:500', 'tick:1000'])
    expect(keysOf('volume')).toEqual(['volume:100', 'volume:300', 'volume:500', 'volume:1000'])
    expect(keysOf('delta')).toEqual(['delta:100', 'delta:500', 'delta:1000', 'delta:1500'])
    expect(keysOf('range')).toEqual(['range:1', 'range:10', 'range:100', 'range:1000'])
    expect(keysOf('renko')).toEqual(['renko:2', 'renko:4', 'renko:6', 'renko:1000'])
    expect(keysOf('reversal')).toEqual(['reversal:7/4', 'reversal:10/5', 'reversal:1000/500'])
    // 价格型柱 TradingView 没列预设，Claude 定的；点数图 是 格子/反转格数。
    expect(keysOf('linebreak')).toEqual(['linebreak:3/1', 'linebreak:3/5', 'linebreak:3/15', 'linebreak:3/60'])
    expect(keysOf('kagi')).toEqual(['kagi:100', 'kagi:500', 'kagi:1000', 'kagi:5000'])
    expect(keysOf('pnf')).toEqual(['pnf:100/3', 'pnf:500/3', 'pnf:1000/1', 'pnf:1000/3'])
  })

  it('我们的默认大小一定在预设里（改了默认大小，面板跟着有）', () => {
    for (const kind of BAR_KINDS) {
      const defaults = isPair(kind)
        ? barInterval(kind, BAR_SIZES[kind], defaultValue(kind))
        : barInterval(kind, BAR_SIZES[kind])
      expect(presetsOf(kind).map(intervalKey)).toContain(intervalKey(defaults!))
    }
  })

  it('行上写全称，工具条上写简称', () => {
    const rows = sectionRows(section('minutes'), { settings: { timeframe: 'M5' }, customs: [] })
    expect(rows.find((row) => row.key === 'M5')!.label).toBe('5 分钟')
    expect(intervalLabel({ kind: 'range', size: 100 })).toBe('范围图 100')
    expect(intervalLabel({ kind: 'reversal', size: 7, value: 4 })).toBe('Reversal 7/4')
    expect(intervalLabel({ kind: 'linebreak', size: 3, value: 5 })).toBe('新价线图表 3/5m')
    expect(intervalLabel({ kind: 'kagi', size: 1000 })).toBe('卡吉图 1000')
    expect(intervalLabel({ kind: 'pnf', size: 1000, value: 3 })).toBe('点数图 1000/3')
    expect(shortLabel({ kind: 'time', id: 'M5' })).toBe('5m')
    expect(shortLabel({ kind: 'range', size: 100 })).toBe('范围图 100')
  })

  it('周期按钮上的字跟工具条上的简称一致', () => {
    const cases: Settings[] = [
      { barType: 'time', timeframe: 'H4' },
      { barType: 'range', barSize: 100 },
      { barType: 'reversal', barSize: 7, reversalValue: 4 },
      { barType: 'volume', barSize: 2.5 },
      { barType: 'linebreak', barSize: 3, lineBreakMinutes: 5 },
      { barType: 'kagi', barSize: 1000 },
      { barType: 'pnf', barSize: 1000, pnfReversal: 3 },
    ]
    for (const settings of cases)
      expect(shortLabel(currentInterval(settings))).toBe(timeframeLabel({ settings } as unknown as PanelContext))
  })
})

describe('当前的那一行', () => {
  const rowsOf = (id: string, settings: Settings, customs: string[] = []) =>
    sectionRows(section(id), { settings, customs })

  it('时间柱：只有当前的周期打勾', () => {
    const settings = { barType: 'time', timeframe: 'M15' }
    expect(
      rowsOf('minutes', settings)
        .filter((row) => row.current)
        .map((row) => row.key),
    ).toEqual(['M15'])
    expect(rowsOf('range', settings).some((row) => row.current)).toBe(false)
  })

  it('非时间柱：种类和大小都对得上的那一行打勾', () => {
    const settings = { barType: 'range', barSize: 100 }
    expect(
      rowsOf('range', settings)
        .filter((row) => row.current)
        .map((row) => row.key),
    ).toEqual(['range:100'])
    expect(rowsOf('tick', settings).some((row) => row.current)).toBe(false)
    expect(rowsOf('minutes', settings).some((row) => row.current)).toBe(false)
  })

  it('Reversal 要 Probe 和回撤都对上', () => {
    const settings = { barType: 'reversal', barSize: 7, reversalValue: 4 }
    expect(
      rowsOf('reversal', settings)
        .filter((row) => row.current)
        .map((row) => row.key),
    ).toEqual(['reversal:7/4'])
    const other = { barType: 'reversal', barSize: 7, reversalValue: 9 }
    // 设置里手改成不在列表里的 7/9：也列在 Reversal 一节里并打勾。
    const rows = rowsOf('reversal', other)
    expect(rows.map((row) => row.key)).toEqual(['reversal:7/4', 'reversal:7/9', 'reversal:10/5', 'reversal:1000/500'])
    expect(rows.find((row) => row.current)).toMatchObject({ key: 'reversal:7/9', custom: false })
  })

  it('点数图 要格子和反转格数都对上（第二个数住在 pnfReversal，不是 reversalValue）', () => {
    const settings = { barType: 'pnf', barSize: 500, pnfReversal: 3, reversalValue: 99 }
    expect(
      rowsOf('pnf', settings)
        .filter((row) => row.current)
        .map((row) => row.key),
    ).toEqual(['pnf:500/3'])
    expect(rowsOf('reversal', settings).some((row) => row.current)).toBe(false)
  })

  it('当前大小不在列表里（设置里手改的）：列在它那一节、按大小排好、打勾，也能点星，但不是自定义（没有删除）', () => {
    const rows = rowsOf('tick', { barType: 'tick', barSize: 37 })
    expect(rows.map((row) => row.key)).toEqual(['tick:1', 'tick:10', 'tick:37', 'tick:100', 'tick:500', 'tick:1000'])
    expect(rows.find((row) => row.current)).toMatchObject({ key: 'tick:37', custom: false, favorite: false })
  })
})

describe('自定义的周期', () => {
  it('出现在对应种类的那一节里，按大小排，行上有删除；别的节里没有', () => {
    const customs = ['tick:37', 'range:55', 'reversal:20/8', 'volume:2.5']
    const settings = { barType: 'time', timeframe: 'M5' }
    const tick = sectionRows(section('tick'), { settings, customs })
    expect(tick.map((row) => row.key)).toEqual(['tick:1', 'tick:10', 'tick:37', 'tick:100', 'tick:500', 'tick:1000'])
    expect(tick.filter((row) => row.custom).map((row) => row.key)).toEqual(['tick:37'])
    expect(keysOf('range', settings, customs)).toContain('range:55')
    expect(keysOf('volume', settings, customs)).toEqual([
      'volume:2.5',
      'volume:100',
      'volume:300',
      'volume:500',
      'volume:1000',
    ])
    expect(keysOf('reversal', settings, customs)).toContain('reversal:20/8')
    expect(keysOf('delta', settings, customs)).not.toContain('tick:37')
    expect(keysOf('minutes', settings, customs)).toEqual(['M1', 'M2', 'M3', 'M5', 'M10', 'M15', 'M30', 'M45'])
  })

  it('删掉（从列表里去掉）后就不见了；和预设撞上的不当自定义；不合法的存法丢掉', () => {
    const settings = { barType: 'time', timeframe: 'M5' }
    expect(keysOf('tick', settings, ['tick:37'])).toContain('tick:37')
    expect(keysOf('tick', settings, [])).not.toContain('tick:37')
    const rows = sectionRows(section('tick'), { settings, customs: ['tick:100', 'tick:0', 'tick:x', 'foo', 'M5'] })
    expect(rows.map((row) => row.key)).toEqual(['tick:1', 'tick:10', 'tick:100', 'tick:500', 'tick:1000'])
    expect(rows.some((row) => row.custom)).toBe(false)
  })

  it('时间柱的自定义周期出现在对应的节里（日、周、月都在「日以上」），按时长排，行上有删除；没有的节不受影响', () => {
    const settings = { barType: 'time', timeframe: 'M5' }
    const customs = ['M7', 'S7', 'H5', 'D5', 'W2', 'MN5', 'tick:37']
    const rowsOf = (id: string) => sectionRows(section(id), { settings, customs })
    expect(rowsOf('minutes').map((row) => row.key)).toEqual(['M1', 'M2', 'M3', 'M5', 'M7', 'M10', 'M15', 'M30', 'M45'])
    expect(rowsOf('minutes').find((row) => row.key === 'M7')).toMatchObject({ custom: true, label: '7 分钟' })
    expect(keysOf('seconds', settings, customs)).toEqual(['S1', 'S5', 'S7', 'S10', 'S15', 'S30', 'S45'])
    expect(keysOf('hours', settings, customs)).toEqual(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H8', 'H12'])
    expect(keysOf('days', settings, customs)).toEqual(['D', 'D3', 'D5', 'W', 'W2', 'MN', 'MN3', 'MN5', 'MN6', 'Y'])
    expect(
      rowsOf('days')
        .filter((row) => row.custom)
        .map((row) => row.key),
    ).toEqual(['D5', 'W2', 'MN5'])
    // 和预设撞上的不当自定义；不合法的丢掉。
    const rows = sectionRows(section('minutes'), { settings, customs: ['M5', 'M60', 'M0', 'M1440'] })
    expect(rows.some((row) => row.custom)).toBe(false)
    expect(rows.map((row) => row.key)).not.toContain('M60')
  })

  it('当前是自定义周期、把它删掉以后：它仍列在自己那一节里并打勾（不是自定义，没有删除），不会凭空消失', () => {
    const settings = { barType: 'time', timeframe: 'M7', favoriteTimeframes: ['M7'] }
    const rows = sectionRows(section('minutes'), { settings, customs: [] })
    expect(rows.find((row) => row.key === 'M7')).toMatchObject({ current: true, custom: false, favorite: true })
    expect(rows.filter((row) => row.current)).toHaveLength(1)
    // 别的节里没有它。
    expect(keysOf('hours', settings)).not.toContain('M7')
  })

  it('添加时间柱：单位加数字规范化成同一种写法（60 分钟 → 1 小时、24 小时 → 1 日、7 日 → 1 周、12 月 → 1 年）', () => {
    expect(draftFrame('M', 7, [])).toEqual({ ok: true, id: 'M7', label: '7 分钟', section: '分钟', folded: false })
    expect(draftFrame('S', 7, [])).toMatchObject({ ok: true, id: 'S7', section: '秒' })
    expect(draftFrame('H', 5, [])).toMatchObject({ ok: true, id: 'H5', section: '小时' })
    expect(draftFrame('D', 5, [])).toMatchObject({ ok: true, id: 'D5', section: '日以上' })
    expect(draftFrame('W', 3, [])).toMatchObject({ ok: true, id: 'W3', section: '日以上' })
    expect(draftFrame('MN', 5, [])).toMatchObject({ ok: true, id: 'MN5', section: '日以上' })
    expect(draftFrame('M', 90, [])).toMatchObject({ ok: true, id: 'M90', folded: false })
    // 并上去：加的是更大的单位，folded 让对话框说明。
    expect(draftFrame('M', 300, [])).toEqual({ ok: true, id: 'H5', label: '5 小时', section: '小时', folded: true })
    expect(draftFrame('H', 48, [])).toMatchObject({ ok: true, id: 'D2', folded: true })
    expect(draftFrame('D', 14, [])).toMatchObject({ ok: true, id: 'W2', folded: true })
    expect(draftFrame('S', 420, [])).toMatchObject({ ok: true, id: 'M7', folded: true })
    // 并上去之后正好是已有的预设：当作重复。
    expect(draftFrame('M', 180, [])).toEqual({ ok: false, problem: '列表里已经有 3 小时' })
    expect(draftFrame('H', 24, [])).toEqual({ ok: false, problem: '列表里已经有 1 日' })
    expect(draftFrame('D', 7, [])).toEqual({ ok: false, problem: '列表里已经有 1 周' })
    expect(draftFrame('MN', 12, [])).toEqual({ ok: false, problem: '列表里已经有 1 年' })
    expect(draftFrame('M', 60, [])).toEqual({ ok: false, problem: '列表里已经有 1 小时' })
  })

  it('添加时间柱：上限（秒 1–299、分 1–1439、时 1–23、日 1–365、周 1–52、月 1–120）：边界上的能加，超出一个就不行并写明', () => {
    expect(draftFrame('S', 59, []).ok).toBe(true)
    // 秒放到 299（#2307）：90 秒留在「秒」一节，240 秒并成 4 分钟，300 秒并成已有的 5 分钟，301 秒超限。
    expect(draftFrame('S', 90, [])).toMatchObject({ ok: true, id: 'S90', folded: false })
    expect(draftFrame('S', 299, []).ok).toBe(true)
    expect(draftFrame('S', 240, [])).toMatchObject({ ok: true, id: 'M4', folded: true })
    expect(draftFrame('S', 300, [])).toEqual({ ok: false, problem: '列表里已经有 5 分钟' })
    expect(draftFrame('S', 301, [])).toEqual({ ok: false, problem: '秒最多 299，更长的换大一点的单位' })
    expect(draftFrame('M', 1439, []).ok).toBe(true)
    expect(draftFrame('H', 23, []).ok).toBe(true)
    expect(draftFrame('D', 365, []).ok).toBe(true)
    expect(draftFrame('W', 52, []).ok).toBe(true)
    expect(draftFrame('MN', 120, []).ok).toBe(true)
    // 超出一个：并不上去（不是整倍数）时就是超限。
    expect(draftFrame('M', 1441, [])).toEqual({ ok: false, problem: '分钟最多 1439，更长的换大一点的单位' })
    expect(draftFrame('H', 25, [])).toEqual({ ok: false, problem: '小时最多 23，更长的换大一点的单位' })
    expect(draftFrame('D', 366, [])).toEqual({ ok: false, problem: '日最多 365，更长的换大一点的单位' })
    expect(draftFrame('W', 53, [])).toEqual({ ok: false, problem: '周最多 52，更长的换大一点的单位' })
    expect(draftFrame('MN', 121, [])).toEqual({ ok: false, problem: '月最多 120，更长的换大一点的单位' })
    expect(draftFrame('S', 3541, [])).toMatchObject({ ok: false })
  })

  it('添加时间柱：0、负数、小数、不是数的都不行；已经添加过的不重复加', () => {
    for (const bad of [0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(draftFrame('M', bad, []), String(bad)).toEqual({ ok: false, problem: '分钟要填正整数' })
    expect(draftFrame('M', 7, ['M7'])).toEqual({ ok: false, problem: '列表里已经有 7 分钟' })
    // 换一种写法也是同一个：已有 H5 时再加 300 分钟是重复。
    expect(draftFrame('M', 300, ['H5'])).toEqual({ ok: false, problem: '列表里已经有 5 小时' })
    expect(draftFrame('M', 7, ['M8'])).toMatchObject({ ok: true })
  })

  it('周期归哪一节', () => {
    expect(timeSectionOf('S45')?.name).toBe('秒')
    expect(timeSectionOf('M7')?.name).toBe('分钟')
    expect(timeSectionOf('MN6')?.name).toBe('日以上')
    expect(timeSectionOf('Y')?.name).toBe('日以上')
    expect(timeSectionOf('tick:5')).toBeUndefined()
  })

  it('大小的范围：Tick、范围图、砖形图、Reversal 是 1–1,000,000 的整数，Volume、Delta 可以有小数', () => {
    expect(barInterval('tick', 37)).toEqual({ kind: 'tick', size: 37 })
    expect(barInterval('tick', 0)).toBeNull()
    expect(barInterval('tick', 2.5)).toBeNull()
    expect(barInterval('tick', 1_000_001)).toBeNull()
    expect(barInterval('range', Number.NaN)).toBeNull()
    expect(barInterval('volume', 2.5)).toEqual({ kind: 'volume', size: 2.5 })
    expect(barInterval('delta', 0.5)).toBeNull()
    expect(barInterval('reversal', 7, 4)).toEqual({ kind: 'reversal', size: 7, value: 4 })
    expect(barInterval('reversal', 7)).toBeNull()
    expect(barInterval('reversal', 7, 0)).toBeNull()
    expect(barInterval('linebreak', 3, 5)).toEqual({ kind: 'linebreak', size: 3, value: 5 })
    expect(barInterval('linebreak', 3)).toBeNull()
    expect(barInterval('linebreak', 2.5, 5)).toBeNull()
    // 分钟数不超过一天。
    expect(barInterval('linebreak', 3, 1440)).toEqual({ kind: 'linebreak', size: 3, value: 1440 })
    expect(barInterval('linebreak', 3, 1441)).toBeNull()
    expect(barInterval('kagi', 0)).toBeNull()
    expect(barInterval('pnf', 1000, 3)).toEqual({ kind: 'pnf', size: 1000, value: 3 })
    expect(barInterval('pnf', 1000)).toBeNull()
  })

  it('存法往返：时间柱写 id，非时间柱写 种类:大小，Reversal 写 Probe/Value', () => {
    const cases: [string, Interval][] = [
      ['M5', { kind: 'time', id: 'M5' }],
      ['MN3', { kind: 'time', id: 'MN3' }],
      ['tick:37', { kind: 'tick', size: 37 }],
      ['volume:2.5', { kind: 'volume', size: 2.5 }],
      ['reversal:7/4', { kind: 'reversal', size: 7, value: 4 }],
      ['linebreak:3/5', { kind: 'linebreak', size: 3, value: 5 }],
      ['kagi:1000', { kind: 'kagi', size: 1000 }],
      ['pnf:1000/3', { kind: 'pnf', size: 1000, value: 3 }],
    ]
    for (const [key, interval] of cases) {
      expect(parseInterval(key)).toEqual(interval)
      expect(intervalKey(interval)).toBe(key)
    }
    for (const bad of [
      '',
      'M0',
      'M60',
      'foo',
      'tick',
      'tick:',
      'tick:-1',
      'tick:1.5',
      'tick:0',
      'range:9999999',
      'reversal:7',
      'reversal:7/0',
      'pnf:1000',
      'pnf:1000/0',
      'linebreak:3',
      'linebreak:3/1441',
    ])
      expect(parseInterval(bad)).toBeNull()
  })
})

describe('收藏', () => {
  it('读出来去重、丢掉不合法的，按时间柱在前、再 Tick、Volume、Delta、范围图、砖形图、Reversal，同一种按大小排', () => {
    const stored = [
      'reversal:7/4',
      'range:100',
      'H1',
      'tick:500',
      'foo',
      'M5',
      'range:10',
      'tick:500',
      'D',
      'volume:300',
    ]
    expect(favoriteKeys(stored)).toEqual([
      'M5',
      'H1',
      'D',
      'tick:500',
      'volume:300',
      'range:10',
      'range:100',
      'reversal:7/4',
    ])
    expect(favoriteIntervals('not a list')).toEqual([])
    expect(favoriteIntervals(undefined)).toEqual([])
  })

  it('点星：没收藏的加上、收藏的取消，结果是排好的；非时间柱也能收藏', () => {
    let favorites = ['M5', 'H1', 'D']
    favorites = toggleFavorite(favorites, 'range:100')
    expect(favorites).toEqual(['M5', 'H1', 'D', 'range:100'])
    favorites = toggleFavorite(favorites, 'M1')
    expect(favorites).toEqual(['M1', 'M5', 'H1', 'D', 'range:100'])
    favorites = toggleFavorite(favorites, 'tick:37')
    expect(favorites).toEqual(['M1', 'M5', 'H1', 'D', 'tick:37', 'range:100'])
    favorites = toggleFavorite(favorites, 'H1')
    expect(favorites).toEqual(['M1', 'M5', 'D', 'tick:37', 'range:100'])
    expect(toggleFavorite(favorites, 'range:100')).toEqual(['M1', 'M5', 'D', 'tick:37'])
  })

  it('面板里每一行知道自己收藏了没有', () => {
    const settings = { barType: 'time', timeframe: 'M5', favoriteTimeframes: ['M5', 'range:100'] }
    const rows = (id: string) => sectionRows(section(id), { settings, customs: [] })
    expect(
      rows('minutes')
        .filter((row) => row.favorite)
        .map((row) => row.key),
    ).toEqual(['M5'])
    expect(
      rows('range')
        .filter((row) => row.favorite)
        .map((row) => row.key),
    ).toEqual(['range:100'])
  })

  it('收藏了但不在预设里的（删掉了自定义的收藏）也列在它那一节里，才点得掉星', () => {
    const settings = { barType: 'time', timeframe: 'M5', favoriteTimeframes: ['M5', 'tick:37'] }
    const rows = sectionRows(section('tick'), { settings, customs: [] })
    expect(rows.find((row) => row.key === 'tick:37')).toMatchObject({ favorite: true, custom: false })
  })

  it('数字键切第 N 个收藏：收藏格式换了（带非时间柱）以后，1–9、0 仍按工具条上从左到右的先后切对', () => {
    const stored = ['range:100', 'M5', 'H1', 'D', 'tick:500', 'M1', 'M15', 'M30', 'H4', 'W', 'MN']
    // 排好的先后：M1 M5 M15 M30 H1 H4 D W MN | tick:500 range:100（共 11 个，第 11 个没有数字键）
    expect(favoriteIntervals(stored).map(intervalKey)).toEqual([
      'M1',
      'M5',
      'M15',
      'M30',
      'H1',
      'H4',
      'D',
      'W',
      'MN',
      'tick:500',
      'range:100',
    ])
    expect(favoriteForDigit(stored, '1')).toEqual({ kind: 'time', id: 'M1' })
    expect(favoriteForDigit(stored, '5')).toEqual({ kind: 'time', id: 'H1' })
    expect(favoriteForDigit(stored, '9')).toEqual({ kind: 'time', id: 'MN' })
    expect(favoriteForDigit(stored, '0')).toEqual({ kind: 'tick', size: 500 })
    expect(favoriteForDigit(['M5', 'range:100'], '2')).toEqual({ kind: 'range', size: 100 })
    expect(favoriteForDigit(['M5', 'range:100'], '3')).toBeUndefined()
    expect(favoriteForDigit(['M5'], 'a')).toBeUndefined()
  })
})

describe('favoriteTimeframes 字段', () => {
  const field: FieldSpec = {
    key: 'favoriteTimeframes',
    label: '收藏',
    tab: 'interval',
    type: 'list',
    default: ['M5'],
    pattern: INTERVAL_KEY_PATTERN,
    valid: validIntervalKey,
    max: 30,
  }

  it('时间柱和非时间柱的存法都收，去重；形状不对的整个拒绝', () => {
    expect(coerce(field, ['M5', 'range:100', 'reversal:7/4', 'M5'])).toEqual(['M5', 'range:100', 'reversal:7/4'])
    expect(coerce(field, ['linebreak:3/5', 'kagi:1000', 'pnf:1000/3'])).toEqual([
      'linebreak:3/5',
      'kagi:1000',
      'pnf:1000/3',
    ])
    expect(coerce(field, ['pnf:1000'])).toBeUndefined()
    expect(coerce(field, 'H1, tick:37')).toEqual(['H1', 'tick:37'])
    // 任意合法的「单位 + 数字」都收；不是规范写法、超上限的拒绝。
    expect(coerce(field, ['M5', 'M7', 'S45', 'MN6'])).toEqual(['M5', 'M7', 'S45', 'MN6'])
    for (const bad of ['M0', 'M60', 'H24', 'X9', 'M1440', 'MN12', 'D1', 'S60'])
      expect(coerce(field, ['M5', bad]), bad).toBeUndefined()
    expect(coerce(field, ['range:'])).toBeUndefined()
    expect(coerce(field, ['reversal:7'])).toBeUndefined()
    expect(coerce(field, 5)).toBeUndefined()
    expect(coerce(field, [])).toEqual([])
  })
})

describe('选一个周期', () => {
  it('选固定砖高清掉百分比；百分比生效时列表里不勾固定大小', () => {
    const interval = { kind: 'renko', size: 6 } as const
    expect(intervalSettings(interval)).toContainEqual(['boxPercent', 0])
    expect(checkedIntervalKey({ barType: 'renko', barSize: 6, boxPercent: 1 })).toBeNull()
    expect(checkedIntervalKey({ barType: 'renko', barSize: 6, boxPercent: 0 })).toBe('renko:6')
  })

  const dispatchTo = (actions: PanelAction[]) =>
    ({
      settings: {},
      dispatch: (action: PanelAction) => (actions.push(action), { ok: true }),
    }) as unknown as PanelContext
  const sets = (actions: PanelAction[]) =>
    actions.map((action) => (action.type === 'set' ? [action.key, action.value] : action.type))

  it('时间柱：柱类型改回时间，周期换成它', () => {
    const actions: PanelAction[] = []
    chooseInterval(dispatchTo(actions), { kind: 'time', id: 'H1' })
    expect(sets(actions)).toEqual([
      ['barType', 'time'],
      ['timeframe', 'H1'],
    ])
  })

  it('非时间柱：大小先改、种类最后改；Reversal 连回撤一起改', () => {
    const range: PanelAction[] = []
    chooseInterval(dispatchTo(range), { kind: 'range', size: 100 })
    expect(sets(range)).toEqual([
      ['barSize', 100],
      ['barType', 'range'],
    ])
    const reversal: PanelAction[] = []
    chooseInterval(dispatchTo(reversal), { kind: 'reversal', size: 7, value: 4 })
    expect(sets(reversal)).toEqual([
      ['barSize', 7],
      ['reversalValue', 4],
      ['barType', 'reversal'],
    ])
    const pnf: PanelAction[] = []
    chooseInterval(dispatchTo(pnf), { kind: 'pnf', size: 1000, value: 3 })
    expect(sets(pnf)).toEqual([
      ['barSize', 1000],
      ['pnfReversal', 3],
      ['boxPercent', 0],
      ['barType', 'pnf'],
    ])
    const linebreak: PanelAction[] = []
    chooseInterval(dispatchTo(linebreak), { kind: 'linebreak', size: 3, value: 1 })
    expect(sets(linebreak)).toEqual([
      ['barSize', 3],
      ['lineBreakMinutes', 1],
      ['barType', 'linebreak'],
    ])
  })
})

describe('加载天数什么时候出现', () => {
  const layer = (ref: string) => ({ id: ref, ref, hidden: false })
  const time = { barType: 'time', timeframe: 'M5', chartType: 'candles' }

  it('非时间柱从逐笔建，出现', () => {
    expect(showsLoadDays({ ...time, barType: 'tick', barSize: 500 }, [])).toBe(true)
    expect(showsLoadDays({ ...time, barType: 'reversal', barSize: 7, reversalValue: 4 }, [])).toBe(true)
    expect(showsLoadDays({ ...time, barType: 'pnf', barSize: 1000, pnfReversal: 3 }, [])).toBe(true)
  })

  it('时间柱接数据源的 K 线时不出现；足迹或集群统计让它从逐笔建时出现（到日线）', () => {
    expect(showsLoadDays(time, [])).toBe(false)
    expect(showsLoadDays(time, [layer('rsi')])).toBe(false)
    expect(showsLoadDays({ ...time, chartType: 'footprint' }, [])).toBe(true)
    expect(showsLoadDays(time, [layer('cluster-statistics')])).toBe(true)
    expect(showsLoadDays({ ...time, chartType: 'footprint', timeframe: 'W' }, [])).toBe(false)
  })

  it('Order Flow 只加载最近几分钟，不按天数，不出现', () => {
    expect(showsLoadDays({ ...time, chartType: 'orderFlow' }, [])).toBe(false)
    expect(showsLoadDays({ ...time, chartType: 'orderFlow', barType: 'tick', barSize: 500 }, [])).toBe(false)
  })
})

describe('排序', () => {
  it('时间柱在前（从短到长），非时间柱按种类再按大小', () => {
    const list: Interval[] = [
      { kind: 'range', size: 100 },
      { kind: 'time', id: 'H1' },
      { kind: 'tick', size: 500 },
      { kind: 'time', id: 'M1' },
      { kind: 'range', size: 10 },
      { kind: 'reversal', size: 7, value: 9 },
      { kind: 'reversal', size: 7, value: 4 },
      { kind: 'pnf', size: 100, value: 3 },
      { kind: 'kagi', size: 500 },
      { kind: 'linebreak', size: 3, value: 5 },
    ]
    expect([...list].sort(compareIntervals).map(intervalKey)).toEqual([
      'M1',
      'H1',
      'tick:500',
      'range:10',
      'range:100',
      'reversal:7/4',
      'reversal:7/9',
      'linebreak:3/5',
      'kagi:500',
      'pnf:100/3',
    ])
  })
})

describe('任意合法的周期 id', () => {
  it('parseInterval 认任意「单位 + 数字」，不认等价写法与超上限的', () => {
    for (const id of ['M7', 'S45', 'H3', 'D2', 'W2', 'MN6']) expect(parseInterval(id)).toEqual({ kind: 'time', id })
    for (const id of ['M0', 'M60', 'X9', 'M1440', 'H24', 'MN12']) expect(parseInterval(id), id).toBeNull()
  })

  it('名字、简称按周期的文法写', () => {
    expect(intervalLabel({ kind: 'time', id: 'M7' })).toBe('7 分钟')
    expect(intervalLabel({ kind: 'time', id: 'MN6' })).toBe('6 月')
    expect(shortLabel({ kind: 'time', id: 'S45' })).toBe('45s')
  })

  it('排序按时长，不按预设表的先后：7 分钟在 5 分钟和 10 分钟之间，6 月在 3 月和 1 年之间', () => {
    const list = ['Y', 'MN6', 'M10', 'MN3', 'M7', 'M5', 'S45', 'H3', 'H2'].map((id): Interval => ({ kind: 'time', id }))
    expect([...list].sort(compareIntervals).map(intervalKey)).toEqual([
      'S45',
      'M5',
      'M7',
      'M10',
      'H2',
      'H3',
      'MN3',
      'MN6',
      'Y',
    ])
  })

  it('自定义的时间柱周期只出现在它所属的那一节', () => {
    expect(keysOf('minutes', {}, ['M7'])).toContain('M7')
    expect(keysOf('hours', {}, ['M7'])).not.toContain('M7')
    expect(keysOf('seconds', {}, ['M7'])).not.toContain('M7')
  })
})
