// SPDX-License-Identifier: AGPL-3.0-only
// Public entry point for @katanaview/options (#2448, #2442, #2449, #2450, #2566).

export {
  erfExact,
  impliedVolBlack76,
  normCdf,
  normPdf,
  priceBlack76,
  type Black76Input,
  type Black76Result,
  type ImpliedVolInput,
  type ImpliedVolResult,
  type OptionRight,
  type OptionSettlementKind,
} from './black76.ts'

export {
  buildTermStructure,
  checkSviButterflyArbitrage,
  checkSviCalendarArbitrage,
  computeSmileMetrics,
  durrlemanDensity,
  sviImpliedVol,
  totalVarianceSvi,
  type ButterflyArbitrageCheck,
  type CalendarArbitrageCheck,
  type SmileSkewMetrics,
  type SviParams,
  type SviSlice,
  type TermStructurePoint,
} from './vol-surface.ts'

export {
  aggregateOptionPortfolioGreeks,
  attributeOptionPnl,
  computeScenarioGrid,
  type OptionPnlAttribution,
  type OptionPnlAttributionInput,
  type OptionPortfolioLeg,
  type PortfolioGreeksSummary,
  type ScenarioGridCell,
  type ScenarioGridResult,
} from './portfolio-scenario.ts'
