// SPDX-License-Identifier: MIT
// 纯格式化函数（不带 React、不带 DOM）：画布与 Worker 里也能引，出口是 `@katanaview/ui/quant/format`。
export { formatPercentChange, toneOf, type Tone } from './change'
export { stepDecimal } from './decimal-step'
export { decimalsOfTick, formatPrice, type PriceFallback, type PriceFormat } from './price'
export {
  AUTO_SIZE,
  compactParts,
  formatCompact,
  formatCount,
  formatQuantity,
  type QuantityUnits,
  type SizeFormat,
} from './quantity'
