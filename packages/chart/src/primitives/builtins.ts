// SPDX-License-Identifier: AGPL-3.0-only
import { highLowPrimitive } from './high-low'
import { maximaPrimitive } from './maxima-labels'
import { momentumPrimitive } from './momentum'
import { prevClosePrimitive } from './prev-close'
import { pulsePrimitive } from './pulse'
import { sessionBreaksPrimitive } from './session-breaks'
import { studyMarkHitsPrimitives } from './study-mark-hits'
import { tradeGapsPrimitive } from './trade-gaps'
import type { ChartPrimitive } from './primitive'

// 内置可画层：极值标注、价格轴最高 / 最低、昨收、时段分隔线、缺成交的断口、动量箭头、线类图脉冲、指标形状标注的命中与悬停提示。都只经可画层接口（primitive.ts）上图，
// 跟外部加的东西走同一条路；引擎创建时挂上，读 options 决定画不画。

/** 引擎创建时挂上的内置可画层（每张图各一份，动量箭头有自己的状态）。 */
export const builtinPrimitives = (): ChartPrimitive[] => [
  maximaPrimitive(),
  highLowPrimitive(),
  prevClosePrimitive(),
  sessionBreaksPrimitive(),
  tradeGapsPrimitive(),
  momentumPrimitive(),
  pulsePrimitive(),
  ...studyMarkHitsPrimitives(),
]
