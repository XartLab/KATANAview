// SPDX-License-Identifier: AGPL-3.0-only
import type { MinuteFeature } from '@katanaview/market/cn-minute-features'
import type { MinuteOp } from '@katanaview/market/cn-minute-replay'
import { useLingui } from '@lingui/react/macro'
import type { DayStatus, NoTriggerReason } from '../minute-signals-model'

// 「分钟信号」件的文案（#3043）：特征的全名与表头短名、比较方式、一天的问题、覆盖的状态、没触发的原因。界面按语言取。

export type MinuteLabels = {
  feature: Record<MinuteFeature, string>
  short: Record<MinuteFeature, string>
  op: Record<MinuteOp, string>
  issue: Record<string, string>
  status: Record<DayStatus, string>
  reason: Record<NoTriggerReason, string>
}

export function useMinuteLabels(): MinuteLabels {
  const { t } = useLingui()
  return {
    feature: {
      price: t`现价`,
      vwap: t`分时均价`,
      pctVsPrevClose: t`相对昨收`,
      pctFromOpen: t`相对开盘`,
      volRatio1: t`1 分钟放量比`,
      volRatio3: t`3 分钟放量比`,
      volRatio5: t`5 分钟放量比`,
      dayHighDist: t`距日内高点`,
      dayLowDist: t`距日内低点`,
      open30HighDist: t`距开盘 30 分钟高点`,
      open30LowDist: t`距开盘 30 分钟低点`,
      limitUpDist: t`距涨停`,
      limitDownDist: t`距跌停`,
    },
    short: {
      price: t({ message: '价', context: '分钟信号表头' }),
      vwap: t({ message: '均价', context: '分钟信号表头' }),
      pctVsPrevClose: t({ message: '比昨收', context: '分钟信号表头' }),
      pctFromOpen: t({ message: '比开盘', context: '分钟信号表头' }),
      volRatio1: t({ message: '量比 1', context: '分钟信号表头' }),
      volRatio3: t({ message: '量比 3', context: '分钟信号表头' }),
      volRatio5: t({ message: '量比 5', context: '分钟信号表头' }),
      dayHighDist: t({ message: '距高', context: '分钟信号表头' }),
      dayLowDist: t({ message: '距低', context: '分钟信号表头' }),
      open30HighDist: t({ message: '距开 30 高', context: '分钟信号表头' }),
      open30LowDist: t({ message: '距开 30 低', context: '分钟信号表头' }),
      limitUpDist: t({ message: '距涨停', context: '分钟信号表头' }),
      limitDownDist: t({ message: '距跌停', context: '分钟信号表头' }),
    },
    op: {
      gt: t`大于`,
      gte: t`不低于`,
      lt: t`小于`,
      lte: t`不高于`,
      crossUp: t`上穿`,
      crossDown: t`下穿`,
    },
    issue: {
      suspended: t`停牌`,
      halfDay: t`半天市`,
      gaps: t`缺分钟`,
      oneWord: t`一字板`,
      closeOnly: t`只有每分钟收盘价`,
      noAmount: t`没有成交额`,
      noPrevClose: t`没有昨收`,
      truncated: t`没从开盘给起`,
    },
    status: {
      ok: t`已算`,
      outOfRange: t`超出回看范围`,
      suspended: t`停牌`,
      unusable: t`不能算`,
      undecidable: t`判断不了`,
      error: t`取数出错`,
    },
    reason: {
      noData: t`区间里没有分钟数据`,
      notMet: t`条件没成立过`,
      unusable: t`有数据的日子都不能算`,
      undecidable: t`只有每分钟收盘价，判断不了`,
      error: t`取数出错`,
    },
  }
}
