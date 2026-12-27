// SPDX-License-Identifier: AGPL-3.0-only
// Composable read-only RFQ workbench section embedded inside existing trading/TCA panels (#2031).
// Does not open a standalone RFQ platform page.

import { useSelector } from '@tanstack/react-store'
import type { RfqQuoteId } from '@katanaview/domain-primitives'
import { RfqCapabilityBanner } from './RfqCapabilityBanner.tsx'
import { RfqLegAndTcaDrawer } from './RfqLegAndTcaDrawer.tsx'
import { RfqQuoteMatrix } from './RfqQuoteMatrix.tsx'
import { RfqSettlementCreditPanel } from './RfqSettlementCreditPanel.tsx'
import { RfqTcaMandateChart } from './RfqTcaMandateChart.tsx'
import type { RfqViewController } from './state/rfq-view-store.ts'

export interface RfqWorkbenchSectionProps {
  readonly controller: RfqViewController
  readonly nextActionId?: () => string
}

export function RfqWorkbenchSection({ controller, nextActionId }: RfqWorkbenchSectionProps) {
  const state = useSelector(controller.store, (s) => s)

  const handlePrepareAccept = (quoteId: RfqQuoteId): void => {
    const actionId = nextActionId ? nextActionId() : `rfq-auth-${String(quoteId)}-${String(state.asOfMs)}`
    controller.selectQuoteForAuthorization(quoteId, actionId)
  }

  return (
    <div className="kc-rfq-workbench-section">
      <RfqCapabilityBanner capabilities={state.capabilities} />
      <RfqQuoteMatrix
        capabilities={state.capabilities}
        comparison={state.comparison}
        spreadToFixValuations={state.spreadToFixValuations}
        pendingAction={state.pendingAction}
        authorizationError={state.authorizationError}
        onPrepareAccept={handlePrepareAccept}
      />
      <RfqLegAndTcaDrawer
        reconciledBasket={state.reconciledBasket}
        confirmedOtcSummary={state.confirmedOtcSummary}
        tcaReport={state.tcaReport}
      />
      {state.tcaReport && <RfqTcaMandateChart tcaReport={state.tcaReport} />}
      {(state.settlements.length > 0 || state.allocations.length > 0) && (
        <RfqSettlementCreditPanel
          settlements={state.settlements}
          allocations={state.allocations}
          creditExposures={state.creditExposures}
          cashflowProjections={state.cashflowProjections}
        />
      )}
    </div>
  )
}
