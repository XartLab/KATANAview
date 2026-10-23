// SPDX-License-Identifier: MIT
// Copyright (c) 2025 Odyssée. From deepentropy/lightweight-charts-indicators@6d6e7ec (v0.10.0), src/candlestick-port/patterns/gravestone-doji-bearish.ts; see ./LICENSE.
/**
 * Port of "Gravestone Doji - Bearish.pine" (no trend detection input).
 */
import type { PatternDef } from '../pattern-runner'

export const gravestoneDojiBearish: PatternDef = {
  name: 'Gravestone Doji - Bearish',
  shortName: 'Gravestone Doji - Bear',
  direction: 'bearish',
  labelText: 'GD',
  candles: 1,
  needsTrend: false,
  tooltip: 'Gravestone Doji\nWhen a doji is at or is close to the day’s low point, a doji line will develop.',
  // C_IsDojiBody and C_DnShadow <= C_Body
  detect: (c) => c.isDojiBody.and(c.dnShadow.lte(c.body)),
}
