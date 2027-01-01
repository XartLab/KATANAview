// SPDX-License-Identifier: MIT
// Copyright (c) 2025 Odyssée. Split from deepentropy/lightweight-charts-indicators@33efa6f (v0.30.0), src/chart-context.ts; see ./LICENSE.

export interface MintickContext {
  mintick?: number
  minmove?: number
  pricescale?: number
}

/** Symbol tick (PineScript `syminfo.mintick`); fallback 0.01 */
export function mintickOf(chart?: MintickContext): number {
  if (chart?.mintick !== undefined) return chart.mintick
  if (chart?.minmove !== undefined && chart.pricescale !== undefined) return chart.minmove / chart.pricescale
  return 0.01
}
