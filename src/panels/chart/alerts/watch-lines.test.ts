// SPDX-License-Identifier: AGPL-3.0-only
import { applyAlertAction, checkWatch, type AlertWatchDraft, type PriceAlert } from '@katanaview/alerts'
import type { Bar, Drawing } from '@katanaview/chart'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { MA_CROSS_SCRIPT } from '../../../analysis/script/examples'
import { activateLocale } from '../../../i18n/i18n'
import type { Layer, PanelInstance } from '../../kit/types'
import { drawingLine, followWatch, layerLines, layerOffer } from './watch-lines'

beforeAll(() => activateLocale('zh-CN'))

const layer = (id: string, ref: string, more: Partial<Layer> = {}): Layer => ({ id, ref, hidden: false, ...more })
const base = { interval: 'M5', panel: 'w' }
const none = { price: 100, last: () => null }
const drawing = (kind: string, points: [number, number][], more: Record<string, unknown> = {}) =>
  ({
    id: 'd1',
    kind,
    points: points.map(([time, price]) => ({ time, price })),
    style: { color: '#fff', width: 1, ...(more.style as object) },
    ...Object.fromEntries(Object.entries(more).filter(([key]) => key !== 'style')),
  }) as unknown as Drawing

const bars: Bar[] = Array.from({ length: 60 }, (_, index) => {
  const close = 100 + Math.sin(index / 5) * 10
  return { time: index * 300_000, open: close, high: close + 1, low: close - 1, close, volume: 10 }
})

describe('图上的指标能看哪几条线', () => {
  it('RSI 在副图：默认是它穿过最外面的参考线里离现在近的那条（70 或 30，不是中间的 50）', () => {
    const lines = layerLines(layer('l1', 'rsi'), bars)
    if (!lines.ok) throw new Error(lines.reason)
    const offer = layerOffer(base, lines, { price: 100, last: () => 53.4 })
    expect(offer.lines[offer.left]!.series).toMatchObject({ kind: 'study', layer: 'l1', study: 'rsi' })
    expect(offer.lines.some(({ series }) => series.kind === 'price')).toBe(false)
    expect(offer).toMatchObject({ right: 'value', value: 70, interval: 'M5', panel: 'w' })
    expect(layerOffer(base, lines, { price: 100, last: () => 35 }).value).toBe(30)
  })

  it('均线叠在主图：默认是价格穿过它', () => {
    const lines = layerLines(layer('l1', 'sma'), bars)
    if (!lines.ok) throw new Error(lines.reason)
    const offer = layerOffer(base, lines, none)
    expect(offer.lines[offer.left]!.series).toEqual({ kind: 'price' })
    expect(offer.lines[offer.right as number]!.series).toMatchObject({ kind: 'study', study: 'sma' })
  })

  it('服务算不出同一个数的写明原因，不能加', () => {
    expect(layerLines(layer('l1', 'obv'), bars)).toMatchObject({ ok: false, reason: expect.stringContaining('起点') })
    expect(layerLines(layer('l1', 'script', { script: '{' }), bars).ok).toBe(false)
    expect(layerLines(layer('l1', 'nope'), bars).ok).toBe(false)
  })

  it('脚本策略：开多、开空、平仓各一种信号，排在它画的线前面；点中标记先选信号', () => {
    const lines = layerLines(layer('l1', 'script', { script: JSON.stringify(MA_CROSS_SCRIPT) }), bars)
    if (!lines.ok) throw new Error(lines.reason)
    expect(lines.lines.map(({ series }) => (series.kind === 'strategy' ? series.pick : series.kind))).toEqual([
      'any',
      'long',
      'short',
      'exit',
      'script',
      'script',
    ])
    // 服务跑的是定义里的源码，不是整份定义。
    expect(lines.lines[0]!.series).toMatchObject({ source: MA_CROSS_SCRIPT.source, slots: 2, inputs: [9, 21] })
    const offer = layerOffer(base, lines, { ...none, pick: (series) => series.kind === 'strategy' })
    expect(offer.lines[offer.left]).toMatchObject({ mark: true, series: { kind: 'strategy', pick: 'any' } })
  })
})

describe('画线换成判定用的线', () => {
  it('时刻是毫秒；趋势线只到两头，射线、延长线往外伸；从右往左画的方向也对', () => {
    const points: [number, number][] = [
      [100, 10],
      [200, 20],
    ]
    expect(drawingLine(drawing('trend-line', points), false)).toMatchObject({
      a: { time: 100_000, price: 10 },
      b: { time: 200_000, price: 20 },
      from: 100_000,
      to: 200_000,
      offset: null,
    })
    expect(drawingLine(drawing('trend-line', points, { style: { extendRight: true } }), false)).toMatchObject({
      from: 100_000,
      to: null,
    })
    expect(drawingLine(drawing('ray', points), false)).toMatchObject({ from: 100_000, to: null })
    expect(drawingLine(drawing('extended-line', points), false)).toMatchObject({ from: null, to: null })
    // 第二点在左边的射线往左伸。
    expect(drawingLine(drawing('ray', [points[1]!, points[0]!]), false)).toMatchObject({ from: null, to: 200_000 })
  })

  it('水平线、水平射线、矩形、平行通道；不是线的没有', () => {
    expect(drawingLine(drawing('horizontal-line', [[100, 10]]), true)).toMatchObject({ b: null, from: null, to: null })
    expect(drawingLine(drawing('horizontal-ray', [[100, 10]]), true)).toMatchObject({ b: null, from: 100_000 })
    expect(
      drawingLine(
        drawing('rectangle', [
          [200, 20],
          [100, 10],
        ]),
        true,
      ),
    ).toMatchObject({ a: { price: 10 }, b: null, offset: 10, from: 100_000, to: 200_000, log: false })
    const channel = drawingLine(
      drawing('parallel-channel', [
        [100, 10],
        [200, 20],
        [100, 13],
      ]),
      false,
    )
    expect(channel).toMatchObject({ a: { price: 10 }, b: { price: 20 }, offset: 3 })
    expect(drawingLine(drawing('text', [[100, 10]]), false)).toBeNull()
  })
})

describe('图上改了，提醒跟着换', () => {
  const armed = (watch: AlertWatchDraft, condition: PriceAlert['condition'], price = 0) => {
    const { book, result } = applyAlertAction(
      { alerts: [], log: [] },
      { type: 'create', symbol: 'X.SIM', condition, price, watch },
      1000,
      () => 'a1',
    )
    if (!result.ok) throw new Error(result.message.message)
    return book.alerts[0] as PriceAlert & { watch: NonNullable<PriceAlert['watch']> }
  }
  const widget = (layers: Layer[], drawings: Drawing[] = []) =>
    ({ config: { layers }, drawings: { 'X.SIM': drawings } }) as unknown as PanelInstance
  const rsi = () => {
    const lines = layerLines(layer('l1', 'rsi'), bars)
    if (!lines.ok) throw new Error(lines.reason)
    const { series, label } = lines.lines[0]!
    return armed({ ...base, timing: 'close', left: series, label }, 'above', 70)
  }

  it('没改、只改颜色不动；改了参数换成新的，名字也换', () => {
    const alert = rsi()
    expect(followWatch(alert, widget([layer('l1', 'rsi')]), false)).toBeNull()
    expect(followWatch(alert, widget([layer('l1', 'rsi', { params: { color: '#123456' } })]), false)).toBeNull()
    const next = followWatch(alert, widget([layer('l1', 'rsi', { params: { length: 21 } })]), false)
    expect(next).toMatchObject({ orphan: false, watch: { left: { inputs: { length: 21 } } } })
    expect(next!.watch!.label).toContain('21')
    expect(checkWatch(alert, next!.watch)).toBeNull()
  })

  it('指标删了标成图上没有；撤销删除又标回来；那张图不在就不知道，不动', () => {
    const alert = rsi()
    expect(followWatch(alert, widget([]), false)).toEqual({ orphan: true })
    const orphan = { ...alert, watch: { ...alert.watch, orphan: true } }
    expect(followWatch(orphan, widget([]), false)).toBeNull()
    expect(followWatch(orphan, widget([layer('l1', 'rsi')]), false)).toEqual({ orphan: false })
    expect(followWatch(alert, undefined, false)).toBeNull()
  })

  it('画线挪了位置换成新的位置', () => {
    const line = drawing('trend-line', [
      [100, 10],
      [200, 20],
    ])
    const alert = armed(
      {
        ...base,
        timing: 'close',
        left: { kind: 'price' },
        label: '价格',
        line: drawingLine(line, false)!,
        against: '趋势线',
      },
      'cross',
    )
    expect(followWatch(alert, widget([], [line]), false)).toBeNull()
    const moved = drawing('trend-line', [
      [100, 10],
      [200, 25],
    ])
    expect(followWatch(alert, widget([], [moved]), false)).toMatchObject({ watch: { line: { b: { price: 25 } } } })
    expect(followWatch(alert, widget([], []), false)).toEqual({ orphan: true })
  })

  it('脚本改坏了也换过去：服务照实说跑不起来，不拿旧的假装还在看', () => {
    const lines = layerLines(layer('l1', 'script', { script: JSON.stringify(MA_CROSS_SCRIPT) }), bars)
    if (!lines.ok) throw new Error(lines.reason)
    const { series, label } = lines.lines[0]!
    const alert = armed({ ...base, timing: 'close', left: series, label }, 'signal')
    const next = followWatch(alert, widget([layer('l1', 'script', { script: '坏了' })]), false)
    expect(next).toMatchObject({ orphan: false, watch: { left: { source: '坏了' }, label } })
  })
})
