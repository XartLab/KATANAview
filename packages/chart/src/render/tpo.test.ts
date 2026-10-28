// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import * as tpoModel from '../model/tpo'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type TpoOptions } from '../model/types'
import type { Frame } from './frame'
import { drawTpo, profilesOf, tpoColor } from './tpo'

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

function frame(tpo: Partial<TpoOptions> = {}, data: Bar[] = bars): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    seriesType: 'tpo',
    intervalMs: 30 * MIN,
    timeScale: { barSpacing: 10, rightOffset: 0 },
    footprint: { tickSize: 1 },
    tpo: { rows: 1, ...tpo },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(data.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(200)
  price.autoFit(97, 106, 103)
  return {
    bars: data,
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

  it('实时更新原地改了数组（改最后一根、追加一根）以后，轮廓跟着变，不沿用旧的（#1407）', () => {
    const live = [...bars]
    const letters = (f: Frame, to: number) => {
      const { ctx, calls } = recorder()
      drawTpo(ctx, f, { from: 0, to })
      return calls.filter((call) => call.op === 'fillText').map((call) => [call.args[0], call.args[2]])
    }
    const first = letters(frame({}, live), 2)
    // 改最后一根（数组还是同一个）：D 从 103 变成 105–106，多出来的价位要有字母
    live[2] = bar(90, 105, 106)
    const edited = frame({}, live)
    const afterEdit = letters(edited, 2)
    expect(afterEdit).not.toEqual(first)
    expect(afterEdit).toEqual(letters(frame({}, [...live]), 2))
    // 追加一根：E 在 100–101（跟前面同一时段），多出一列字母
    live.push(bar(120, 100, 101))
    const appended = frame({}, live)
    const afterAppend = letters(appended, 3)
    expect(afterAppend).toEqual(letters(frame({}, [...live]), 3))
    expect(afterAppend).not.toEqual(afterEdit)
  })

  it('实时更新只重算最后一个时段：前面的时段沿用，结果跟整段重算的一样（#1410）', () => {
    const day = 86_400_000
    // 5 天，每天 3 根 30 分钟柱
    const live: Bar[] = []
    for (let d = 0; d < 5; d++)
      for (let k = 0; k < 3; k++) live.push({ ...bar(k * 30, 99 + d, 103 + d + k), time: DAY + d * day + k * 30 * MIN })
    const letters = (f: Frame) => {
      const { ctx, calls } = recorder()
      drawTpo(ctx, f, { from: 0, to: f.bars.length - 1 })
      return calls.filter((call) => call.op === 'fillText').map((call) => [call.args[0], call.args[1], call.args[2]])
    }
    const sized = (data: Bar[]) => ({ ...frame({}, data), bars: data })
    const before = profilesOf(sized(live), 1, 1)
    expect(before.length).toBe(5)
    // 改最后一根（原地）：前四个时段还是原来那几个对象，最后一个是新算的
    live[14] = { ...live[14], high: 110 }
    const edited = profilesOf(sized(live), 1, 1)
    expect(edited.slice(0, 4).every((profile, k) => profile === before[k])).toBe(true)
    expect(edited[4]).not.toBe(before[4])
    expect(edited).toEqual(tpoModel.tpoProfiles([...live], 1, 1, DEFAULT_OPTIONS.tpo, 30 * MIN))
    expect(letters(sized(live))).toEqual(letters(sized([...live])))
    // 追加到最后一天
    live.push({ ...bar(90, 100, 108), time: DAY + 4 * day + 90 * MIN })
    const appended = profilesOf(sized(live), 1, 1)
    expect(appended.slice(0, 4).every((profile, k) => profile === before[k])).toBe(true)
    expect(appended).toEqual(tpoModel.tpoProfiles([...live], 1, 1, DEFAULT_OPTIONS.tpo, 30 * MIN))
    // 追加新的一天：从原来最后一个时段起算，再前面的沿用
    live.push({ ...bar(0, 100, 101), time: DAY + 5 * day })
    const next = profilesOf(sized(live), 1, 1)
    expect(next.length).toBe(6)
    expect(next.slice(0, 4).every((profile, k) => profile === before[k])).toBe(true)
    expect(next).toEqual(tpoModel.tpoProfiles([...live], 1, 1, DEFAULT_OPTIONS.tpo, 30 * MIN))
    expect(letters(sized(live))).toEqual(letters(sized([...live])))
  })

  it('只画看得见的块：时段里有几百块、画面只看十几块时，画的字母就是画面里的那些（合并与拆开都一样）', () => {
    // 一天 400 根 1 分钟柱，每根一块
    const data = Array.from({ length: 400 }, (_, k) => ({
      ...bar(k, 99 + (k % 3), 101 + (k % 3)),
      time: DAY + k * MIN,
    }))
    for (const split of [false, true]) {
      const draw = (paneWidth: number, bars: Bar[], wide = false) => {
        const f = frame({ split }, bars)
        f.options.intervalMs = MIN
        f.time.setWidth(400)
        f.time.setCount(bars.length)
        f.time.scrollBars(-300)
        f.layout.paneWidth = paneWidth
        const { ctx, calls } = recorder()
        drawTpo(ctx, f, wide ? { from: 0, to: bars.length - 1 } : f.time.visibleRange())
        return calls.filter((call) => call.op === 'fillText')
      }
      const culled = draw(400, data)
      // 对照：把画面宽度报成一千万、看得见的范围报成整段，剔除就不起作用，画出整个时段；再挑出落在画面里的
      const everything = draw(10_000_000, data, true).filter(
        (call) => (call.args[1] as number) > -10 && (call.args[1] as number) < 410,
      )
      expect(culled.length).toBeGreaterThan(10)
      expect(culled.length).toBeLessThan(draw(10_000_000, data, true).length / 4)
      expect(culled.filter((call) => (call.args[1] as number) > -10 && (call.args[1] as number) < 410)).toEqual(
        everything,
      )
    }
  })
})
