// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/options 的出口（#2448）：期权计算的纯核心，不碰 DOM、浏览器存储、Node，浏览器与本机服务加载同一份。
// 一律按计价货币、每一份标的算；单位写在 types.ts 的字段上。算不出来的返回带原因的失败，不返回 0。
export type * from './types.ts'
export {
  DAYS_PER_YEAR,
  IV_MAX_ITERATIONS,
  IV_RANGE,
  IV_TOLERANCE,
  MIN_VOL,
  greeks,
  higherGreeks,
  impliedVol,
  price,
  toSettle,
} from './black76.ts'
export { normCdf, normPdf } from './normal.ts'
export {
  deltaHedge,
  expiryProfile,
  nearestExpiry,
  positionGreeks,
  positionPnl,
  scenarioGrid,
  type ExpiryProfile,
  type ScenarioCell,
} from './position.ts'
export { dealerGamma, gammaFlip, type ChainInput, type ChainStrike } from './dealer-gamma.ts'
export { butterfly, riskReversal, volAtDelta, type DeltaPoint } from './skew.ts'
export { realizedVol } from './realized.ts'
