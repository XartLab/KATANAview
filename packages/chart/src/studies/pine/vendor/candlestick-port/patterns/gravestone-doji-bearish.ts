// SPDX-License-Identifier: MIT
// Copyright (c) 2025 Odyssée. From deepentropy/lightweight-charts-indicators@33efa6f (v0.30.0), src/candlestick-port/patterns/gravestone-doji-bearish.ts; see ./LICENSE.
/**
 * Port of "Gravestone Doji - Bearish.pine" (no trend detection input).
 *
 * Reference: Steve Nison, Japanese Candlestick Charting Techniques (1991).
 */
import type { PatternDef } from '../pattern-runner'

export const gravestoneDojiBearish: PatternDef = {
  name: 'Gravestone Doji - Bearish',
  shortName: 'Gravestone Doji - Bear',
  direction: 'bearish',
  labelText: 'GD',
  candles: 1,
  needsTrend: false,
  tooltip:
    'Gravestone Doji\nA doji with its open and close at or near the low and a long upper shadow. Buyers pushed the price up and sellers brought it back: a possible bearish reversal after a rise.',
  // C_IsDojiBody and C_DnShadow <= C_Body
  detect: (c) => c.isDojiBody.and(c.dnShadow.lte(c.body)),
}
