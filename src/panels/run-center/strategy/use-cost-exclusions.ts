// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { CostReport } from './execution-cost'

export function useCostExclusions(skipped: CostReport['skipped']) {
  const { t } = useLingui()
  return [
    skipped.no_benchmark > 0 && t`缺基准价 ${skipped.no_benchmark}`,
    skipped.not_stored > 0 && t`当时的成交没存到 ${skipped.not_stored}`,
    skipped.no_spec > 0 && t`缺合约规格 ${skipped.no_spec}`,
    skipped.inverse > 0 && t`币本位合约不算金额 ${skipped.inverse}`,
  ].filter(Boolean)
}

export function useCostBasisLabels() {
  const { t } = useLingui()
  return {
    mid: t`到达中价`,
    order_book: t`下单时中价（回放）`,
    before_fill: t`成交前价`,
    last: t`最新价`,
    mark: t`标记价`,
    none: t`手续费`,
    vwap: 'VWAP',
    twap: 'TWAP',
  }
}
