// SPDX-License-Identifier: MIT
// Copyright (c) 2025 Odyssée. From deepentropy/lightweight-charts-indicators@33efa6f (v0.30.0), src/candlestick-port/patterns/hanging-man-bearish.ts; see ./LICENSE.
/**
 * Port of "Hanging Man - Bearish.pine".
 *
 * Reference: Steve Nison, Japanese Candlestick Charting Techniques (1991).
 */
import { hl2 } from 'oakscriptjs/script'
import { C_FACTOR } from '../candle-props'
import type { PatternDef } from '../pattern-runner'

export const hangingManBearish: PatternDef = {
  name: 'Hanging Man - Bearish',
  shortName: 'Hanging Man - Bear',
  direction: 'bearish',
  labelText: 'HM',
  candles: 1,
  needsTrend: true,
  tooltip:
    'Hanging Man\nThe shape of a Hammer (small body at the top of the range, long lower shadow) after a rise. A possible bearish reversal.',
  // if C_SmallBody and C_Body > 0 and C_BodyLo > hl2 and C_DnShadow >= C_Factor * C_Body and not C_HasUpShadow
  //   if C_UpTrend
  detect: (c, t) =>
    c.smallBody
      .and(c.body.gt(0))
      .and(c.bodyLo.gt(hl2))
      .and(c.dnShadow.gte(c.body.mul(C_FACTOR)))
      .and(c.hasUpShadow.not())
      .and(t.upTrend),
}
