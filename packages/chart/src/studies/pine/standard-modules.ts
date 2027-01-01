// SPDX-License-Identifier: AGPL-3.0-only
import * as adr from './vendor/standard/adr'
import * as adrBars from './vendor/standard/adr-bars'
import * as alma from './vendor/standard/alma'
import * as aroon from './vendor/standard/aroon'
import * as aroonOscillator from './vendor/standard/aroon-oscillator'
import * as atr from './vendor/standard/atr'
import * as autoTrendDetector from './vendor/standard/auto-trend-detector'
import * as bbBandwidth from './vendor/standard/bb-bandwidth'
import * as bbPercentB from './vendor/standard/bb-percent-b'
import * as bbtrend from './vendor/standard/bbtrend'
import * as bollingerBars from './vendor/standard/bollinger-bars'
import * as bullBearPower from './vendor/standard/bull-bear-power'
import * as chaikinMf from './vendor/standard/chaikin-mf'
import * as chaikinOscillator from './vendor/standard/chaikin-oscillator'
import * as chandeKrollStop from './vendor/standard/chande-kroll-stop'
import * as chandeMo from './vendor/standard/chande-mo'
import * as chopZone from './vendor/standard/chop-zone'
import * as choppiness from './vendor/standard/choppiness'
import * as connorsRsi from './vendor/standard/connors-rsi'
import * as coppockCurve from './vendor/standard/coppock-curve'
import * as dema from './vendor/standard/dema'
import * as dmi from './vendor/standard/dmi'
import * as donchian from './vendor/standard/donchian'
import * as dpo from './vendor/standard/dpo'
import * as easeOfMovement from './vendor/standard/ease-of-movement'
import * as elderForce from './vendor/standard/elder-force'
import * as envelope from './vendor/standard/envelope'
import * as fisherTransform from './vendor/standard/fisher-transform'
import * as historicalVolatility from './vendor/standard/historical-volatility'
import * as keltner from './vendor/standard/keltner'
import * as klinger from './vendor/standard/klinger'
import * as kst from './vendor/standard/kst'
import * as lsma from './vendor/standard/lsma'
import * as maCross from './vendor/standard/ma-cross'
import * as maRibbon from './vendor/standard/ma-ribbon'
import * as massIndex from './vendor/standard/mass-index'
import * as mcginleyDynamic from './vendor/standard/mcginley-dynamic'
import * as median from './vendor/standard/median'
import * as moonPhases from './vendor/standard/moon-phases'
import * as netVolume from './vendor/standard/net-volume'
import * as nvi from './vendor/standard/nvi'
import * as priceOscillator from './vendor/standard/price-oscillator'
import * as pringsSpecialK from './vendor/standard/prings-special-k'
import * as pvi from './vendor/standard/pvi'
import * as pvt from './vendor/standard/pvt'
import * as rankCorrelationIndex from './vendor/standard/rank-correlation-index'
import * as rciRibbon from './vendor/standard/rci-ribbon'
import * as relativeVolatilityIndex from './vendor/standard/relative-volatility-index'
import * as relativeVolumeAtTime from './vendor/standard/relative-volume-at-time'
import * as robBookerZiv from './vendor/standard/rob-booker-ziv-ghost-pivots'
import * as roc from './vendor/standard/roc'
import * as rvi from './vendor/standard/rvi'
import * as smiErgodic from './vendor/standard/smi-ergodic'
import * as smiErgodicOscillator from './vendor/standard/smi-ergodic-oscillator'
import * as smma from './vendor/standard/smma'
import * as stdev from './vendor/standard/stdev'
import * as supertrend from './vendor/standard/supertrend'
import * as tema from './vendor/standard/tema'
import * as trendStrength from './vendor/standard/trend-strength'
import * as trix from './vendor/standard/trix'
import * as tsi from './vendor/standard/tsi'
import * as twap from './vendor/standard/twap'
import * as ulcerIndex from './vendor/standard/ulcer-index'
import * as upDownVolume from './vendor/standard/up-down-volume'
import * as volatilityStop from './vendor/standard/volatility-stop'
import * as volumeDelta from './vendor/standard/volume-delta'
import * as volumeOscillator from './vendor/standard/volume-oscillator'
import * as vortex from './vendor/standard/vortex'
import * as vwap from './vendor/standard/vwap'
import * as williamsAlligator from './vendor/standard/williams-alligator'
import * as williamsFractals from './vendor/standard/williams-fractals'
import * as wma from './vendor/standard/wma'
import * as woodiesCci from './vendor/standard/woodies-cci'
import type { PineModule } from './adapter'
import type { LazyStandardId } from './catalog'

// TradingView 标准指标算法本体：单独成块，首次算到才按需下载（见 ./index.ts），不进首屏。
export const STANDARD_MODULES: Record<LazyStandardId, PineModule> = {
  adr,
  'adr-bars': adrBars,
  alma,
  aroon,
  'aroon-oscillator': aroonOscillator,
  atr,
  'auto-trend-detector': autoTrendDetector,
  'bb-bandwidth': bbBandwidth,
  'bb-percent-b': bbPercentB,
  bbtrend,
  'bb-bars': bollingerBars,
  'bull-bear-power': bullBearPower,
  'chaikin-mf': chaikinMf,
  'chaikin-osc': chaikinOscillator,
  'chande-kroll-stop': chandeKrollStop,
  'chande-mo': chandeMo,
  'chop-zone': chopZone,
  choppiness,
  'connors-rsi': connorsRsi,
  'coppock-curve': coppockCurve,
  dema,
  dmi,
  donchian,
  dpo,
  eom: easeOfMovement,
  'elder-force': elderForce,
  envelope,
  'fisher-transform': fisherTransform,
  'hist-volatility': historicalVolatility,
  keltner,
  klinger,
  kst,
  lsma,
  'ma-cross': maCross,
  'ma-ribbon': maRibbon,
  'mass-index': massIndex,
  'mc-ginley-dynamic': mcginleyDynamic,
  median,
  'moon-phases': moonPhases,
  'net-volume': netVolume,
  nvi,
  'price-oscillator': priceOscillator,
  'prings-special-k': pringsSpecialK,
  pvi,
  pvt,
  rci: rankCorrelationIndex,
  'rci-ribbon': rciRibbon,
  rvol: relativeVolatilityIndex,
  'relative-volume-at-time': relativeVolumeAtTime,
  'rob-booker-ziv-ghost-pivots': robBookerZiv,
  roc,
  rvi,
  'smi-ergodic': smiErgodic,
  'smi-ergodic-osc': smiErgodicOscillator,
  smma,
  stdev,
  supertrend,
  tema,
  'trend-strength': trendStrength,
  trix,
  tsi,
  twap,
  'ulcer-index': ulcerIndex,
  'up-down-volume': upDownVolume,
  'volatility-stop': volatilityStop,
  'volume-delta': volumeDelta,
  'volume-osc': volumeOscillator,
  vortex,
  vwap,
  'williams-alligator': williamsAlligator,
  'williams-fractals': williamsFractals,
  wma,
  'woodies-cci': woodiesCci,
}
