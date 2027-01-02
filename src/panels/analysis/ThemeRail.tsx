// SPDX-License-Identifier: AGPL-3.0-only
import { IntradaySeries, MiniKline } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ThemeOverview } from '../../analysis/adapters/board-focus'
import { loadCardBars } from '../../analysis/adapters/RpsHoverCard'
import { ThemeIcon } from '../../analysis/adapters/ThemeIcon'
import { cnLabelsFor } from '../../analysis/adapters/cn-labels'
import { themeIndex, THEME_BASE } from '../../analysis/theme-index'
import { openSourceIds } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import { IconButton } from '../../ui/IconButton'
import { usePanelHost } from '../kit/host'
import { moveOf } from './theme-text'

function useThemeIndex(overview: ThemeOverview) {
  const connections = useSelector(usePanelHost().store, (state) => openSourceIds(state.prefs.connections))
  const service = useServiceSources()
  const [result, setResult] = useState<{ overview: ThemeOverview; fit: ReturnType<typeof themeIndex> } | null>(null)
  useEffect(() => {
    let live = true
    const { day, symbols } = overview
    if (!day) return
    const members = symbols.map(async (symbol) => {
      const source = sourceFor(symbol, connections)
      if (!source) return { daily: [], minutes: [] }
      return loadCardBars(source, symbol, day)
    })
    Promise.all(members).then(
      (rows) => live && setResult({ overview, fit: themeIndex(rows, day) }),
      () => live && setResult({ overview, fit: themeIndex([], day) }),
    )
    return () => {
      live = false
    }
  }, [overview, connections, service])
  return result?.overview === overview ? result.fit : null
}

export function ThemeRail({ overview, onClose }: { overview: ThemeOverview; onClose: () => void }) {
  const { t, i18n } = useLingui()
  const { name, day, symbols } = overview
  const fit = useThemeIndex(overview)
  const change = fit?.change ?? null
  const move = moveOf(change)
  const label = t`${name}拟合指数`
  const count = symbols.length
  const basis = t`涨停股等权拟合 · ${count} 只 · 昨收 100`
  return (
    <aside className="kc-stock-rail" aria-label={label}>
      <header className="kc-stock-rail-head">
        <ThemeIcon name={name} />
        <b className="kc-stock-rail-name">{name}</b>
        {change !== null && (
          <>
            <span className="kc-stock-rail-code">{(THEME_BASE * (1 + change / 100)).toFixed(2)}</span>
            <span className={`kc-stock-rail-move is-${move.tone}`}>{move.text}</span>
          </>
        )}
        <IconButton className="kc-board-ctl" label={t`关闭题材走势`} onClick={onClose}>
          <X aria-hidden="true" />
        </IconButton>
      </header>
      <div className="kc-stock-rail-body">
        <section className="kc-stock-rail-part">
          <h3>{basis}</h3>
          {!day || !fit ? (
            <p className="kc-stock-rail-lack">{!day ? t`未取得交易日` : t`正在读取`}</p>
          ) : fit.candles.length ? (
            <div className="kc-stock-rail-k">
              <MiniKline candles={fit.candles} movingAverages volume inline labels={cnLabelsFor(i18n.locale).miniK} />
            </div>
          ) : (
            <p className="kc-stock-rail-lack">{t`成分股日 K 不全`}</p>
          )}
        </section>
        {fit && (
          <section className="kc-stock-rail-part">
            <h3>{t`分时 · ${day}`}</h3>
            {fit.points.length ? (
              <IntradaySeries
                label={label}
                series={[{ key: 'theme', name: label, points: fit.points, format: (value) => moveOf(value).text }]}
                labels={{ empty: t`没有分时`, missing: '—', plotAria: (label, latest) => t`${label}。${latest}` }}
              />
            ) : (
              <p className="kc-stock-rail-lack">{t`成分股分时不全`}</p>
            )}
          </section>
        )}
      </div>
    </aside>
  )
}
