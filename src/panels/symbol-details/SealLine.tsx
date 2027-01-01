// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { formatCompact } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { formatPrice } from '../kit/symbol/watchlist-model'
import type { Seal } from './symbol-details-model'

// 五档下面那一行（TSP L06、L07）：现价在涨停（跌停）价上时写封死还是没封死，封死时可切换封单量与封单额。
// 盘口断开（live 为 false）时结论是断开前最后一次收到的那本算的，可能早变了：行首标「盘口断开」，不当成现在的（#2168 审查）。

export function SealLine({
  seal,
  by,
  onBy,
  precision,
  live,
}: {
  seal: Seal
  by: 'qty' | 'amount'
  onBy: (next: 'qty' | 'amount') => void
  precision: number
  live: boolean
}) {
  const { t } = useLingui()
  if (seal.state === 'none')
    return (
      <p className="kc-sd-empty" data-testid="sd-seal" data-seal="none">
        {live ? t`没在涨停或跌停价上` : t`盘口没在实时推送，下面的数是最后一次收到的`}
      </p>
    )
  const board = seal.side === 'up' ? t`涨停` : t`跌停`
  const stale = live ? {} : { 'data-stale': true }
  const staleTag = live ? null : (
    <span className="kc-sd-tag" title={t`盘口没在实时推送，这是用断开前最后收到的盘口算的，现在可能已经变了`}>
      {t`盘口断开`}
    </span>
  )
  if (seal.state === 'unknown')
    return (
      <p className="kc-sd-empty" data-testid="sd-seal" data-seal="unknown" {...stale}>
        {staleTag}
        {t`现价在${board}价上，盘口里没看到封单：不下结论`}
      </p>
    )
  if (seal.state === 'open') {
    const qty = formatCompact(seal.qty, 'base')
    return (
      <p className="kc-sd-empty is-warn" data-testid="sd-seal" data-seal="open" {...stale}>
        {staleTag}
        {t`${board}但没封死：${board}价上还有 ${qty} 挂单没清`}
      </p>
    )
  }
  const price = formatPrice(seal.price, precision)
  return (
    <p className="kc-sd-empty" data-testid="sd-seal" data-seal="sealed" {...stale}>
      {staleTag}
      <b>{t`${board}封死`}</b>
      <Button
        variant="ghost"
        size="sm"
        className="kc-sd-toggle"
        onClick={() => onBy(by === 'qty' ? 'amount' : 'qty')}
        title={t`切换封单量与封单额`}
      >
        {by === 'qty' ? t`封单量` : t`封单额`}
      </Button>
      <span data-testid="sd-seal-value">
        {by === 'qty' ? formatCompact(seal.qty, 'base') : formatCompact(seal.amount, 'base')}
      </span>
      <span>@{price}</span>
    </p>
  )
}
