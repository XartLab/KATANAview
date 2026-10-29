// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { emptyOutput, type MarkRect, type StudyInputs, type StudyOutput } from './types'

// 缺口（Gaps，照 TradingView 帮助中心 https://www.tradingview.com/support/solutions/43000675999-gaps/ ，2026-10-26 读）：
// 这一根的低点高于上一根的高点是向上缺口，高点低于上一根的低点是向下缺口。缺口高度至少是最近 14 根平均振幅（高 − 低）的
// 「最小偏离（%）」（默认 30）才算。缺口画成底色区域（向上绿、向下红），往右延伸到被价格碰到为止：「部分回补」关着（默认）时
// 任何一根进到缺口里整个缺口就关了；开着时只关掉被碰到的那一截，剩下的继续往右。「限制缺口最长几根」开着时，超过这么多根的也关掉
// （帮助页给的长度是 300）。「最多显示几个缺口」只留最近的几个。
// 帮助页没给的（待核对）：最多显示几个的默认（我们取 20）、「限制缺口最长几根」默认开没开（我们关着）、底色的透明度、
// 14 根平均振幅含不含缺口那一根（我们含，不足 14 根时按已有的根数平均）、区域从哪根画起（我们从缺口前一根的中线画起）。

export type Gap = {
  /** 缺口前一根、缺口那一根的序号。 */
  from: number
  /** 关掉的那一根（被碰到、或到了最长根数）；还开着是 null。 */
  to: number | null
  up: boolean
  /** 一段一段的区域：部分回补时每碰一次切一段。 */
  pieces: { from: number; to: number | null; low: number; high: number }[]
}

export type GapOptions = { minDeviation: number; partial: boolean; limit: number | null; max: number }

const AVERAGE = 14

export function findGaps(bars: readonly Bar[], options: GapOptions): Gap[] {
  const gaps: Gap[] = []
  const open: { gap: Gap; low: number; high: number }[] = []
  let rangeSum = 0
  for (let index = 0; index < bars.length; index++) {
    const bar = bars[index]
    // 先拿这一根去碰已有的缺口（缺口那一根自己不算）。
    for (let k = open.length - 1; k >= 0; k--) {
      const item = open[k]
      const piece = item.gap.pieces[item.gap.pieces.length - 1]
      const close = () => {
        piece.to = index
        item.gap.to = index
        open.splice(k, 1)
      }
      if (options.limit !== null && index - item.gap.from > options.limit) {
        close()
        continue
      }
      const entered = item.gap.up ? bar.low < item.high : bar.high > item.low
      if (!entered) continue
      const through = item.gap.up ? bar.low <= item.low : bar.high >= item.high
      if (!options.partial || through) {
        close()
        continue
      }
      piece.to = index
      if (item.gap.up) item.high = bar.low
      else item.low = bar.high
      item.gap.pieces.push({ from: index, to: null, low: item.low, high: item.high })
    }
    rangeSum += bar.high - bar.low
    if (index >= AVERAGE) rangeSum -= bars[index - AVERAGE].high - bars[index - AVERAGE].low
    if (index === 0) continue
    const prev = bars[index - 1]
    const up = bar.low > prev.high
    const down = bar.high < prev.low
    if (!up && !down) continue
    const low = up ? prev.high : bar.high
    const high = up ? bar.low : prev.low
    const average = rangeSum / Math.min(index + 1, AVERAGE)
    if (high - low < (average * options.minDeviation) / 100) continue
    const gap: Gap = { from: index - 1, to: null, up, pieces: [{ from: index - 1, to: null, low, high }] }
    gaps.push(gap)
    open.push({ gap, low, high })
    // 只显示最近 max 个：挤出去的那个以后再也显示不了，连同它开着的状态一起扔掉，开着的缺口就不超过 max 个
    // （一路跳空不回补时不扔，每根要碰的缺口随根数涨，2 万根要碰约 2 亿次）。各个缺口互不影响，扔掉不改别的缺口。
    if (options.max > 0 && gaps.length > options.max) {
      const dropped = gaps.shift()
      // open 按出现的先后排，挤出去的是最早的那个，还开着的话就是 open[0]。
      if (open[0]?.gap === dropped) open.shift()
    }
  }
  return gaps
}

export function gapsStudy(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const gaps = findGaps(bars, {
    minDeviation: Number(inputs.minDeviation),
    partial: inputs.partial === true,
    limit: inputs.limitTrail === true ? Number(inputs.trailLength) : null,
    max: Number(inputs.max),
  })
  const rects: MarkRect[] = gaps.flatMap((gap) =>
    gap.pieces.map((piece) => ({
      from: piece.from,
      to: piece.to,
      top: piece.high,
      bottom: piece.low,
      fill: String(gap.up ? inputs.upColor : inputs.downColor),
      below: true,
    })),
  )
  return rects.length > 0 ? { ...emptyOutput(), marks: { rects } } : emptyOutput()
}
