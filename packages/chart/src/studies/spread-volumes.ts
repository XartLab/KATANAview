// SPDX-License-Identifier: AGPL-3.0-only
import { SPREAD, type Bar } from '../model/types'
import { emptyOutput, type MarkBox, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// 价差成交量（照 ATAS 的 Technical/SpreadVolume.cs，2026-10-26 读；那个仓库没有许可证，只照算法、默认值与选项，自己写）：
// 成交按成交前的买一卖一分段（买一或卖一一变就开新段，价格在买一卖一中间的成交不算），每段在卖一那一档写主动买量（绿底）、
// 在买一那一档写主动卖量（红底）。ATAS 从最后一根柱起往左一段一格排开（格宽 20、间距 0），最新的一段在最后一根柱上；这里一段占一根柱宽，
// 最新的一段在最后一根柱上，往左依次排。段从逐笔建柱时记下的价差分段来（Bar.spreads），所以历史上也画得出来（ATAS 只记加上指标之后的实时成交）。
// ATAS 最多留 200 段（超了丢最早的 100 段）；这里画最近 count 段。

/** ATAS 的默认颜色：买是足迹的 Ask 色（绿）、卖是 Bid 色（红），字黑色。 */
const COLORS = { buy: '#5bd36b', sell: '#ff5a5a', text: '#000000' }

/** 最近 count 段，最新的在前：每段的买一、卖一、主动卖量、主动买量。 */
function recentSpreads(bars: readonly Bar[], count: number): number[][] {
  const result: number[][] = []
  for (let index = bars.length - 1; index >= 0 && result.length < count; index--) {
    const spreads = bars[index].spreads
    if (!spreads) continue
    for (let at = spreads.length - SPREAD.stride; at >= 0 && result.length < count; at -= SPREAD.stride)
      result.push([
        spreads[at + SPREAD.bid],
        spreads[at + SPREAD.ask],
        spreads[at + SPREAD.sellVolume],
        spreads[at + SPREAD.buyVolume],
      ])
  }
  return result
}

export function spreadVolumes(bars: readonly Bar[], inputs: StudyInputs): StudyOutput {
  const boxes: MarkBox[] = []
  const last = bars.length - 1
  recentSpreads(bars, Number(inputs.count) || 0).forEach(([bid, ask, sell, buy], j) => {
    const index = last - j
    if (index < 0) return
    if (buy > 0) boxes.push({ index, price: ask, color: COLORS.buy, value: buy, textColor: COLORS.text })
    if (sell > 0) boxes.push({ index, price: bid, color: COLORS.sell, value: sell, textColor: COLORS.text })
  })
  return { ...emptyOutput(), marks: { boxes } }
}

export const SPREAD_VOLUMES: StudyDef = {
  id: 'spread-volumes',
  title: '价差成交量（Spread Volumes）',
  short: '价差成交量',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [{ key: 'count', label: '画最近几段', type: 'int', default: 200, min: 1, max: 1000 }],
  compute: spreadVolumes,
}
