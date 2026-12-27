// SPDX-License-Identifier: AGPL-3.0-only
// Native KatanaUI post-trade allocation conservation & non-custodial counterparty credit panel
// (#2025, #2030, #2039, Talos PMS / Treasury & Settlement).
// Strictly observational: isolates unattributed residuals and never triggers automatic fund transfers.

import '../../../styles/rfq-quant.css'
import { useLingui } from '@lingui/react/macro'
import { useMemo, type ReactElement } from 'react'
import type {
  CounterpartyCreditExposure,
  RfqAllocationResult,
  RfqLedgerCashflowProjection,
  SettlementRecord,
} from '@katanaview/rfq-core'
import { Led } from '../../../ui/Led'
import { StatStrip, type StatItem } from '../../../ui/StatStrip'
import { buildSettlementCreditSummary } from './state/rfq-component-models.ts'

export interface RfqSettlementCreditPanelProps {
  readonly settlements?: readonly SettlementRecord[]
  readonly allocations?: readonly RfqAllocationResult[]
  readonly creditExposures?: readonly CounterpartyCreditExposure[]
  readonly cashflowProjections?: readonly RfqLedgerCashflowProjection[]
}

export function RfqSettlementCreditPanel({
  settlements = [],
  allocations = [],
  creditExposures,
  cashflowProjections,
}: RfqSettlementCreditPanelProps): ReactElement | null {
  const { t } = useLingui()

  const summary = useMemo(
    () =>
      buildSettlementCreditSummary({
        settlements,
        allocations,
        creditExposures,
        cashflowProjections,
      }),
    [settlements, allocations, creditExposures, cashflowProjections],
  )

  if (
    settlements.length === 0 &&
    allocations.length === 0 &&
    summary.exposures.length === 0 &&
    summary.cashflows.length === 0
  ) {
    return null
  }

  const stats: StatItem[] = [
    {
      id: 'rfq-open-settlements',
      label: t`Open Settlements`,
      value: String(summary.openSettlementCount),
      tone: summary.openSettlementCount > 0 ? 'warn' : 'neutral',
      hint: t`Excluded from tradable cash`,
    },
    {
      id: 'rfq-disputed-settlements',
      label: t`Disputed`,
      value: String(summary.disputedCount),
      tone: summary.disputedCount > 0 ? 'danger' : 'muted',
      hint: t`Requires manual break resolution`,
    },
    {
      id: 'rfq-unattributed-slices',
      label: t`Unattributed Slices`,
      value: String(summary.totalUnattributedSlices),
      tone: summary.hasUnattributedResidual ? 'warn' : 'muted',
      hint: t`Explicit residual isolation`,
    },
    {
      id: 'rfq-ledger-cashflows',
      label: t`Settled Cashflows`,
      value: String(summary.cashflows.length),
      tone: 'info',
      hint: t`Read-only ledger projection`,
    },
  ]

  return (
    <section className="kc-rfq-viz-panel" aria-label={t`Non-Custodial Settlement and Counterparty Credit`}>
      <header className="kc-rfq-viz-head">
        <span className="kc-rfq-viz-title">
          <Led
            state={summary.disputedCount > 0 ? 'danger' : summary.openSettlementCount > 0 ? 'warn' : 'ok'}
            label={t`Settlement health`}
          />
          <strong>{t`Counterparty Credit & Post-Trade Allocation`}</strong>
        </span>
        <span className="kc-rfq-viz-subhead">{t`Non-custodial ledger view · zero auto-transfer`}</span>
      </header>

      <StatStrip items={stats} label={t`Settlement and allocation metrics`} />

      {summary.hasUnattributedResidual && (
        <p className="kc-rfq-viz-warn" role="status">
          {t`Unallocated fill residual detected (${summary.totalUnattributedSlices} slice(s)) and isolated under unattributed. Never silently merged into another strategy.`}
        </p>
      )}

      {summary.exposures.length > 0 && (
        <div className="kc-rfq-viz-block">
          <div className="kc-rfq-viz-subhead">
            <span>{t`Counterparty Credit Exposure (Unsettled)`}</span>
            <span>{t`Settled cash excludes all open batches`}</span>
          </div>
          <div className="kc-rfq-table-wrap">
            <table className="kc-rfq-data-table">
              <thead>
                <tr>
                  <th>{t`LP`}</th>
                  <th>{t`Currency`}</th>
                  <th>{t`Unsettled Notional`}</th>
                  <th>{t`Pending Fee`}</th>
                  <th>{t`Open`}</th>
                  <th>{t`Disputed`}</th>
                </tr>
              </thead>
              <tbody>
                {summary.exposures.map((exp) => (
                  <tr
                    key={`${String(exp.lpId)}:${exp.currency}`}
                    data-flag={exp.disputedCount > 0 ? 'arb' : undefined}
                  >
                    <td>{String(exp.lpId)}</td>
                    <td>{exp.currency}</td>
                    <td>{exp.unsettledNotional}</td>
                    <td>{exp.pendingFeeAmount}</td>
                    <td>{exp.openSettlementCount}</td>
                    <td>{exp.disputedCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {allocations.length > 0 && (
        <div className="kc-rfq-viz-block">
          <div className="kc-rfq-viz-subhead">
            <span>{t`Post-Trade Allocation Conservation`}</span>
            <span>{t`sum(allocated) + unattributed == confirmed fill`}</span>
          </div>
          <div className="kc-rfq-table-wrap">
            <table className="kc-rfq-data-table">
              <thead>
                <tr>
                  <th>{t`Receipt`}</th>
                  <th>{t`Strategy`}</th>
                  <th>{t`Instrument`}</th>
                  <th>{t`Weight (bps)`}</th>
                  <th>{t`Allocated Qty`}</th>
                  <th>{t`Allocated Fee`}</th>
                </tr>
              </thead>
              <tbody>
                {allocations.flatMap((alloc) =>
                  [...alloc.slices, ...alloc.unattributedSlices].map((slice) => (
                    <tr
                      key={`${String(alloc.receiptId)}:${slice.legId}:${String(slice.allocationId)}:${slice.strategyId}`}
                      data-flag={slice.allocationId === 'unattributed' ? 'arb' : undefined}
                    >
                      <td>{String(alloc.receiptId)}</td>
                      <td>{slice.strategyId}</td>
                      <td>{slice.instrument}</td>
                      <td>{slice.weightBps}</td>
                      <td>{slice.allocatedQty}</td>
                      <td>
                        {slice.allocatedFee} {slice.feeCurrency}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {summary.cashflows.length > 0 && (
        <div className="kc-rfq-viz-block">
          <div className="kc-rfq-viz-subhead">
            <span>{t`Settled Ledger Cashflow Projection`}</span>
            <span>{t`${summary.cashflows.length} entries`}</span>
          </div>
          <div className="kc-rfq-table-wrap">
            <table className="kc-rfq-data-table">
              <thead>
                <tr>
                  <th>{t`Kind`}</th>
                  <th>{t`Account`}</th>
                  <th>{t`LP`}</th>
                  <th>{t`Currency`}</th>
                  <th>{t`Amount`}</th>
                </tr>
              </thead>
              <tbody>
                {summary.cashflows.map((cf, idx) => (
                  <tr key={`${String(cf.settlementId)}:${cf.kind}:${idx}`}>
                    <td>{cf.kind}</td>
                    <td>{String(cf.accountId)}</td>
                    <td>{String(cf.lpId)}</td>
                    <td>{cf.currency}</td>
                    <td>{cf.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
