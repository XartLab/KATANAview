// SPDX-License-Identifier: MIT
// Copyright (c) 2025 Odyssée. From deepentropy/lightweight-charts-indicators@6d6e7ec (v0.10.0), src/candlestick-port/patterns/dragonfly-doji-bullish.ts; see ./LICENSE.
/**
 * Port of "Dragonfly Doji - Bullish.pine" (no trend detection input).
 */
import type { PatternDef } from '../pattern-runner'

export const dragonflyDojiBullish: PatternDef = {
  name: 'Dragonfly Doji - Bullish',
  shortName: 'Dragonfly Doji - Bull',
  direction: 'bullish',
  labelText: 'DD',
  candles: 1,
  needsTrend: false,
  tooltip:
    'Dragonfly Doji\nSimilar to other Doji days, this particular Doji also regularly appears at pivotal market moments. This is a specific Doji where both the open and close price are at the high of a given day.',
  // C_IsDojiBody and C_UpShadow <= C_Body
  detect: (c) => c.isDojiBody.and(c.upShadow.lte(c.body)),
}
