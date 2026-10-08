import { describe, expect, it } from 'vitest'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { exhaustion, stackedImbalance, unfinishedAuction } from './clusters'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs, StudyOutput } from './types'

/** 一根柱：levels 是 [价位, 主动买, 主动卖]；高低按价位，给了 range 就用它（让后面的柱去碰前面的价）。 */
function bar(time: number, levels: readonly (readonly [number, number, number])[], range?: [number, number]): Bar {
  const rows = new Float64Array(levels.length * PRICE_VOLUME.stride)
  levels.forEach(([price, buy, sell], index) => rows.set([price, buy + sell, 1, buy, sell], index * PRICE_VOLUME.stride))
  const prices = levels.map(([price]) => price)
  const [low, high] = range ?? [Math.min(...prices), Math.max(...prices)]
  return { time, open: low, high, low, close: high, volume: 1, priceVolumes: rows }
}
const plain = (time: number, low: number, high: number): Bar => bar(time, [[low, 1, 1]], [low, high])

const run = (compute: (bars: readonly Bar[], inputs: StudyInputs, env: { tick: number }) => StudyOutput, id: string, bars: Bar[], inputs: StudyInputs = {}, tick = 1) =>
  compute(bars, resolveInputs(studyDef(id)!, inputs), { tick })

describe('堆叠失衡（照 ATAS StackedImbalance.cs）', () => {
  // 高一档的主动买 > 低一档主动卖 × 300%：100→101（40 > 30）、101→102（9 > 6）、102→103（5 > 3）、103→104（1 > 0）连着四对
  const stacked = bar(0, [[100, 0, 10], [101, 40, 2], [102, 9, 1], [103, 5, 0], [104, 1, 0]])

  it('连着 3 档以上：在每一对的高一档画线，默认往右 10 根；正在形成的那根不算', () => {
    const { lines } = run(stackedImbalance, 'stacked-imbalance', [stacked, plain(60_000, 103, 105)]).marks!
    expect(lines!.map((line) => [line.from, line.to, line.price, line.width])).toEqual([[0, 10, 101, 10], [0, 10, 102, 10], [0, 10, 103, 10], [0, 10, 104, 10]])
    expect(run(stackedImbalance, 'stacked-imbalance', [stacked]).marks!.lines).toEqual([])
  })

  it('忽略零值时最上那对（低一档没有主动卖）不算；画到被碰到时线停在碰到的那根，碰不到画到右边', () => {
    const bars = [stacked, plain(60_000, 103, 105), plain(120_000, 99.5, 101.5)]
    expect(run(stackedImbalance, 'stacked-imbalance', bars, { ignoreZero: true }).marks!.lines!.map((line) => line.price)).toEqual([101, 102, 103])
    const till = run(stackedImbalance, 'stacked-imbalance', bars, { tillTouch: true }).marks!.lines!
    expect(till.map((line) => [line.price, line.to])).toEqual([[101, 2], [102, null], [103, 1], [104, 1]])
  })

  it('低一档的主动卖 > 高一档主动买 × 300%（Bid/Ask）：在低一档画深红线', () => {
    const selling = bar(0, [[100, 0, 30], [101, 1, 20], [102, 2, 10], [103, 1, 0]])
    const lines = run(stackedImbalance, 'stacked-imbalance', [selling, plain(60_000, 90, 91)]).marks!.lines!
    expect(lines.map((line) => line.price)).toEqual([100, 101, 102])
    expect(lines[0].color).toBe('rgba(139,0,0,0.6)')
  })
})

describe('未完成拍卖（照 ATAS UnfinishedAuction.cs）', () => {
  it('最低 / 最高那一档两边都有成交：从这根画线直到被碰到，起点和碰到的那档都涂格子', () => {
    const bars = [
      bar(0, [[100, 2, 3], [101, 1, 1], [102, 5, 0]]),
      bar(60_000, [[101, 0, 4], [102, 1, 1], [103, 1, 1]]),
      plain(120_000, 99, 104),
    ]
    const marks = run(unfinishedAuction, 'unfinished-auction', bars).marks!
    expect(marks.lines!.map((line) => [line.from, line.to, line.price])).toEqual([[0, 2, 100], [1, 2, 103]])
    expect(marks.cells!.map((cell) => [cell.index, cell.price])).toEqual([[0, 100], [2, 100], [1, 103], [2, 103]])
  })

  it('还没被碰到的线画到右边', () => {
    const marks = run(unfinishedAuction, 'unfinished-auction', [bar(0, [[100, 2, 3], [101, 1, 0]]), plain(60_000, 101, 102)]).marks!
    expect(marks.lines!.map((line) => line.to)).toEqual([null])
  })
})

describe('衰竭（照 ATAS Exhaustion.cs）', () => {
  // 从最高价往下主动买 1、2、3、4、5 一档比一档大；从最低价往上主动卖 5、4… 没有变大
  const top = bar(0, [[100, 5, 5], [101, 4, 4], [102, 3, 1], [103, 2, 1], [104, 1, 1]])

  it('从最高价往下数 5 档主动买一档比一档大：这几档画小块、涂格子右半', () => {
    const marks = run(exhaustion, 'exhaustion', [top]).marks!
    expect(marks.dots!.map((dot) => dot.price)).toEqual([104, 103, 102, 101, 100])
    expect(marks.cells!.every((cell) => cell.side === 'ask')).toBe(true)
  })

  it('档数改成 3 只看前 3 档；中间缺一档不算；Bid 模式从最低价往上看主动卖', () => {
    expect(run(exhaustion, 'exhaustion', [top], { amount: 3 }).marks!.dots!.map((dot) => dot.price)).toEqual([104, 103, 102])
    const gap = bar(0, [[100, 5, 0], [101, 4, 0], [103, 3, 0], [104, 2, 0], [105, 1, 0]])
    expect(run(exhaustion, 'exhaustion', [gap], { amount: 4 }).marks!.dots).toEqual([])
    const bottom = bar(0, [[100, 0, 1], [101, 0, 2], [102, 0, 3]])
    const marks = run(exhaustion, 'exhaustion', [bottom], { mode: 'bid', amount: 3 }).marks!
    expect([marks.dots!.map((dot) => dot.price), marks.cells![0].side]).toEqual([[100, 101, 102], 'bid'])
  })
})
