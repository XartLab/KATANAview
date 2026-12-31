// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { DomColumnId } from './dom-draw'
import type { DepthMode, FlowMode } from '../kit/market/dom-model'

// 市场深度的列头提示（鼠标停在列头上看）：每一列写的是挂单还是成交、单位、柱长与颜色按什么画、Delta 的口径与统计范围（#1646）。
// 话都照 dom-draw.ts 与 dom-model.ts 真实的画法写：挂单列的柱贴着价格列的反方向长、按画面里最大的一档比；
// 成交列的柱 20% 不透明、买卖两列一起按画面里的最大值比。

/** 提示里要读的设置：成交保留的秒数（0 是不清）、成交列按量还是按笔数、买卖单深度写单档还是累计。 */
export type DomHintView = {
  retention: number
  flow: FlowMode
  depth: DepthMode
  runningDelta?: boolean
  pairTrades?: boolean
}

/** 成交统计的范围：主动买、主动卖、Delta 都按它累计。 */
function scope(retention: number): string {
  return retention > 0
    ? t({ message: `最近 ${retention} 秒的成交`, context: 'tooltip' })
    : t({ message: '面板打开（或最近一次「清空成交」）起的全部成交', context: 'tooltip' })
}

export function domColumnHint(
  id: DomColumnId,
  { retention, flow, depth, runningDelta, pairTrades }: DomHintView,
): string {
  const range = scope(retention)
  const flowUnit =
    flow === 'count' ? t({ message: '按成交笔数', context: 'tooltip' }) : t({ message: '按成交量', context: 'tooltip' })
  switch (id) {
    case 'size':
      return t`买方和卖方挂单量共用一列，颜色按买卖方向区分。`
    case 'total':
      return t`从买一或卖一到本档的累计挂单量。`
    case 'bidChanges':
      return t`时间窗内买方挂单增减，正数表示新增，负数表示减少。`
    case 'askChanges':
      return t`时间窗内卖方挂单增减，正数表示新增，负数表示减少。`
    case 'recent':
      return t`本档最近成交量，按设置的时间淡出。`
    case 'session':
      return t`按价位统计的时段成交量。亮线标记最大成交量及价值区边界。`
    case 'signals':
      return t`▲ ▼ 失衡，↻ 补单，◆ 大成交，• 单薄成交，● 大单。`
    case 'orderCount':
    case 'mbo':
      return t`逐笔委托重建。订单数为未结委托笔数，MBO 从右向左列出剩余量，优先显示队首。仅有聚合深度时为空。`
    case 'bids':
      return depth === 'cumulative'
        ? t({
            message: '买挂单是买一往下累计的未成交量，单位是 $ 或币，柱子向左长，越接近最大单档越亮',
            context: 'tooltip',
          })
        : t({
            message: '买挂单是每个价格上还没成交的量，单位是 $ 或币，柱子向左长，越接近最大单档越亮',
            context: 'tooltip',
          })
    case 'asks':
      return depth === 'cumulative'
        ? t({
            message: '卖挂单是卖一往上累计的未成交量，单位是 $ 或币，柱子向右长，越接近最大单档越亮',
            context: 'tooltip',
          })
        : t({
            message: '卖挂单是每个价格上还没成交的量，单位是 $ 或币，柱子向右长，越接近最大单档越亮',
            context: 'tooltip',
          })
    case 'buys':
      if (pairTrades) return t`主动买与主动卖并排显示，左侧买入、右侧卖出。`
      return t({
        message: `主动买是本档成交的买入量，不是挂单，${flowUnit}，范围是 ${range}，柱子从左向右长，长度占最大档的比例`,
        context: 'tooltip',
      })
    case 'sells':
      return t({
        message: `主动卖是本档成交的卖出量，不是挂单，${flowUnit}，范围是 ${range}，柱子从右向左长，长度占最大档的比例`,
        context: 'tooltip',
      })
    case 'delta':
      if (runningDelta) return t`时段内按价格从低到高累加主动买入量减主动卖出量。`
      return t({
        message: `Delta：(主动买 − 主动卖) ÷ (主动买 + 主动卖)；恒按量，范围${range}`,
        context: 'tooltip',
      })
    case 'price':
      return t({
        message: '价格是合并后的档位，买一加粗，上下有线，最新成交的那一档左边有竖条',
        context: 'tooltip',
      })
    case 'volume':
      return t({
        message: `成交量是主动买和主动卖的量，${flowUnit}，范围是 ${range}，柱长看这一档占画面最大成交量的比例`,
        context: 'tooltip',
      })
    case 'last':
      return t({ message: '最新成交是最新一笔成交落在这一档的量，买色是主动买，卖色是主动卖', context: 'tooltip' })
    case 'changes':
      return t({
        message: '挂单增减：这一档从打开（或清空）起挂单加了多少、撤了多少，撤单是负数；被成交吃掉的也算撤',
        context: 'tooltip',
      })
    case 'combined':
      return t({ message: '增减与成交：左半格是挂单净增减（只算撤单），右半格是这一价的成交量', context: 'tooltip' })
    case 'inside':
      return t({ message: `价差内：成交价严格落在成交那一刻买一与卖一之间的成交，${flowUnit}`, context: 'tooltip' })
    case 'above':
      return t({ message: `穿卖一：成交价高于成交那一刻卖一的成交（主动买扫穿），${flowUnit}`, context: 'tooltip' })
    case 'below':
      return t({ message: `穿买一：成交价低于成交那一刻买一的成交（主动卖扫穿），${flowUnit}`, context: 'tooltip' })
    case 'mine':
      return t({ message: '我的挂单：我自己挂在这一档的委托', context: 'tooltip' })
    case 'pnl':
      return t({ message: '盈亏：在这一档平仓的浮盈，有持仓才有数', context: 'tooltip' })
  }
}
