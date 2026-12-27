// SPDX-License-Identifier: AGPL-3.0-only
// Multi-leg portfolio Greeks aggregation, perp delta-neutral hedge sizing,
// 2D/3D full-revaluation scenario grid (#2450, #2042 Talos/Cloudwall), and Greek P&L attribution (#2442).

import { priceBlack76, type OptionRight, type OptionSettlementKind } from './black76.ts'

export interface OptionPortfolioLeg {
  readonly legId: string
  readonly underlying: string
  readonly kind: 'option' | 'perp' | 'spot'
  readonly signedQuantity: number
  readonly contractMultiplier: number
  readonly entryPriceUsd: number
  readonly forward: number
  readonly expiryLabel?: string
  readonly strike?: number
  readonly timeToExpiryYears?: number
  readonly riskFreeRate?: number
  readonly volatility?: number
  readonly right?: OptionRight
  readonly settlement?: OptionSettlementKind
}

export interface PortfolioGreeksSummary {
  readonly underlying: string
  readonly netDelta: number
  readonly netGamma: number
  readonly netVega: number
  readonly netThetaPerDay: number
  readonly netRho: number
  readonly netVanna: number
  readonly netVolga: number
  readonly netCharmPerDay: number
  readonly markToMarketUsd: number
  readonly markToMarketCoin: number
  readonly unrealizedPnlUsd: number
  readonly perpHedgeQuantityToNeutralizeDelta: number
  readonly byExpiry: readonly {
    readonly expiryLabel: string
    readonly netDelta: number
    readonly netGamma: number
    readonly netVega: number
    readonly netThetaPerDay: number
  }[]
}

export interface ScenarioGridCell {
  readonly spotShiftPct: number
  readonly volShiftAbs: number
  readonly horizonDays: number
  readonly shockedForward: number
  readonly fullRevalPnlUsd: number
  readonly taylorApproxPnlUsd: number
  readonly nonlinearityGapUsd: number
  readonly shockedDelta: number
  readonly shockedGamma: number
}

export interface ScenarioGridResult {
  readonly baseValueUsd: number
  readonly worstCasePnlUsd: number
  readonly bestCasePnlUsd: number
  readonly cells: readonly ScenarioGridCell[]
}

export interface OptionPnlAttributionInput {
  readonly legs: readonly OptionPortfolioLeg[]
  readonly nextForward: number
  readonly nextVolShiftAbs: number
  readonly elapsedDays: number
}

export interface OptionPnlAttribution {
  readonly actualPnlUsd: number
  readonly deltaPnlUsd: number
  readonly gammaPnlUsd: number
  readonly vegaPnlUsd: number
  readonly thetaPnlUsd: number
  readonly vannaPnlUsd: number
  readonly volgaPnlUsd: number
  readonly charmPnlUsd: number
  readonly explainedPnlUsd: number
  readonly residualPnlUsd: number
}

function legUnitValue(
  leg: OptionPortfolioLeg,
  forward: number,
  volShiftAbs: number,
  elapsedDays: number,
): {
  readonly unitPriceUsd: number
  readonly delta: number
  readonly gamma: number
  readonly vega: number
  readonly theta: number
  readonly rho: number
  readonly vanna: number
  readonly volga: number
  readonly charm: number
} {
  if (leg.kind !== 'option') {
    return {
      unitPriceUsd: forward,
      delta: 1,
      gamma: 0,
      vega: 0,
      theta: 0,
      rho: 0,
      vanna: 0,
      volga: 0,
      charm: 0,
    }
  }
  const strike = leg.strike ?? forward
  const baseT = leg.timeToExpiryYears ?? 0
  const T = Math.max(0, baseT - elapsedDays / 365)
  const r = leg.riskFreeRate ?? 0
  const sigma = Math.max(1e-4, (leg.volatility ?? 0.5) + volShiftAbs)
  const right = leg.right ?? 'call'
  const priced = priceBlack76({
    forward,
    strike,
    timeToExpiryYears: T,
    riskFreeRate: r,
    volatility: sigma,
    right,
    ...(leg.settlement !== undefined ? { settlement: leg.settlement } : {}),
  })
  return {
    unitPriceUsd: priced.priceUsd,
    delta: priced.delta,
    gamma: priced.gamma,
    vega: priced.vega,
    theta: priced.theta,
    rho: priced.rho,
    vanna: priced.vanna,
    volga: priced.volga,
    charm: priced.charm,
  }
}

export function aggregateOptionPortfolioGreeks(
  underlying: string,
  legs: readonly OptionPortfolioLeg[],
): PortfolioGreeksSummary {
  let netDelta = 0
  let netGamma = 0
  let netVega = 0
  let netTheta = 0
  let netRho = 0
  let netVanna = 0
  let netVolga = 0
  let netCharm = 0
  let mtmUsd = 0
  let unrealizedPnlUsd = 0
  let refForward = 1

  const expiryMap = new Map<string, { delta: number; gamma: number; vega: number; theta: number }>()

  for (const leg of legs) {
    if (leg.underlying !== underlying) continue
    refForward = leg.forward
    const scale = leg.signedQuantity * leg.contractMultiplier
    const u = legUnitValue(leg, leg.forward, 0, 0)

    netDelta += scale * u.delta
    netGamma += scale * u.gamma
    netVega += scale * u.vega
    netTheta += scale * u.theta
    netRho += scale * u.rho
    netVanna += scale * u.vanna
    netVolga += scale * u.volga
    netCharm += scale * u.charm
    mtmUsd += scale * u.unitPriceUsd
    unrealizedPnlUsd += scale * (u.unitPriceUsd - leg.entryPriceUsd)

    const expKey = leg.expiryLabel ?? (leg.kind === 'option' ? 'unscheduled' : 'spot_or_perp')
    const prev = expiryMap.get(expKey) ?? { delta: 0, gamma: 0, vega: 0, theta: 0 }
    expiryMap.set(expKey, {
      delta: prev.delta + scale * u.delta,
      gamma: prev.gamma + scale * u.gamma,
      vega: prev.vega + scale * u.vega,
      theta: prev.theta + scale * u.theta,
    })
  }

  const byExpiry = [...expiryMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([expiryLabel, agg]) => ({
      expiryLabel,
      netDelta: agg.delta,
      netGamma: agg.gamma,
      netVega: agg.vega,
      netThetaPerDay: agg.theta / 365,
    }))

  return {
    underlying,
    netDelta,
    netGamma,
    netVega,
    netThetaPerDay: netTheta / 365,
    netRho,
    netVanna,
    netVolga,
    netCharmPerDay: netCharm / 365,
    markToMarketUsd: mtmUsd,
    markToMarketCoin: refForward > 0 ? mtmUsd / refForward : 0,
    unrealizedPnlUsd,
    perpHedgeQuantityToNeutralizeDelta: -netDelta,
    byExpiry,
  }
}

export function computeScenarioGrid(
  underlying: string,
  legs: readonly OptionPortfolioLeg[],
  spotShiftsPct: readonly number[],
  volShiftsAbs: readonly number[],
  horizonDays = 0,
): ScenarioGridResult {
  const filtered = legs.filter((l) => l.underlying === underlying)
  const base = aggregateOptionPortfolioGreeks(underlying, filtered)
  const baseForward = filtered[0]?.forward ?? 0
  const dtYears = horizonDays / 365

  const cells: ScenarioGridCell[] = []
  let worst = Number.POSITIVE_INFINITY
  let best = Number.NEGATIVE_INFINITY

  for (const spotShiftPct of spotShiftsPct) {
    const shockedForward = baseForward * (1 + spotShiftPct)
    const dF = shockedForward - baseForward
    for (const volShiftAbs of volShiftsAbs) {
      let shockedValueUsd = 0
      let shockedDelta = 0
      let shockedGamma = 0
      for (const leg of filtered) {
        const scale = leg.signedQuantity * leg.contractMultiplier
        const u = legUnitValue(leg, shockedForward, volShiftAbs, horizonDays)
        shockedValueUsd += scale * u.unitPriceUsd
        shockedDelta += scale * u.delta
        shockedGamma += scale * u.gamma
      }
      const fullRevalPnlUsd = shockedValueUsd - base.markToMarketUsd
      const taylorApproxPnlUsd =
        base.netDelta * dF +
        0.5 * base.netGamma * dF * dF +
        base.netVega * volShiftAbs +
        base.netThetaPerDay * horizonDays +
        base.netVanna * dF * volShiftAbs +
        0.5 * base.netVolga * volShiftAbs * volShiftAbs +
        base.netCharmPerDay * 365 * dtYears * dF
      const nonlinearityGapUsd = fullRevalPnlUsd - taylorApproxPnlUsd

      if (fullRevalPnlUsd < worst) worst = fullRevalPnlUsd
      if (fullRevalPnlUsd > best) best = fullRevalPnlUsd

      cells.push({
        spotShiftPct,
        volShiftAbs,
        horizonDays,
        shockedForward,
        fullRevalPnlUsd,
        taylorApproxPnlUsd,
        nonlinearityGapUsd,
        shockedDelta,
        shockedGamma,
      })
    }
  }

  return {
    baseValueUsd: base.markToMarketUsd,
    worstCasePnlUsd: cells.length > 0 ? worst : 0,
    bestCasePnlUsd: cells.length > 0 ? best : 0,
    cells,
  }
}

export function attributeOptionPnl(input: OptionPnlAttributionInput): OptionPnlAttribution {
  const { legs, nextForward, nextVolShiftAbs, elapsedDays } = input
  const dtYears = elapsedDays / 365
  let actualPnlUsd = 0
  let deltaPnlUsd = 0
  let gammaPnlUsd = 0
  let vegaPnlUsd = 0
  let thetaPnlUsd = 0
  let vannaPnlUsd = 0
  let volgaPnlUsd = 0
  let charmPnlUsd = 0

  for (const leg of legs) {
    const scale = leg.signedQuantity * leg.contractMultiplier
    const dF = nextForward - leg.forward
    const u0 = legUnitValue(leg, leg.forward, 0, 0)
    const u1 = legUnitValue(leg, nextForward, nextVolShiftAbs, elapsedDays)
    actualPnlUsd += scale * (u1.unitPriceUsd - u0.unitPriceUsd)
    deltaPnlUsd += scale * u0.delta * dF
    gammaPnlUsd += 0.5 * scale * u0.gamma * dF * dF
    vegaPnlUsd += scale * u0.vega * nextVolShiftAbs
    thetaPnlUsd += scale * u0.theta * dtYears
    vannaPnlUsd += scale * u0.vanna * dF * nextVolShiftAbs
    volgaPnlUsd += 0.5 * scale * u0.volga * nextVolShiftAbs * nextVolShiftAbs
    charmPnlUsd += scale * u0.charm * dtYears * dF
  }

  const explainedPnlUsd =
    deltaPnlUsd + gammaPnlUsd + vegaPnlUsd + thetaPnlUsd + vannaPnlUsd + volgaPnlUsd + charmPnlUsd
  return {
    actualPnlUsd,
    deltaPnlUsd,
    gammaPnlUsd,
    vegaPnlUsd,
    thetaPnlUsd,
    vannaPnlUsd,
    volgaPnlUsd,
    charmPnlUsd,
    explainedPnlUsd,
    residualPnlUsd: actualPnlUsd - explainedPnlUsd,
  }
}
