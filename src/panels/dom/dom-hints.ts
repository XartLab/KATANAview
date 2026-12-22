// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { DomColumnId } from './dom-draw'
import type { DepthMode, FlowMode } from '../kit/market/dom-model'

// 市场深度的列头提示（鼠标停在列头上看）：每一列写的是挂单还是成交、单位、柱长与颜色按什么画、Delta 的口径与统计范围（#1646）。
// 话都照 dom-draw.ts 与 dom-model.ts 真实的画法写：挂单列的柱贴着价格列的反方向长、按画面里最大的一档比；
// 成交列的柱 20% 不透明、买卖两列一起按画面里的最大值比。

/** 提示里要读的设置：成交保留的秒数（0 是不清）、成交列按量还是按笔数、买卖单深度写单档还是累计。 */
export type DomHintView = { retention: number; flow: FlowMode; depth: DepthMode }

/** 成交统计的范围：主动买、主动卖、Delta 都按它累计。 */
function scope(retention: number): string {
  return retention > 0
    ? t({ message: `最近 ${retention} 秒的成交`, context: 'tooltip' })
    : t({ message: '面板打开（或最近一次「清空成交」）起的全部成交', context: 'tooltip' })
}

export function domColumnHint(id: DomColumnId, { retention, flow, depth }: DomHintView): string {
  const range = scope(retention)
  const flowUnit =
    flow === 'count' ? t({ message: '按成交笔数', context: 'tooltip' }) : t({ message: '按成交量', context: 'tooltip' })
  switch (id) {
    case 'bids':
      return depth === 'cumulative'
        ? t({
            message:
              '买挂单：买方挂着、还没成交的量，从买一往下累计；单位随工具条的 $ / 币。柱贴着列右边往左长，长度是累计量 ÷ 画面里最大的累计量；柱的颜色是热力：这一档自己的挂单量越接近画面里最大的单档，颜色越亮（灵敏度见设置）',
            context: 'tooltip',
          })
        : t({
            message:
              '买挂单：买方每个价位上挂着、还没成交的量；单位随工具条的 $ / 币。柱贴着列右边往左长，长度是这一档 ÷ 画面里最大的一档；柱的颜色是热力：越接近画面里最大的单档颜色越亮（灵敏度见设置）',
            context: 'tooltip',
          })
    case 'asks':
      return depth === 'cumulative'
        ? t({
            message:
              '卖挂单：卖方挂着、还没成交的量，从卖一往上累计；单位随工具条的 $ / 币。柱贴着列左边往右长，长度是累计量 ÷ 画面里最大的累计量；柱的颜色是热力：这一档自己的挂单量越接近画面里最大的单档，颜色越亮（灵敏度见设置）',
            context: 'tooltip',
          })
        : t({
            message:
              '卖挂单：卖方每个价位上挂着、还没成交的量；单位随工具条的 $ / 币。柱贴着列左边往右长，长度是这一档 ÷ 画面里最大的一档；柱的颜色是热力：越接近画面里最大的单档颜色越亮（灵敏度见设置）',
            context: 'tooltip',
          })
    case 'buys':
      return t({
        message: `主动买：这一档上主动买入成交的量（已经成交，不是挂单），${flowUnit}，统计范围是${range}。柱贴着列左边往右长、买色、淡淡的一层，长度是这一档 ÷ 画面里主动买、主动卖里最大的一档`,
        context: 'tooltip',
      })
    case 'sells':
      return t({
        message: `主动卖：这一档上主动卖出成交的量（已经成交，不是挂单），${flowUnit}，统计范围是${range}。柱贴着列右边往左长、卖色、淡淡的一层，长度是这一档 ÷ 画面里主动买、主动卖里最大的一档`,
        context: 'tooltip',
      })
    case 'delta':
      return t({
        message: `Delta：这一档里 (主动买 − 主动卖) ÷ (主动买 + 主动卖)，从 −100% 到 +100%，正数带 +，主动买多是买色、主动卖多是卖色。一直按成交量算（成交统计改成笔数也不变），统计范围是${range}；只说这一档已成交的买卖谁多`,
        context: 'tooltip',
      })
    case 'price':
      return t({
        message: '价格：按「价位合并」并成的档位；买一那一行加粗，上下各一条线；最新成交落在哪一档，左边有一条竖条',
        context: 'tooltip',
      })
    case 'volume':
      return t({
        message: `成交量：主动买 + 主动卖，${flowUnit}，统计范围是${range}。柱长是这一档 ÷ 画面里最大的成交量`,
        context: 'tooltip',
      })
    case 'last':
      return t({ message: '最新成交：最新一笔成交落在这一档时它的量，买色是主动买、卖色是主动卖', context: 'tooltip' })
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
