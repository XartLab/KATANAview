// SPDX-License-Identifier: AGPL-3.0-only
// Explicit RFQ provider capability disclosure banner (#2629, #2031, #2038).
// Shows unavailable status clearly when no authorized external LP RFQ provider is connected.

import { useLingui } from '@lingui/react/macro'
import type { RfqProviderCapabilities } from '@katanaview/rfq-core'

export interface RfqCapabilityBannerProps {
  readonly capabilities: RfqProviderCapabilities | null
}

export function RfqCapabilityBanner({ capabilities }: RfqCapabilityBannerProps) {
  const { t } = useLingui()

  if (!capabilities || !capabilities.supportsRfq) {
    const reason = capabilities?.unavailableReason ?? t`No external multi-LP RFQ provider connected`
    return (
      <div className="kc-rfq-banner is-unavailable" role="status" data-rfq-status="unavailable">
        <strong>{t`OTC RFQ Unavailable`}</strong>
        <p>{reason}</p>
        <span>{t`Standard exchange order entry and basket workflows remain available.`}</span>
      </div>
    )
  }

  const canAccept = capabilities.acceptMode !== 'none'
  return (
    <div className="kc-rfq-banner is-available" role="status" data-rfq-status="available">
      <strong>{capabilities.providerId}</strong>
      <span>
        {canAccept
          ? t`Read-only quote comparison with gateway-gated authorization`
          : t`Read-only RFQ quote view (accept action disabled by provider)`}
      </span>
      <span>{t`Discrete LP quotes are not exchange orderbook depth and not confirmed fills.`}</span>
    </div>
  )
}
