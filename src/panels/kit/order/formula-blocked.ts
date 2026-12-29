// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { parseFormulaRef } from '@katanaview/market/formula'

/** 公式品种只能看图：下单入口拿这句话挡住自己；别的品种是 undefined。 */
export const formulaBlocked = (symbol: string | null): string | undefined =>
  symbol !== null && parseFormulaRef(symbol) ? t`公式品种只能看图，不能下单。` : undefined
