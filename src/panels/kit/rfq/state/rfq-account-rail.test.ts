// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { summarizeAccountRail, type AccountRailSnapshot } from './rfq-account-rail.ts'

describe('summarizeAccountRail', () => {
  it('excludes unsettled receivables from tradable cash and sorts worst health first', () => {
    const snapshots: AccountRailSnapshot[] = [
      {
        accountId: 'acc-okx',
        label: 'OKX Main',
        venue: 'OKX',
        currency: 'USDT',
        settledCashUsd: 500_000,
        unsettledCashUsd: 120_000,
        equityUsd: 1_000_000,
        usedMarginUsd: 300_000,
        maintenanceMarginUsd: 150_000,
        notionalExposureUsd: 2_200_000,
        nearestLiquidationDistancePct: 28.5,
        topSymbolConcentrationPct: 22,
      },
      {
        accountId: 'acc-deribit',
        label: 'Deribit Options',
        venue: 'DERIBIT',
        currency: 'USDC',
        settledCashUsd: 200_000,
        unsettledCashUsd: 80_000,
        equityUsd: 500_000,
        usedMarginUsd: 450_000,
        maintenanceMarginUsd: 420_000,
        notionalExposureUsd: 3_100_000,
        nearestLiquidationDistancePct: 4.2,
        topSymbolConcentrationPct: 45,
      },
      {
        accountId: 'acc-qmt',
        label: 'QMT A-Share',
        venue: 'QMT',
        currency: 'CNY',
        settledCashUsd: 300_000,
        unsettledCashUsd: 0,
        equityUsd: 500_000,
        usedMarginUsd: 100_000,
        maintenanceMarginUsd: 50_000,
        notionalExposureUsd: 400_000,
        nearestLiquidationDistancePct: null,
        topSymbolConcentrationPct: 41,
      },
    ]

    const summary = summarizeAccountRail(snapshots)
    expect(summary.totalEquityUsd).toBe(2_000_000)
    expect(summary.totalTradableCashUsd).toBe(1_000_000)
    expect(summary.totalUnsettledCashUsd).toBe(200_000)
    expect(summary.totalMarginHeadroomUsd).toBe(850_000 + 80_000 + 450_000)
    expect(summary.minLiquidationDistancePct).toBeCloseTo(4.2, 6)
    expect(summary.dangerCount).toBe(1)
    expect(summary.warnCount).toBe(1)
    expect(summary.rows.map((r) => r.accountId)).toEqual(['acc-deribit', 'acc-qmt', 'acc-okx'])
    expect(summary.rows[0]?.health).toBe('danger')
    expect(summary.rows[1]?.health).toBe('warn')
    expect(summary.rows[2]?.health).toBe('ok')
    const shareSum = summary.rows.reduce((acc, r) => acc + r.venueSharePct, 0)
    expect(shareSum).toBeCloseTo(100, 6)
  })

  it('flags stale snapshots as danger and guards zero-equity division', () => {
    const summary = summarizeAccountRail([
      {
        accountId: 'acc-stale',
        label: 'Prime Custody',
        venue: 'PRIME',
        currency: 'USD',
        settledCashUsd: 10_000,
        unsettledCashUsd: 5_000,
        equityUsd: 0,
        usedMarginUsd: 1_000,
        maintenanceMarginUsd: 500,
        notionalExposureUsd: 50_000,
        nearestLiquidationDistancePct: 30,
        topSymbolConcentrationPct: 10,
        stale: true,
      },
    ])
    expect(summary.staleCount).toBe(1)
    expect(summary.dangerCount).toBe(1)
    expect(summary.rows[0]?.marginUtilizationPct).toBe(100)
    expect(summary.rows[0]?.marginHeadroomUsd).toBe(0)
    expect(summary.rows[0]?.venueSharePct).toBe(0)
  })

  it('handles empty snapshot lists cleanly', () => {
    const summary = summarizeAccountRail([])
    expect(summary.rows).toHaveLength(0)
    expect(summary.totalTradableCashUsd).toBe(0)
    expect(summary.minLiquidationDistancePct).toBeNull()
    expect(summary.weightedMarginUtilizationPct).toBe(0)
  })
})
