// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { RunCosts } from './backtest-costs'

/** 算了哪些、按什么算的，没算的照实写；missing 是有没算的。回测报告和启动时记下的凭据用同一种说法。 */
export function useCostText() {
  const { t } = useLingui()
  return (
    { commission, commissionFrom, fixed, slippage, slippageFrom, funding }: RunCosts,
    { ashare = false, fundingShort = false }: { ashare?: boolean; fundingShort?: boolean } = {},
  ): { text: string; missing: boolean } => {
    const fee = ashare
      ? t`手续费按 A 股费率`
      : commissionFrom === 'none'
        ? t`没算手续费`
        : fixed
          ? fixed.mode === 'cash_per_order'
            ? t`每单佣金 ${fixed.amount}`
            : t`每张佣金 ${fixed.amount}`
          : commission === null
            ? t`手续费按脚本里的写法`
            : commissionFrom === 'venue'
              ? t`手续费按 OKX 普通用户吃单费率 ${commission}%`
              : t`手续费每笔成交 ${commission}%`
    const slip = slippage === null ? t`滑点按脚本里的写法` : slippage > 0 ? t`滑点 ${slippage} 跳` : t`没算滑点`
    const paid =
      funding === 'none'
        ? null
        : funding === 'off'
          ? t`没算资金费（关了）`
          : funding === 'engine'
            ? t`没算资金费（Pine 引擎不支持）`
            : funding === 'failed'
              ? t`没算资金费（历史没取到）`
              : fundingShort
                ? t`没算资金费（历史不够长）`
                : t`算了资金费`
    return {
      text: [fee, slip, paid].filter((part) => part !== null).join(' · '),
      missing:
        (!ashare && commissionFrom === 'none') ||
        (slippage === 0 && slippageFrom !== 'user') ||
        (funding !== 'none' && (funding !== 'wanted' || fundingShort)),
    }
  }
}
