// SPDX-License-Identifier: AGPL-3.0-only
import { formatCompact } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { formatPrice } from '../kit/watchlist-model'
import type { Seal } from './symbol-details-model'

// 五档下面那一行（TSP L06、L07）：现价在涨停（跌停）价上时写封死还是没封死，封死时可切换封单量与封单额。
// 口径在市场包 cn-seal.ts（#2768）：对面在板价上还有挂单、或板价上本方没有量，都是没封死。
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
  if (seal.status === 'none')
    return (
      <p className="kc-sd-empty" data-testid="sd-seal" data-seal="none">
        {live ? t`没在涨停或跌停价上` : t`盘口没在实时推送，下面的数是最后一次收到的`}
      </p>
    )
  if (seal.status === 'pending')
    return (
      <p className="kc-sd-empty" data-testid="sd-seal" data-seal="pending">
        {t`盘口还没取到，不下结论`}
      </p>
    )
  const board = seal.side === 'up' ? t`涨停` : t`跌停`
  const stale = live ? {} : { 'data-stale': true }
  const staleTag = live ? null : (
    <span className="kc-sd-tag" title={t`盘口没在实时推送：这是断开前最后一次收到的盘口算的，现在可能已经变了`}>
      {t`盘口断开`}
    </span>
  )
  if (seal.status === 'fake') {
    const qty = formatCompact(seal.against, 'base')
    return (
      <p className="kc-sd-empty is-warn" data-testid="sd-seal" data-seal="fake" {...stale}>
        {staleTag}
        {seal.against > 0
          ? t`${board}但没封死：${board}价上还有 ${qty} 挂单没清`
          : t`${board}但没封死：${board}价上没有封单`}
      </p>
    )
  }
  const price = formatPrice(seal.price, precision)
  return (
    <p className="kc-sd-empty" data-testid="sd-seal" data-seal="real" {...stale}>
      {staleTag}
      <b>{t`${board}封死`}</b>
      <button
        type="button"
        className="kc-sd-toggle"
        onClick={() => onBy(by === 'qty' ? 'amount' : 'qty')}
        title={t`切换封单量与封单额`}
      >
        {by === 'qty' ? t`封单量` : t`封单额`}
      </button>
      <span data-testid="sd-seal-value">
        {by === 'qty' ? formatCompact(seal.qty, 'base') : formatCompact(seal.amount, 'base')}
      </span>
      <span>@{price}</span>
    </p>
  )
}
