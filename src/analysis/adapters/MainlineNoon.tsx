// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { cnAmountText } from '../format'
import type { ReplayStock } from '../ladder-replay-model'
import { noonLists } from '../mainline-model'
import { StockMark } from './ThemeIcon'

/** 午休：下半天还空着的那半边，放下午先看哪几只。 */
export function MainlineNoon({
  stocks,
  left,
  right,
  onPick,
}: {
  stocks: readonly ReplayStock[]
  left: number
  right: number
  onPick: (code: string) => void
}) {
  const { t } = useLingui()
  const { broken, thin } = noonLists(stocks)
  const list = (title: string, rows: readonly ReplayStock[], value: (stock: ReplayStock) => string) =>
    rows.length > 0 && (
      <div>
        <h4>{title}</h4>
        {rows.map((stock) => (
          <button key={stock.code} type="button" onClick={() => onPick(stock.code)}>
            <StockMark symbol={stock.code} size={18} theme={stock.topics[0]} />
            <b>{stock.name}</b>
            <span>{value(stock)}</span>
          </button>
        ))}
      </div>
    )
  if (broken.length + thin.length === 0) return null
  return (
    <section className="kc-ml-noon" style={{ left, right }} aria-label={t`下午先看`} data-testid="mainline-noon">
      <h3>{t`下午先看`}</h3>
      {list(t`炸开没回封`, broken, (stock) =>
        stock.change === null ? '—' : `${stock.change > 0 ? '+' : ''}${(stock.change * 100).toFixed(2)}%`,
      )}
      {list(t`封单最薄`, thin, (stock) => cnAmountText(stock.sealAmount!))}
    </section>
  )
}
