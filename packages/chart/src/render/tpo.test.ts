// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type TpoOptions } from '../model/types'
import type { Frame } from './frame'
import { drawTpo, tpoColor } from './tpo'

type Call = { op: string; args: unknown[]; fill?: unknown }
function recorder() {
  const calls: Call[] = []
  const state: Record<string, unknown> = {}
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key]
      return (...args: unknown[]) => calls.push({ op: key, args, fill: target.fillStyle })
    },
    set(target, key: string, value) {
      target[key] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

const DAY = Date.UTC(2026, 9, 8)
const MIN = 60_000
const bar = (minute: number, low: number, high: number): Bar => ({
  time: DAY + minute * MIN,
  open: low,
  high,
  low,
  close: high,
  volume: 1,
})
// 30 分钟柱、一根一块：A 99–103，B 102–104，01:00 缺了，D 103。
const bars = [bar(0, 99, 103), bar(30, 102, 104), bar(90, 103, 103)]

function frame(tpo: Partial<TpoOptions> = {}): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    seriesType: 'tpo',
    intervalMs: 30 * MIN,
    timeScale: { barSpacing: 10, rightOffset: 0 },
    footprint: { tickSize: 1 },
    tpo: { rows: 1, ...tpo },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(200)
  price.autoFit(97, 106, 103)
  return {
    bars,
    time,
    price,
    options,
    precision: 0,
    now: 0,
    layout: {
      width: 460,
      height: 228,
      paneWidth: 400,
      paneHeight: 200,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const extent = { from: 0, to: 2 }

describe('TPO 的画法', () => {
  it('合并：每行的字母从时段开始往右一个挨一个排，一列一根柱宽；价值区外的淡一些', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawTpo(ctx, f, extent)
    const texts = calls.filter((call) => call.op === 'fillText')
    const left = Math.round(f.time.xOf(0) - 5)
    const row = (y: number) =>
      texts.filter((call) => Math.abs((call.args[2] as number) - Math.round(f.price.yOf(y))) <= 1)
    // 一列 10px，留 1px 缝，字母写在 9px 的正中
    expect(row(103).map((call) => [call.args[0], call.args[1]])).toEqual([
      ['A', left + 4.5],
      ['B', left + 14.5],
      ['D', left + 24.5],
    ])
    // 价值区 99–103：104 那行在外面
    expect(row(104).map((call) => [call.args[0], call.fill])).toEqual([['B', tpoColor(1, 0.45)]])
    expect(row(99)[0].fill).toBe(tpoColor(0, 1))
  })

  it('POC 线先画（在字母下面），横贯这个时段；初始平衡在轮廓左边一道竖线', () => {
    const { ctx, calls } = recorder()
    const f = frame()
    drawTpo(ctx, f, extent)
    const rects = calls.filter((call) => call.op === 'fillRect')
    const poc = rects[0]
    expect(poc.fill).toBe(f.options.colors.line)
    expect([poc.args[0], (poc.args[0] as number) + (poc.args[2] as number)]).toEqual([
      Math.round(f.time.xOf(0) - 5),
      Math.round(f.time.xOf(2) + 5),
    ])
    expect(calls.findIndex((call) => call.op === 'fillRect')).toBeLessThan(
      calls.findIndex((call) => call.op === 'fillText'),
    )
    const ib = rects[rects.length - 1]
    expect([ib.fill, ib.args[0], ib.args[2]]).toEqual([
      f.options.colors.textMuted,
      Math.round(f.time.xOf(0) - 5 - 4),
      2,
    ])
  })

  it('拆开：每块放在它自己那根柱上；色块模式画方块', () => {
    const { ctx, calls } = recorder()
    const f = frame({ split: true })
    drawTpo(ctx, f, extent)
    const d = calls.find((call) => call.op === 'fillText' && call.args[0] === 'D')!
    expect(d.args[1]).toBe(Math.round(f.time.xOf(2) - 5) + 4.5)
    const blocks = recorder()
    drawTpo(blocks.ctx, frame({ display: 'blocks' }), extent)
    expect(blocks.calls.filter((call) => call.op === 'fillText')).toEqual([])
    expect(blocks.calls.filter((call) => call.op === 'fillRect').length).toBe(1 + 9 + 1)
  })
})
