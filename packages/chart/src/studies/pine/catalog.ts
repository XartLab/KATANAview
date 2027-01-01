// SPDX-License-Identifier: AGPL-3.0-only
import * as awesomeOscillator from './vendor/standard/awesome-oscillator'
import * as hma from './vendor/standard/hma'
import * as momentum from './vendor/standard/momentum'
import * as stochRsi from './vendor/standard/stoch-rsi'
import * as ultimateOscillator from './vendor/standard/ultimate-oscillator'
import * as vwma from './vendor/standard/vwma'
import * as williamsR from './vendor/standard/williams-r'
import type { PineModule } from './adapter'

export {
  PATTERN_META,
  PINE_STANDARD_META,
  type LazyStandardId,
  type PatternId,
  type PineCategory,
} from './meta'

// 只有技术评级同步调用的 7 个指标随指标引擎常驻，其余标准指标与 45 个 K 线形态按需下载算法。
export const EAGER_STANDARD_MODULES: Readonly<Record<string, PineModule>> = {
  'awesome-oscillator': awesomeOscillator,
  hma,
  momentum,
  'stoch-rsi': stochRsi,
  'ultimate-osc': ultimateOscillator,
  vwma,
  'williams-r': williamsR,
}
