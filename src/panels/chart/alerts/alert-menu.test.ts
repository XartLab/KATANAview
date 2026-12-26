// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Drawing, StudyData } from '@katanaview/chart'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { MA_CROSS_SCRIPT } from '../../../analysis/script/examples'
import { activateLocale } from '../../../i18n/i18n'
import type { Layer, MenuEntry, PanelContext, ShellDialog } from '../../kit/types'
import { alertItems, studyAt, type AlertPoint } from './alert-menu'

beforeAll(() => activateLocale('zh-CN'))

type Item = Extract<MenuEntry, { type: 'item' }>
const bars: Bar[] = Array.from({ length: 10 }, (_, index) => ({
  time: index * 1000,
  open: 100,
  high: 101,
  low: 99,
  close: 100,
  volume: 1,
}))
const data: StudyData[] = [
  { id: 'ma', pane: 'main', precision: 2, plots: [{ key: 'ma', title: 'MA', values: bars.map(() => 50) }] },
  { id: 'rsi', pane: 'rsi', precision: 2, plots: [{ key: 'rsi', title: 'RSI', values: bars.map(() => 63) }] },
]
/** 每根 10 像素宽；主图 0–100，副图 100–200；价每 1 占 1 像素，窗格底边是 0。 */
const chart = {
  panes: () =>
    [
      { id: 'main', top: 0, height: 100, collapsed: false },
      { id: 'rsi', top: 100, height: 100, collapsed: false },
    ] as never,
  studyData: () => data,
  priceToCoordinate: (value: number) => 100 - value,
  timeToCoordinate: (time: number) => time / 100,
  coordinateToTime: (x: number) => (x < 0 || x > 95 ? null : Math.round(x / 10) * 1000),
  mainSeries: () => ({ bars: () => bars }) as never,
}
const LAYERS: Layer[] = [
  { id: 'ma', ref: 'sma', hidden: false },
  { id: 'rsi', ref: 'rsi', hidden: false },
  { id: 'obv', ref: 'obv', hidden: false },
  { id: 'st', ref: 'script', hidden: false, script: JSON.stringify(MA_CROSS_SCRIPT) },
]
const point = (more: Partial<AlertPoint>): AlertPoint => ({
  x: 50,
  y: 5,
  hit: null,
  legend: null,
  drawing: null,
  ...more,
})
function open(more: Partial<AlertPoint>, settings: Record<string, unknown> = {}) {
  const dialogs: ShellDialog[] = []
  const ctx = {
    settings: { barType: 'time', timeframe: 'M5', chartType: 'candles', ...settings },
    instance: { id: 'w', symbol: 'X.SIM', config: { layers: LAYERS } },
    openDialog: (dialog: ShellDialog) => dialogs.push(dialog),
  } as unknown as PanelContext
  const items = alertItems(ctx, null, chart, point(more)) as Item[]
  return {
    items,
    offer: (index = 0) => {
      items[index]!.onSelect()
      const dialog = dialogs.at(-1)
      return dialog?.type === 'alert' ? dialog.watch! : null
    },
  }
}

describe('右键指标、画线、策略信号加提醒', () => {
  it('离线 6 像素以内算点中；副图里空的地方算那个指标；主图空的地方没有', () => {
    expect(studyAt(chart, 50, 55)?.layer).toBe('ma')
    expect(studyAt(chart, 50, 60)).toBeNull()
    expect(studyAt(chart, 50, 195)?.layer).toBe('rsi')
    expect(open({ y: 5 }).items).toEqual([])
  })

  it('均线：价格穿过它；图例那一行、副图一样能开', () => {
    const { items, offer } = open({ y: 50 })
    expect(items[0]!.label).toContain('加提醒')
    expect(offer()).toMatchObject({ interval: 'M5', panel: 'w', left: 0, right: 1 })
    expect(open({ legend: 'rsi' }).offer()).toMatchObject({ right: 'value', value: 70 })
    expect(open({ y: 160 }).offer()!.lines[0]!.last).toBe(63)
  })

  it('点中策略的成交标记：先选信号', () => {
    const offer = open({ hit: 'mark:series:strategy:st:3' }).offer()!
    expect(offer.lines[offer.left]!.series).toMatchObject({ kind: 'strategy', pick: 'any' })
  })

  it('画线给画线的；加不了的灰着写原因；非时间柱都灰着', () => {
    const drawing = {
      id: 'd',
      kind: 'horizontal-line',
      points: [{ time: 1, price: 90 }],
      style: {},
    } as unknown as Drawing
    expect(open({ drawing }).offer()).toMatchObject({ line: { label: '水平线', line: { points: [{ price: 90 }] } } })
    expect(open({ legend: 'obv' }).items[0]).toMatchObject({ disabled: true, hint: expect.stringContaining('起点') })
    expect(open({ drawing }, { barType: 'range' }).items[0]).toMatchObject({ disabled: true })
  })

  it('趋势线走到头了，没延长就先不给加；延长了能加', () => {
    const trend = (style: object, to = 5) =>
      ({
        id: 'd',
        kind: 'trend-line',
        points: [
          { time: 1, price: 90 },
          { time: to, price: 95 },
        ],
        style,
      }) as unknown as Drawing
    expect(open({ drawing: trend({}) }).items[0]).toMatchObject({
      disabled: true,
      hint: expect.stringContaining('延长'),
    })
    expect(open({ drawing: trend({ extendRight: true }) }).items[0]!.disabled).toBeUndefined()
    expect(open({ drawing: trend({}, 20) }).items[0]!.disabled).toBeUndefined()
    // 两个点在同一根上：图上是竖的，没有价格。
    expect(open({ drawing: trend({ extendRight: true }, 1) }).items[0]).toMatchObject({ disabled: true })
  })

  it('一根 K 线上没有唯一价格的画图：灰着写原因', () => {
    const drawing = { id: 'd', kind: 'fib-retracement', points: [], style: {} } as unknown as Drawing
    const [item] = open({ drawing }).items
    expect(item).toMatchObject({ disabled: true, hint: expect.stringContaining('没有唯一的价格') })
  })
})
