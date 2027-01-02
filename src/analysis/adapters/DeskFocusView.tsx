// SPDX-License-Identifier: AGPL-3.0-only
import { MiniKline } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { useInView } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { FocusStock, FocusTheme } from '../desk-model'
import { cnAmountText } from '../format'
import type { AnalysisEnv } from '../functions'
import { barsUpTo, cardCandles } from '../rps-card'
import { useBoardStock, useRelated } from './board-focus'
import { loadDailyBars } from './RpsHoverCard'
import { cnLabelsFor } from './cn-labels'
import { ThemeIcon } from './ThemeIcon'
import '../../styles/desk.css'

// 「今天看什么」（#3124）：一个题材一块，写涨停几只、为什么、成交多少，下面列出涨停股的日 K。
// 日 K 从供这只票的数据源取，跟悬停小卡是同一份缓存；没有连接提供、没取到就写出来。

type Source = ReturnType<AnalysisEnv['source']>
type Candles = ReturnType<typeof cardCandles>

function useCandles(source: Source, symbol: string, day: string | null): Candles | null | undefined {
  const key = `${source?.id ?? ''} ${symbol} ${day ?? ''}`
  const [loaded, setLoaded] = useState<{ key: string; candles: Candles | null } | null>(null)
  useEffect(() => {
    if (!source) return
    let live = true
    loadDailyBars(source, symbol, day).then(
      (daily) => live && setLoaded({ key, candles: cardCandles(barsUpTo(daily, day)) }),
      () => live && setLoaded({ key, candles: null }),
    )
    return () => {
      live = false
    }
  }, [source, symbol, day, key])
  if (!source) return null
  return loaded?.key === key ? loaded.candles : undefined
}

export function DeskFocusView({
  themes,
  day,
  of,
  source,
  empty,
  picked,
  onTheme,
  onStock,
}: {
  themes: readonly FocusTheme[]
  day: string | null
  /** 这些涨停是哪一天的。 */
  of: string
  source: AnalysisEnv['source']
  empty: ReactNode
  /** 看板选中的题材；没有是空串。 */
  picked: string
  onTheme?: (name: string) => void
  onStock?: (symbol: string) => void
}) {
  const { t } = useLingui()
  if (themes.length === 0) return <p className="kc-lr-empty">{empty}</p>
  const most = Math.max(1, ...themes.map((theme) => theme.amount ?? 0))
  return (
    <div className="kc-df" role="list" aria-label={t`${of} 涨停的题材`}>
      {themes.map((theme) => (
        <article
          key={theme.name}
          role="listitem"
          className="kc-df-card"
          data-picked={picked === theme.name || undefined}
          data-faded={(picked !== '' && picked !== theme.name) || undefined}
        >
          <button
            type="button"
            className="kc-df-pick"
            aria-label={`${theme.name} ${t`涨停 ${theme.count} 只`}`}
            aria-pressed={picked === theme.name}
            disabled={!onTheme}
            onClick={() => onTheme?.(theme.name)}
          />
          <div className="kc-df-head" aria-hidden="true">
            <ThemeIcon name={theme.name} size={22} />
            <b>{theme.name}</b>
            <em>{t`涨停 ${theme.count} 只`}</em>
          </div>
          <p className="kc-df-why" title={theme.why}>
            {theme.why || t`没有涨停原因`}
          </p>
          <div className="kc-df-money">
            <i aria-hidden="true">
              <i style={{ width: `${((theme.amount ?? 0) / most) * 100}%` }} />
            </i>
            <span>{theme.amount === null ? t`成交没取到` : t`成交 ${cnAmountText(theme.amount)}`}</span>
          </div>
          <div className="kc-df-stocks">
            {theme.stocks.map((stock) => (
              <Stock
                key={stock.code}
                stock={stock}
                source={source(stock.code)}
                day={day}
                onStock={(code) => {
                  if (picked !== theme.name) onTheme?.(theme.name)
                  onStock?.(code)
                }}
              />
            ))}
          </div>
        </article>
      ))}
    </div>
  )
}

function Stock({
  stock,
  source,
  day,
  onStock,
}: {
  stock: FocusStock
  source: Source
  day: string | null
  onStock?: (symbol: string) => void
}) {
  const { t, i18n } = useLingui()
  const selected = useBoardStock()
  const related = useRelated()
  const button = useRef<HTMLButtonElement>(null)
  const seen = useInView(button, { once: true })
  const candles = useCandles(seen ? source : null, stock.code, day)
  return (
    <button
      type="button"
      ref={button}
      className="kc-df-stock"
      aria-pressed={selected === null ? undefined : selected === stock.code}
      {...related.mark(stock.code)}
      onClick={() => onStock?.(stock.code)}
    >
      <span className="kc-df-name">
        <b>{stock.name}</b>
        <small>{stock.streak}</small>
      </span>
      {!seen ? null : candles && candles.length > 0 ? (
        <MiniKline candles={candles} volume inline labels={cnLabelsFor(i18n.locale).miniK} />
      ) : (
        <span className="kc-df-none">
          {candles === undefined ? t`正在读取` : source ? t`日 K 没取到` : t`没有连接提供日 K`}
        </span>
      )}
    </button>
  )
}
