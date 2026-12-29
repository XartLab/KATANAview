// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { parseSpreadRef } from '@katanaview/market/spread'

/** 比值品种只能看图：下单入口拿这句话挡住自己；别的品种是 undefined。 */
export const spreadBlocked = (symbol: string | null): string | undefined =>
  symbol !== null && parseSpreadRef(symbol) ? t`比值品种只能看图，不能下单。` : undefined
