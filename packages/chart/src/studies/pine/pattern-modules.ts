// SPDX-License-Identifier: AGPL-3.0-only
import type { PineModule } from './adapter'
import type { PatternId } from './catalog'
import { candlestickPortAllPatterns, candlestickPortEntries } from './vendor/candlestick-port/adapter'

// K 线形态算法本体（含 oakscriptjs/script）：单独成块，首次算到才按需下载（见 ./index.ts），不进首屏。
export const PATTERN_MODULES = Object.fromEntries(
  [...candlestickPortEntries, candlestickPortAllPatterns].map(({ id, indicator }) => [id, indicator]),
) as unknown as Record<PatternId, PineModule>
