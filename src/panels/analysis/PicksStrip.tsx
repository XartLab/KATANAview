// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { StockLogo } from '../../analysis/adapters/StockLogo'
import { ThemeIcon } from '../../analysis/adapters/ThemeIcon'
import { useSymbolTheme } from '../../analysis/adapters/theme-icon'
import { roomToLimit } from '../../analysis/desk-picks-model'
import { cnAmountText } from '../../analysis/format'
import { beijingDate, minuteCloses } from '../../analysis/rps-card'
import { barPoints, intradayPoints, sealFacts, type SealState } from '../../analysis/stock-rail-model'
import { moveOf } from './theme-text'
import { useBoardDataset } from './use-board-dataset'
import { useBars } from './use-stock-bars'
import type { BoardThemes } from './use-theme-focus'
import '../../styles/picks-strip.css'

// 看板最上面一排「今天盯的」：盘前挑的票，四页都在，写它离涨停多远、封住还是炸开；状态一变那一格亮一下。
// 先后就是挑的先后，不按涨跌重排：位置不动，眼睛才找得到。

/** 一天的分钟数：线只画到现在走到的地方，右边空着的就是还没走的。 */
const DAY_MINUTES = 241

export function PicksStrip({
  symbols,
  themes,
  tradeDate,
  stock,
  onStock,
}: {
  symbols: readonly string[]
  themes: BoardThemes
  tradeDate: string
  /** 正看着的那只。 */
  stock: string | null
  onStock: (symbol: string) => void
}) {
  const { t } = useLingui()
  const pools = themes.tables.pools
  const count = (state: SealState) =>
    symbols.filter((symbol) => {
      const facts = sealFacts(symbol, pools)
      return 'state' in facts && facts.state === state
    }).length
  const sealed = count('sealed')
  const broken = count('broken')
  return (
    <div className="kc-picks" role="group" aria-label={t`今天盯的`} data-testid="desk-picks">
      <p>
        <b>{t`盯 ${symbols.length} 只`}</b>
        {sealed > 0 && <span data-state="sealed">{t`封住 ${sealed}`}</span>}
        {broken > 0 && <span data-state="broken">{t`炸开 ${broken}`}</span>}
      </p>
      <div className="kc-picks-list">
        {symbols.map((symbol) => (
          <Pick
            key={symbol}
            symbol={symbol}
            themes={themes}
            tradeDate={tradeDate}
            on={symbol === stock}
            onStock={onStock}
          />
        ))}
      </div>
    </div>
  )
}

function Pick({
  symbol,
  themes: { day, tables },
  tradeDate,
  on,
  onStock,
}: {
  symbol: string
  themes: BoardThemes
  tradeDate: string
  on: boolean
  onStock: (symbol: string) => void
}) {
  const { t } = useLingui()
  const theme = useSymbolTheme()?.(symbol)
  const minutes = useBoardDataset(
    'cn.intraday',
    useMemo(() => ({ symbol }), [symbol]),
  )
  const refresh =
    minutes.status === 'ready' && (!tradeDate || tradeDate === beijingDate(minutes.asOf)) ? minutes.asOf : undefined
  const bars = useBars(symbol, tradeDate || null, refresh)
  const live = day && minutes.status === 'ready' ? intradayPoints(minutes.rows, symbol, day) : []
  const ready = bars.status === 'ready' ? bars : null
  const points = live.length > 0 ? live : day && ready ? barPoints(ready.minutes, ready.daily, day) : []
  const values = points.flatMap((point) => (point.value === null ? [] : [point.value]))
  const change = values.at(-1) ?? null
  const move = moveOf(change)
  const rows = minutes.status === 'ready' ? minutes.rows.filter((row) => row.symbol === symbol) : []
  const named = [minutes, tables.today, ...tables.pools, tables.previous]
    .flatMap((table) => (table.status === 'ready' ? [table.rows.find((row) => row.symbol === symbol)?.name] : []))
    .find((value) => typeof value === 'string' && value !== '')
  const name = typeof named === 'string' ? named : symbol.slice(0, 6)
  const given = live.length > 0 ? rows.find((row) => typeof row.prevClose === 'number')?.prevClose : undefined
  const prevClose =
    typeof given === 'number'
      ? given
      : day && ready
        ? (minuteCloses(ready.minutes, ready.daily, day).prevClose ?? null)
        : null
  const facts = sealFacts(symbol, tables.pools)
  const state = 'state' in facts ? facts.state : null
  const room = day ? roomToLimit({ symbol, name, prevClose, change }, Date.parse(`${day}T06:00:00Z`)) : null
  const gap = room === null ? null : t`离板 ${room.toFixed(1)}%`

  // 状态变了才亮：第一次拿到不算变。
  const [seen, setSeen] = useState<{ state: SealState | null; turns: number }>({ state, turns: 0 })
  if (state !== null && state !== seen.state)
    setSeen({ state, turns: seen.state === null ? seen.turns : seen.turns + 1 })

  const say =
    state === 'sealed'
      ? 'sealAmount' in facts && facts.sealAmount !== null
        ? t`封住 ${cnAmountText(facts.sealAmount)}`
        : t`封住`
      : state === 'broken'
        ? gap
          ? t`炸开 ${gap}`
          : t`炸开`
        : state === 'limitDown'
          ? t`跌停`
          : gap
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  const y = (value: number) => (high === low ? 50 : ((high - value) / (high - low)) * 100)
  return (
    <button
      type="button"
      className="kc-pick"
      aria-pressed={on}
      data-state={state ?? undefined}
      data-tone={move.tone}
      onClick={() => onStock(symbol)}
    >
      {seen.turns > 0 && <i key={seen.turns} className="kc-pick-flash" aria-hidden="true" />}
      <span className="kc-pick-logo">
        <StockLogo symbol={symbol} size={20}>
          {theme && <ThemeIcon name={theme} size={16} />}
        </StockLogo>
      </span>
      <span className="kc-pick-name">{name}</span>
      <span className="kc-pick-move">{change === null ? '—' : move.text}</span>
      <svg viewBox={`0 0 ${DAY_MINUTES} 100`} preserveAspectRatio="none" aria-hidden="true">
        <line x1={0} x2={DAY_MINUTES} y1={y(0)} y2={y(0)} />
        <polyline points={values.map((value, index) => `${index},${y(value)}`).join(' ')} />
      </svg>
      <span className="kc-pick-say">{say ?? ''}</span>
    </button>
  )
}
