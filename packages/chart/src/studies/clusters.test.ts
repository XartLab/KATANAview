// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { exhaustion, imbalanceRatio, maximumLevels, periodRange, stackedImbalance, unfinishedAuction } from './clusters'
import { resolveInputs, studyDef } from './registry'
import { localizeOutput } from './study-labels'
import type { StudyEnv, StudyInputs, StudyOutput } from './types'

/** 一根柱：levels 是 [价位, 主动买, 主动卖]；高低按价位，给了 range 就用它（让后面的柱去碰前面的价）。 */
function bar(time: number, levels: readonly (readonly [number, number, number])[], range?: [number, number]): Bar {
  const rows = new Float64Array(levels.length * PRICE_VOLUME.stride)
  levels.forEach(([price, buy, sell], index) =>
    rows.set([price, buy + sell, 1, buy, sell], index * PRICE_VOLUME.stride),
  )
  const prices = levels.map(([price]) => price)
  const [low, high] = range ?? [Math.min(...prices), Math.max(...prices)]
  return { time, open: low, high, low, close: high, volume: 1, priceVolumes: rows }
}
const plain = (time: number, low: number, high: number): Bar => bar(time, [[low, 1, 1]], [low, high])

const run = (
  compute: (bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv) => StudyOutput,
  id: string,
  bars: Bar[],
  inputs: StudyInputs = {},
  tick = 1,
) => compute(bars, resolveInputs(studyDef(id)!, inputs), { tick, visible: null })

describe('堆叠失衡（照 ATAS StackedImbalance.cs）', () => {
  // 高一档的主动买 > 低一档主动卖 × 300%：100→101（40 > 30）、101→102（9 > 6）、102→103（5 > 3）、103→104（1 > 0）连着四对
  const stacked = bar(0, [
    [100, 0, 10],
    [101, 40, 2],
    [102, 9, 1],
    [103, 5, 0],
    [104, 1, 0],
  ])

  it('连着 3 档以上：在每一对的高一档画线，默认往右 10 根；正在形成的那根不算', () => {
    const { lines } = run(stackedImbalance, 'stacked-imbalance', [stacked, plain(60_000, 103, 105)]).marks!
    expect(lines!.map((line) => [line.from, line.to, line.price, line.width])).toEqual([
      [0, 10, 101, 10],
      [0, 10, 102, 10],
      [0, 10, 103, 10],
      [0, 10, 104, 10],
    ])
    expect(run(stackedImbalance, 'stacked-imbalance', [stacked]).marks!.lines).toEqual([])
  })

  it('忽略零值时最上那对（低一档没有主动卖）不算；画到被碰到时线停在碰到的那根，碰不到画到右边', () => {
    const bars = [stacked, plain(60_000, 103, 105), plain(120_000, 99.5, 101.5)]
    expect(
      run(stackedImbalance, 'stacked-imbalance', bars, { ignoreZero: true }).marks!.lines!.map((line) => line.price),
    ).toEqual([101, 102, 103])
    const till = run(stackedImbalance, 'stacked-imbalance', bars, { tillTouch: true }).marks!.lines!
    expect(till.map((line) => [line.price, line.to])).toEqual([
      [101, 2],
      [102, null],
      [103, 1],
      [104, 1],
    ])
  })

  it('低一档的主动卖 > 高一档主动买 × 300%（Bid/Ask）：在低一档画深红线', () => {
    const selling = bar(0, [
      [100, 0, 30],
      [101, 1, 20],
      [102, 2, 10],
      [103, 1, 0],
    ])
    const lines = run(stackedImbalance, 'stacked-imbalance', [selling, plain(60_000, 90, 91)]).marks!.lines!
    expect(lines.map((line) => line.price)).toEqual([100, 101, 102])
    expect(lines[0].color).toBe('rgba(139,0,0,0.6)')
  })
})

describe('未完成拍卖（照 ATAS UnfinishedAuction.cs）', () => {
  it('最低 / 最高那一档两边都有成交：从这根画线直到被碰到，起点和碰到的那档都涂格子', () => {
    const bars = [
      bar(0, [
        [100, 2, 3],
        [101, 1, 1],
        [102, 5, 0],
      ]),
      bar(60_000, [
        [101, 0, 4],
        [102, 1, 1],
        [103, 1, 1],
      ]),
      plain(120_000, 99, 104),
    ]
    const marks = run(unfinishedAuction, 'unfinished-auction', bars).marks!
    expect(marks.lines!.map((line) => [line.from, line.to, line.price])).toEqual([
      [0, 2, 100],
      [1, 2, 103],
    ])
    expect(marks.cells!.map((cell) => [cell.index, cell.price])).toEqual([
      [0, 100],
      [2, 100],
      [1, 103],
      [2, 103],
    ])
  })

  it('还没被碰到的线画到右边', () => {
    const marks = run(unfinishedAuction, 'unfinished-auction', [
      bar(0, [
        [100, 2, 3],
        [101, 1, 0],
      ]),
      plain(60_000, 101, 102),
    ]).marks!
    expect(marks.lines!.map((line) => line.to)).toEqual([null])
  })
})

describe('衰竭（照 ATAS Exhaustion.cs）', () => {
  // 从最高价往下主动买 1、2、3、4、5 一档比一档大；从最低价往上主动卖 5、4… 没有变大
  const top = bar(0, [
    [100, 5, 5],
    [101, 4, 4],
    [102, 3, 1],
    [103, 2, 1],
    [104, 1, 1],
  ])

  it('从最高价往下数 5 档主动买一档比一档大：这几档画小块、涂格子右半', () => {
    const marks = run(exhaustion, 'exhaustion', [top]).marks!
    expect(marks.dots!.map((dot) => dot.price)).toEqual([104, 103, 102, 101, 100])
    expect(marks.cells!.every((cell) => cell.side === 'ask')).toBe(true)
  })

  it('档数改成 3 只看前 3 档；中间缺一档不算；Bid 模式从最低价往上看主动卖', () => {
    expect(run(exhaustion, 'exhaustion', [top], { amount: 3 }).marks!.dots!.map((dot) => dot.price)).toEqual([
      104, 103, 102,
    ])
    const gap = bar(0, [
      [100, 5, 0],
      [101, 4, 0],
      [103, 3, 0],
      [104, 2, 0],
      [105, 1, 0],
    ])
    expect(run(exhaustion, 'exhaustion', [gap], { amount: 4 }).marks!.dots).toEqual([])
    const bottom = bar(0, [
      [100, 0, 1],
      [101, 0, 2],
      [102, 0, 3],
    ])
    const marks = run(exhaustion, 'exhaustion', [bottom], { mode: 'bid', amount: 3 }).marks!
    expect([marks.dots!.map((dot) => dot.price), marks.cells![0].side]).toEqual([[100, 101, 102], 'bid'])
  })
})

describe('失衡比率（照 ATAS ImbalanceRatio.cs）', () => {
  // 从最高价往下斜着比：104 的买 2 对 103 的卖（没有，当 0）→ 买方失衡；103 的买（没有）对 102 的卖 20 → 卖方失衡在 102；
  // 102 的买 3 对 101 的卖 2 不到 4 倍；101 的买 50 对 100 的卖 10 是 5 倍 → 买方失衡。Delta = 56 − 32 > 0。
  const up = bar(0, [
    [100, 1, 10],
    [101, 50, 2],
    [102, 3, 20],
    [104, 2, 0],
  ])
  const down = bar(60_000, [[100, 1, 9]])
  const marks = (inputs: StudyInputs = {}, bars = [up]) => run(imbalanceRatio, 'imbalance-ratio', bars, inputs).marks!
  const text = (inputs: StudyInputs = {}) => marks(inputs).boxes![0].text

  it('失衡的那一档涂半透明的买卖色；Delta ≥ 0 的柱在最低价下两档放数框，写「买 x 卖」', () => {
    expect(marks().cells!.map((cell) => [cell.price, cell.color])).toEqual([
      [104, 'rgba(91,211,107,0.5)'],
      [102, 'rgba(255,90,90,0.5)'],
      [101, 'rgba(91,211,107,0.5)'],
    ])
    expect(marks().boxes).toEqual([
      { index: 0, price: 100, rows: -2, color: '#5bd36b', text: '2x1', textColor: '#101418' },
    ])
  })

  it('倍数要超过（等于不算）；忽略零值时缺一边的不算；两边差不超过 difference 的不比', () => {
    expect(text({ ratio: 5 })).toBe('1x1')
    expect(text({ ignoreZero: true })).toBe('1x0')
    expect(text({ difference: 2 })).toBe('1x1')
  })

  it('Delta < 0 的柱在最高价上两档放卖色的数框；上下数框能分别关掉', () => {
    expect(marks({}, [up, down]).boxes![1]).toMatchObject({
      index: 1,
      price: 100,
      rows: 2,
      color: '#ff5a5a',
      text: '0x0',
    })
    expect(marks({ top: false }, [up, down]).boxes!.map((box) => box.index)).toEqual([0])
    expect(marks({ bottom: false }, [up, down]).boxes!.map((box) => box.index)).toEqual([1])
  })
})

describe('最大价位（照 ATAS MaxLevels.cs）', () => {
  const DAY = 86_400_000
  const bars = [
    bar(DAY - 60_000, [[100, 50, 50]]),
    bar(DAY, [
      [101, 10, 5],
      [102, 3, 2],
    ]),
    bar(DAY + 60_000, [
      [101, 4, 30],
      [103, 0, 1],
    ]),
  ]
  const edge = (inputs: StudyInputs = {}) => run(maximumLevels, 'maximum-levels', bars, inputs).marks!.edges?.[0]
  // 宿主给的当前语言（中文）：经 localizeOutput 换字，同图表视图每帧做的那一步。
  const ZH: Record<string, string> = {
    'study.maximum-levels.text.currentDay': '今天',
    'study.maximum-levels.text.lastDay': '昨天',
    'study.maximum-levels.text.contract': '全部',
  }
  const zhEdge = (inputs: StudyInputs = {}) => {
    const output = run(maximumLevels, 'maximum-levels', bars, inputs)
    return localizeOutput((id) => ZH[id], output).marks!.edges?.[0]
  }

  it('今天的分布里成交量最大的那一档：贴着右边画 300px、2px 的蓝线，价格轴上标价，线上写时间段', () => {
    expect(edge()).toEqual({
      price: 101,
      color: '#6495ed',
      width: 2,
      length: 300,
      axis: true,
      text: 'Today',
      textId: 'study.maximum-levels.text.currentDay',
      textOffset: 0,
    })
    expect(zhEdge()).toMatchObject({ text: '今天', textId: 'study.maximum-levels.text.currentDay' })
  })

  it('按主动卖、主动买、正负 Delta、笔数找；昨天、全部按各自的柱', () => {
    const prices = ['bid', 'ask', 'positiveDelta', 'negativeDelta', 'ticks'].map((type) => edge({ type })!.price)
    expect(prices).toEqual([101, 101, 102, 101, 101])
    expect(edge({ period: 'lastDay' })!.price).toBe(100)
    expect(edge({ period: 'contract' })!.price).toBe(100)
    expect(edge({ period: 'lastWeek' })).toBeUndefined()
  })

  it('线上的字：时间段加量、只写量、都不写', () => {
    expect([zhEdge({ showValue: true })!.text, zhEdge({ showValue: true })!.value]).toEqual(['今天', 49])
    expect([
      edge({ showText: false, showValue: true })!.text,
      edge({ showText: false, showValue: true })!.value,
    ]).toEqual([undefined, 49])
    expect([edge({ showText: false })!.text, edge({ showText: false })!.value]).toEqual([undefined, undefined])
  })

  it('时间段按 UTC：周从周一起，月从 1 号起', () => {
    const friday = Date.UTC(2026, 9, 9, 12)
    expect(periodRange(friday, 'currentDay')).toEqual([Date.UTC(2026, 9, 9), Infinity])
    expect(periodRange(friday, 'currentWeek')).toEqual([Date.UTC(2026, 9, 5), Infinity])
    expect(periodRange(Date.UTC(2026, 9, 11, 23), 'lastWeek')).toEqual([Date.UTC(2026, 8, 28), Date.UTC(2026, 9, 5)])
    expect(periodRange(friday, 'lastMonth')).toEqual([Date.UTC(2026, 8, 1), Date.UTC(2026, 9, 1)])
  })
})
