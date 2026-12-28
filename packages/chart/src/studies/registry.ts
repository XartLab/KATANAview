// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { ABSORPTION } from './absorption'
import { ADAPTIVE_BIG_TRADES } from './adaptive-big-trades'
import { ADL } from './adl'
import { ADX } from './adx'
import { AMPLITUDE } from './amplitude'
import { AUTO_LEVEL_STUDIES } from './auto-level-studies'
import { BALANCE_OF_POWER } from './balance-of-power'
import { BARS_PATTERN } from './bars-pattern'
import { BARS_VOLUME_FILTER } from './bars-volume-filter'
import { BIG_TRADES } from './big-trades'
import { BOLLINGER } from './bollinger'
import { CCI } from './cci'
import { CLUSTER_SEARCH } from './cluster-search'
import { CLUSTER_STATISTICS } from './cluster-statistics'
import { CLUSTER_STUDIES } from './clusters'
import { CROSS_STUDIES } from './cross-studies'
import { CUMULATIVE_DAILY_VOLUME } from './cumulative-daily-volume'
import { CVD_BY_SIZE } from './cvd-by-size'
import { DAILY_LINES } from './daily-lines'
import { DELTA_STUDIES } from './delta'
import { DELTA_STRENGTH } from './delta-strength'
import { DELTA_TURNAROUND } from './delta-turnaround'
import { DERIVATIVES_STUDIES } from './derivatives'
import { DYNAMIC_LEVELS } from './dynamic-levels'
import { DYNAMIC_LEVELS_CHANNEL } from './dynamic-levels-channel'
import { ICHIMOKU } from './ichimoku'
import { INITIAL_BALANCE } from './initial-balance'
import { KEY_LEVELS } from './key-level-studies'
import { LIMIT_BOARD } from './limit-board'
import { MACD } from './macd'
import { MFI } from './mfi'
import { MOVING_AVERAGE_STUDIES } from './moving-average-studies'
import { OBV } from './obv'
import { SUPPLY_DEMAND_ZONES, TREND_CANDLES } from './on-price'
import { PINE_STUDIES } from './pine'
import { PIVOT_STUDIES } from './pivot-studies'
import { PSAR } from './psar'
import { RSI } from './rsi'
import { SPEED_OF_TAPE } from './speed-of-tape'
import { SPREAD_VOLUMES } from './spread-volumes'
import { STOCHASTIC_STUDIES } from './stochastic-studies'
import { SESSION_MAP, VOLUME_HEAT_HOURS } from './time-boxes'
import { TRADINGVIEW_STUDIES } from './tradingview-studies'
import { emptyOutput, type StudyDef, type StudyEnv, type StudyInputs, type StudyOutput } from './types'
import { VOLUME } from './volume'
import { VOLUME_BAR_RANGE_RATIO } from './volume-bar-range-ratio'
import { VOLUME_PROFILE_STUDIES } from './volume-profile'
import { VOLUME_RATIO } from './volume-ratio'
import { VOLUME_SPIKE } from './volume-spike-study'
import { VSA_BETTER_VOLUME } from './vsa-better-volume'
import { VSA_WSD } from './vsa-wsd'
import { VWAP_TWAP } from './vwap-twap'

// 内置指标的登记表：定义都在各自的模块里（共用的小工具在 study-kit.ts），这里只列名单。
// 一项一行、按名字的字母序排（一族写 `...名字`），顶上的 import 按模块路径排：两个 PR 各加一项时落在列表的不同位置，git 不会算成同一块，
// 排序由 registry-order.test.ts 守着。STUDIES 的先后只用来按 id 建索引，界面上的顺序在应用的指标目录里。
export const STUDIES: readonly StudyDef[] = [
  ABSORPTION,
  ADAPTIVE_BIG_TRADES,
  ADL,
  ADX,
  AMPLITUDE,
  ...AUTO_LEVEL_STUDIES,
  BALANCE_OF_POWER,
  BARS_PATTERN,
  BARS_VOLUME_FILTER,
  BIG_TRADES,
  BOLLINGER,
  CCI,
  CLUSTER_SEARCH,
  CLUSTER_STATISTICS,
  ...CLUSTER_STUDIES,
  ...CROSS_STUDIES,
  CUMULATIVE_DAILY_VOLUME,
  CVD_BY_SIZE,
  DAILY_LINES,
  DELTA_STRENGTH,
  ...DELTA_STUDIES,
  DELTA_TURNAROUND,
  ...DERIVATIVES_STUDIES,
  DYNAMIC_LEVELS,
  DYNAMIC_LEVELS_CHANNEL,
  ICHIMOKU,
  INITIAL_BALANCE,
  KEY_LEVELS,
  LIMIT_BOARD,
  MACD,
  MFI,
  ...MOVING_AVERAGE_STUDIES,
  OBV,
  ...PINE_STUDIES,
  ...PIVOT_STUDIES,
  PSAR,
  RSI,
  SESSION_MAP,
  SPEED_OF_TAPE,
  SPREAD_VOLUMES,
  ...STOCHASTIC_STUDIES,
  SUPPLY_DEMAND_ZONES,
  ...TRADINGVIEW_STUDIES,
  TREND_CANDLES,
  VOLUME,
  VOLUME_BAR_RANGE_RATIO,
  VOLUME_HEAT_HOURS,
  ...VOLUME_PROFILE_STUDIES,
  VOLUME_RATIO,
  VOLUME_SPIKE,
  VSA_BETTER_VOLUME,
  VSA_WSD,
  VWAP_TWAP,
]

const INDEX = new Map(STUDIES.map((study) => [study.id, study]))
export const studyDef = (id: string): StudyDef | undefined => INDEX.get(id)

/** 用默认值补齐、夹到范围内。 */
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i

export function resolveInputs(def: StudyDef, given: StudyInputs = {}): StudyInputs {
  const result: StudyInputs = {}
  for (const input of def.inputs) {
    const value = given[input.key]
    if (input.type === 'int' || input.type === 'float') {
      const number = typeof value === 'number' && Number.isFinite(value) ? value : input.default
      const clamped = Math.min(input.max, Math.max(input.min, number))
      result[input.key] = input.type === 'int' ? Math.round(clamped) : clamped
    } else if (input.type === 'source')
      result[input.key] =
        typeof value === 'string' && ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'].includes(value)
          ? value
          : input.default
    else if (input.type === 'enum')
      result[input.key] = input.options.some(([id]) => id === value) ? (value as string) : input.default
    else if (input.type === 'order') result[input.key] = typeof value === 'string' ? value : input.default
    else if (input.type === 'color')
      result[input.key] = typeof value === 'string' && HEX.test(value) ? value : input.default
    else result[input.key] = typeof value === 'boolean' ? value : input.default
  }
  return result
}

/** 柱上有没有主动买卖（价位明细或主动买入量）。 */
export const hasSides = (bars: readonly Bar[]) =>
  bars.some((bar) => bar.priceVolumes !== undefined || bar.buyVolume !== undefined)

/** 这个指标按这组参数要不要从逐笔建的柱（见 StudyDef.needs）。 */
export function needsTrades(def: StudyDef, given?: StudyInputs): boolean {
  const needs = typeof def.needs === 'function' ? def.needs(resolveInputs(def, given)) : def.needs
  return needs === 'trades'
}

export function computeStudy(
  def: StudyDef,
  bars: readonly Bar[],
  given?: StudyInputs,
  env: StudyEnv = { tick: 0, visible: null },
): StudyOutput {
  // 要主动买卖的画线指标，柱上一点都没有时不出图（表格照画：成交量、时间那几行还有）。
  if (needsTrades(def, given) && !def.table && !hasSides(bars)) return emptyOutput()
  return def.compute(bars, resolveInputs(def, given), env)
}
