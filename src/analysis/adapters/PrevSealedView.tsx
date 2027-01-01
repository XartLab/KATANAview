// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { CSSProperties, ReactNode } from 'react'
import type { PrevTier } from '../desk-model'
import { formatValue } from '../format'
import { useRelated } from './board-focus'
import { StockLogo } from './StockLogo'
import { ThemeIcon } from './ThemeIcon'
import '../../styles/desk.css'

// 「昨天涨停的」（#3124）：昨天几板一档，一只一块，底色按今天涨跌深浅。接着涨还是砸下来，一眼看完。样子照用户认可的样例。

/** 底色到头对应的涨跌：主板一个涨停。 */
const FULL = 0.1

export function PrevSealedView({
  tiers,
  empty,
  onStock,
}: {
  tiers: readonly PrevTier[]
  empty: ReactNode
  onStock?: (symbol: string) => void
}) {
  const { t } = useLingui()
  const related = useRelated()
  if (tiers.length === 0) return <p className="kc-lr-empty">{empty}</p>
  return (
    <div className="kc-ps">
      {tiers.map((tier) => (
        <section
          key={tier.boards}
          className="kc-ps-tier"
          aria-label={t`昨天 ${tier.boards} 板，${tier.stocks.length} 只`}
        >
          <h4>
            <b>{tier.boards}</b>
            <small>{t`板`}</small>
          </h4>
          <div>
            {related
              .first(tier.stocks, (stock) => stock.code)
              .map((stock) => {
                const change =
                  stock.change === null ? null : formatValue(stock.change, 'percent', { digits: 1, signed: true })
                return (
                  <Button
                    variant="ghost"
                    key={stock.code}
                    {...related.mark(stock.code)}
                    data-tone={change?.tone}
                    title={[stock.name, stock.topic].filter(Boolean).join(' · ')}
                    style={{ '--heat': Math.min(1, Math.abs(stock.change ?? 0) / FULL) } as CSSProperties}
                    onClick={() => onStock?.(stock.code)}
                  >
                    <StockLogo symbol={stock.code}>
                      <ThemeIcon name={stock.topic} size={13} />
                    </StockLogo>
                    <b>{stock.name}</b>
                    <span>{change?.text ?? '—'}</span>
                  </Button>
                )
              })}
          </div>
        </section>
      ))}
    </div>
  )
}
