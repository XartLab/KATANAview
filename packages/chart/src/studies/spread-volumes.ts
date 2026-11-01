// SPDX-License-Identifier: AGPL-3.0-only
import { SPREAD, type Bar } from '../model/types'
import { emptyOutput, type MarkSlot, type StudyDef, type StudyInputs, type StudyOutput } from './types'

// 价差成交量（照 ATAS 的 Technical/SpreadVolume.cs，2026-10-26 读；那个仓库没有许可证，只照算法、默认值与选项，自己写）：
// 成交按成交前的买一卖一分段（买一或卖一一变就开新段，价格在买一卖一中间的成交不算），每段在卖一那一档写主动买量（绿底）、
// 在买一那一档写主动卖量（红底）。照 ATAS 的 OnRender，格子从最后一根柱起往左一段一格排开（格宽 20、间距 0、离最后一根柱中线 1px），
// 最新的一段最靠右；格子的左右只按先后排，不对应哪根柱、什么时间。ATAS 的格高是一个最小价位，缩小了就看不见；这里不到 14px 时
// 卖一的格往上、买一的格往下撑到 14px，字才写得下。段从逐笔建柱时记下的价差分段来（Bar.spreads），所以历史上也画得出来
// （ATAS 只记加上指标之后的实时成交）。ATAS 最多留 200 段（超了丢最早的 100 段）；这里画最近 count 段。

/** ATAS 的默认颜色：买是足迹的 Ask 色（绿）、卖是 Bid 色（红），字黑色。 */
const COLORS = { buy: '#5bd36b', sell: '#ff5a5a', text: '#000000' }
/** 格子最小高（CSS 像素）：11px 的字上下各留 1–2px。 */
const MIN_HEIGHT = 14

const n = (inputs: StudyInputs, key: string) => Number(inputs[key]) || 0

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
  const slots: MarkSlot[] = []
  const shape = {
    width: n(inputs, 'width'),
    gap: n(inputs, 'spacing'),
    offset: n(inputs, 'offset'),
    minHeight: MIN_HEIGHT,
  }
  recentSpreads(bars, n(inputs, 'count')).forEach(([bid, ask, sell, buy], slot) => {
    if (buy > 0)
      slots.push({ ...shape, slot, price: ask, color: COLORS.buy, grow: 'up', value: buy, textColor: COLORS.text })
    if (sell > 0)
      slots.push({ ...shape, slot, price: bid, color: COLORS.sell, grow: 'down', value: sell, textColor: COLORS.text })
  })
  return { ...emptyOutput(), marks: { slots } }
}

const pixels = (key: string, label: string, value: number, min: number) => ({
  key,
  label,
  type: 'int' as const,
  default: value,
  min,
  max: 200,
  legend: false,
})

export const SPREAD_VOLUMES: StudyDef = {
  id: 'spread-volumes',
  title: 'Spread Volumes Indicator',
  short: 'Spread volumes',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [
    { key: 'count', label: 'Segments shown', type: 'int', default: 200, min: 1, max: 1000 },
    pixels('width', 'Cell width (px)', 20, 1),
    pixels('spacing', 'Cell gap (px)', 0, 0),
    pixels('offset', 'Offset from last bar (px)', 1, 0),
  ],
  compute: spreadVolumes,
}
