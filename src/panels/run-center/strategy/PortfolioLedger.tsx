// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, ZERO, pnlCurrency, type BookInput, type BookLeaf } from '@katanaview/ledger'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { codeOf, pct } from '../../ledger-tables/rebalance-rows'
import { useManyDayCloses } from '../../ledger-tables/use-day-closes'
import { settleKey } from '../../ledger-tables/nav-view'
import { alignedReturns, covariance, portfolioRisk, MIN_RETURNS } from './portfolio-optimizer'
import { Band } from './PortfolioOverview'
import {
  contributionGroups,
  summarizeEntries,
  type readAttribution,
  type periodAttribution,
} from './portfolio-performance'

export type LedgerBook = { leaves: BookLeaf[]; specs: BookInput['specs'] }
type Inputs = LedgerBook & {
  current: ReturnType<typeof readAttribution>
  result: ReturnType<typeof periodAttribution>
}
export function ledgerWindow({ current, result, leaves, specs }: Inputs) {
  const held = leaves.filter((x) => x.held)
  const { from, to, bounded, sections } = result
  const fills = current.trades.filter(
    (x) => x.deletedAt === null && x.kind === 'fill' && (bounded ? x.time > from : x.time >= from) && x.time <= to,
  )
  const currencies = new Map(held.map((x) => [x.instrument, x.currency]))
  for (const x of fills) {
    const spec = specs.get(x.instrument)
    if (spec) currencies.set(x.instrument, pnlCurrency(spec))
  }
  const units = Array.from(new Set([...sections.map((s) => s.unit), ...currencies.values()]))
  return { held, from, to, fills, currencies, units, sections }
}
type Props = ReturnType<typeof ledgerWindow> & {
  unit: string
  pick?: string
  select: (unit: string, symbol?: string) => void
}
const money = (x: string | null) => (x === null ? '—' : dec(x).toFormat(2))
const fmt = (x: number) => x.toLocaleString(undefined, { maximumFractionDigits: 2 })

export function PortfolioLedger({ held, from, to, fills, currencies, units, sections, unit, pick, select }: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [cursor, setCursor] = useState<number>()
  const positions = held.filter((x) => x.currency === unit)
  const trades = fills.filter((x) => currencies.get(x.instrument) === unit)
  const entries = sections.find((s) => s.unit === unit)?.rows ?? []
  const groups = contributionGroups(entries, 'instrument')
  const symbols = Array.from(new Set(positions.map((x) => x.instrument)))
  const history = useManyDayCloses(
    symbols,
    Math.max(from, to - 120 * 86400000),
    to,
    symbols.map((s) => settleKey(to, s)).join('/'),
  )
  const { series, periods } = alignedReturns(
    symbols.map((s) => {
      const h = history.get(s)
      return h?.state === 'ready' ? h.closes : []
    }),
    to,
  )
  const gross = positions.reduce((sum, x) => sum + Math.abs(Number(x.mv)), 0)
  const valued =
    gross > 0 &&
    positions.every(
      (x) => x.mv !== null && x.stoppedAt === null && !x.account.stale && !x.account.mismatch.has(x.instrument),
    )
  const names = Array.from(new Set([...symbols, ...trades.map((x) => x.instrument), ...groups.map((g) => g.key)]))
  const rows = names.map((symbol) => {
    const legs = positions.filter((x) => x.instrument === symbol)
    const deals = trades.filter((x) => x.instrument === symbol)
    const group = groups.find((g) => g.key === symbol)
    const sums = summarizeEntries(unit, group?.items ?? [])
    const value = legs.reduce((n, x) => n + Number(x.mv), 0)
    const weight = valued ? legs.reduce((n, x) => n + Math.abs(Number(x.mv)), 0) / gross : null
    const qty = (side: 'buy' | 'sell') => deals.reduce((n, x) => (x.side === side ? n.plus(x.qty) : n), ZERO).toString()
    return {
      symbol,
      legs,
      deals,
      sums,
      weight,
      value,
      buy: qty('buy'),
      sell: qty('sell'),
      net: group ? group.net : '0',
    }
  })
  const weights = rows.slice(0, symbols.length).map((r) => r.value / gross)
  const risk = valued && periods.length >= MIN_RETURNS ? portfolioRisk(covariance(series), weights, weights) : null
  const focus = pick !== undefined && names.includes(pick) ? pick : undefined
  const toggle = (s: string) => {
    setCursor(undefined)
    select(unit, s === focus ? undefined : s)
  }
  const active = groups.filter((g) => focus === undefined || g.key === focus)
  const events = new Map<number, typeof ZERO>()
  for (const g of active)
    for (const item of g.items)
      if (item.amount !== null) events.set(item.time, (events.get(item.time) ?? ZERO).plus(item.amount))
  let total = ZERO,
    peak = ZERO
  const path: { time: number; delta: number; net: number; dd: number }[] = []
  if (!active.some((g) => g.net === null)) {
    for (const [time, delta] of [...events].sort(([a], [b]) => a - b)) {
      total = total.plus(delta)
      if (total.gt(peak)) peak = total
      path.push({ time, delta: Number(delta), net: Number(total), dd: Number(total.minus(peak)) })
    }
  }
  const index = Math.min(cursor ?? Infinity, path.length - 1)
  const point = path[index]
  const selected = rows.find((r) => r.symbol === focus)
  const label = (sym: string) => {
    if (!sym) return t`账户级`
    const code = codeOf(sym)
    return names.some((other) => other && other !== sym && codeOf(other) === code) ? sym : code
  }
  const legend = [t`总敞口占比`, t`波动贡献占比`]
  const scale = rows.reduce((max, r, i) => Math.max(max, r.weight ?? 0, Math.abs(risk?.shares[i] ?? 0)), 0) || 1
  const colors = ['var(--series-2)', 'var(--series-5)']
  const floor = Math.min(0, ...(risk?.shares ?? []).map((x) => x ?? 0))
  const span = scale - floor
  if (!units.length) return null
  return (
    <section className="kc-p19" aria-label={t`持仓与成交归因`}>
      <div className="kc-p19-controls kc-cost-chips">
        <strong>{t`实际持仓`}</strong>
        {units.length > 1 ? (
          <Segmented
            size="sm"
            label={t`归因币种`}
            options={units.map((u) => [u, u])}
            value={unit}
            onValue={(v) => v && select(v)}
          />
        ) : (
          unit
        )}
        {t`区间成交`} · {selected ? selected.deals.length : trades.length}
        {focus !== undefined && (
          <Button size="sm" onClick={() => select(unit)}>
            {label(focus)} ×
          </Button>
        )}
        <span>
          {risk
            ? t`日波动` + ' ' + pct(risk.volatility) + ' · ' + periods.length + t` 个同步交易日`
            : t`波动贡献需有效持仓估值及至少 20 个同步日收益`}
        </span>
      </div>
      <div className="kc-p19-left">
        {symbols.length > 0 && (
          <>
            <div className="kc-cost-chips kc-portfolio-key">
              {legend.map((l, i) => (
                <strong key={l} style={{ color: colors[i] }}>
                  {l}
                </strong>
              ))}
              <span>{t`市值与合约名义敞口按绝对值计权`}</span>
            </div>
            <div className="kc-portfolio-chart">
              <div className="kc-portfolio-scale">
                {[1, 0.75, 0.5, 0.25, 0].map((v) => (
                  <span key={v}>{pct(floor + span * v)}</span>
                ))}
              </div>
              <div className="kc-portfolio-clusters">
                {symbols.map((s, i) => (
                  <Button
                    key={s}
                    variant="ghost"
                    className="kc-portfolio-column"
                    aria-pressed={focus === s}
                    onClick={() => toggle(s)}
                    title={s + ' · ' + pct(rows[i].weight) + ' / ' + pct(risk?.shares[i] ?? null)}
                  >
                    <span className="kc-portfolio-bars">
                      {[rows[i].weight, risk?.shares[i]].map((v, k) => (
                        <i
                          key={k}
                          style={{
                            height: (Math.abs(v ?? 0) / span) * 100 + '%',
                            position: 'relative',
                            bottom: ((-floor + Math.min(0, v ?? 0)) / span) * 100 + '%',
                            background: (v ?? 0) < 0 ? 'var(--series-4)' : colors[k],
                          }}
                        />
                      ))}
                    </span>
                    <span>{label(s)}</span>
                  </Button>
                ))}
              </div>
            </div>
          </>
        )}
        <div className="kc-exec-scroll">
          <table aria-label={t`持仓与成交分解`}>
            <thead>
              <tr>
                {[
                  t`品种`,
                  t`现仓`,
                  t`权重`,
                  t`波动贡献`,
                  t`浮盈`,
                  t`买入 / 卖出`,
                  t`平仓`,
                  t`费用`,
                  t`其他`,
                  t`入账净额`,
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.symbol} aria-selected={focus === r.symbol}>
                  <td>
                    <Button
                      variant="ghost"
                      size="sm"
                      title={r.symbol}
                      aria-pressed={focus === r.symbol}
                      onClick={() => toggle(r.symbol)}
                    >
                      {label(r.symbol)}
                    </Button>
                  </td>
                  <td>{r.legs.map((x) => x.qty).join(' / ') || '—'}</td>
                  <td data-share="exposure">{pct(r.weight)}</td>
                  <td data-share="risk">{pct(risk?.shares[i] ?? null)}</td>
                  <td>{r.legs.map((x) => money(x.openPnl)).join(' / ') || '—'}</td>
                  <td>
                    {r.buy} / {r.sell}
                  </td>
                  <td>{money(r.sums.gross)}</td>
                  <td>{money(r.sums.fees)}</td>
                  <td>{money(r.sums.other)}</td>
                  <td className={Number(r.net) < 0 ? 'kc-negative' : Number(r.net) > 0 ? 'kc-positive' : ''}>
                    {money(r.net)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {point && (
        <div className="kc-p19-right">
          <Band
            caption={t`累计入账与回撤`}
            unit={fmt}
            index={index}
            move={setCursor}
            top={path.map((x) => Math.max(0, x.net))}
            bottom={path.map((x) => x.dd)}
            up={fmt(point.net)}
            down={fmt(point.dd)}
            reading={formatDateTime(point.time, zone) + ' ' + fmt(point.net)}
          />
          <Band
            caption={t`逐次收支`}
            unit={fmt}
            index={index}
            move={setCursor}
            top={path.map((x) => Math.max(0, x.delta))}
            bottom={path.map((x) => Math.min(0, x.delta))}
            up={fmt(point.delta)}
            down={unit}
            reading={formatDateTime(point.time, zone) + ' ' + fmt(point.delta)}
          />
          <div className="kc-path-axis">
            {formatDateTime(point.time, zone)} · {t`不含出入金和浮盈变动`}
          </div>
        </div>
      )}
      {selected && selected.deals.length > 0 && (
        <div className="kc-exec-scroll kc-p19-controls">
          <table aria-label={t`关联成交`}>
            <thead>
              <tr>
                <th>{t`时间`}</th>
                <th>{t`方向`}</th>
                <th>{t`数量`}</th>
                <th>{t`价格`}</th>
                <th>{t`成交编号`}</th>
              </tr>
            </thead>
            <tbody>
              {selected.deals.map((x) => (
                <tr key={x.id}>
                  <td>{formatDateTime(x.time, zone)}</td>
                  <td>{x.side === 'buy' ? t`买入` : t`卖出`}</td>
                  <td>{x.qty}</td>
                  <td>{x.price}</td>
                  <td>{x.id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
