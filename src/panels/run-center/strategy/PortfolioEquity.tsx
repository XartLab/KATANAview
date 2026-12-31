// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, parseDec, pnlCurrency, ZERO, type Account, type BookInput } from '@katanaview/ledger'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { EquityCurve, type EquityCurvePoint } from '../../kit/table/EquityCurve'
import { useManyDayCloses } from '../../ledger-tables/use-day-closes'
import { ownerKey } from '../../ledger-tables/attribution'
import { periodAttribution, type readAttribution, summarizeEntries } from './portfolio-performance'
import { replayEquity, replayBreakdown } from './equity-replay'
import { PortfolioContribution } from './PortfolioContribution'

const DAY = 86400000
const pct = (n: string | number | null | undefined) => (n == null ? '—' : (Number(n) * 100).toFixed(3) + '%')
const fmt = (n: number | null | undefined) => (n == null ? '—' : n.toFixed(2))
type Props = {
  account: Account
  current: ReturnType<typeof readAttribution>
  specs: BookInput['specs']
  unit: string
  now: number
  since: number
}
export function PortfolioEquity({ account, current, specs, unit, now, since }: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [range, setRange] = useState<{ from: number; to: number } | null>(null)
  const [focus, setFocus] = useState<string>()
  const [bar, setBar] = useState('M5')
  const reset = account.paper?.lastResetAt ?? account.replay?.start ?? 0
  const until = account.replay?.lastTime ?? now
  const balance = account.venue?.balances
  const cash = balance?.items.find((b) => b.ccy === unit)?.cash
  const initial = unit === account.currency ? (account.paper?.initialCash ?? account.replay?.cash) : null
  const capital = initial ?? cash
  const to = initial == null && balance ? Math.min(until, balance.at) : until
  const trades = useMemo(
    () =>
      current.trades.filter(
        (x) =>
          x.deletedAt === null &&
          x.time >= reset &&
          x.time <= to &&
          specs.has(x.instrument) &&
          pnlCurrency(specs.get(x.instrument)!) === unit,
      ),
    [current, reset, to, specs, unit],
  )
  const symbols = [...new Set(trades.map((r) => r.instrument))]
  const first = trades.reduce((v, r) => Math.min(v, r.time), to)
  const step = bar === 'M5' ? 300000 : DAY
  const start = Math.max(reset, since ? until - (now - since) : 0, first - (step === DAY ? 7 : 1) * DAY)
  const closes = useManyDayCloses(
    symbols,
    start,
    to,
    [bar, Math.floor(start / step), Math.floor(to / step)].join('/'),
    bar === 'M5' ? 'M5' : 'D',
    first,
  )
  const data = useMemo(() => {
    const prices = new Map<string, Map<number, string>>()
    for (const [symbol, h] of closes)
      if (h.state === 'ready') prices.set(symbol, new Map(h.closes.map((b) => [b.settleAt, b.close])))
    const inputs = {
      ...current,
      snapshots: [],
      trades: current.trades.filter((r) => r.time >= reset),
      cashflows: current.cashflows.filter((f) => f.currency === unit && f.time >= reset),
      journal: current.journal.filter((j) => j.pnlCurrency === unit && j.closeTime >= reset),
    }
    const all = periodAttribution(inputs, account.id, reset, to)
    const entries = all.sections.find((s) => s.unit === unit)?.rows ?? []
    const complete =
      prices.size === closes.size &&
      !all.estimates &&
      !trades.some((r) => r.kind === 'opening') &&
      !current.trades.some((r) => r.deletedAt === null && r.time >= reset && r.time <= to && !specs.has(r.instrument))
    const before = [...prices.values()]
      .slice(0, 1)
      .flatMap((m) => [...m.keys()])
      .filter((t) => t < first && t >= start && [...prices.values()].every((m) => m.has(t)))
    const opening = before.length ? Math.max(...before) : Math.max(first - 1, start)
    const points =
      complete && capital && parseDec(capital)
        ? replayEquity({
            account,
            currency: unit,
            capital,
            closing: initial == null,
            trades,
            specs,
            owner: current.owner,
            entries,
            prices,
            from: opening,
            to,
          })
        : []
    return {
      prices,
      points: points.at(-1)?.snapshot.time && points.at(-1)!.snapshot.time >= first ? points : [],
      inputs,
    }
  }, [closes, account, current, unit, reset, trades, to, capital, initial, specs, start, first])
  const { points, prices, inputs } = data
  const controls = (
    <div className="kc-cost-chips">
      <Segmented
        size="sm"
        label={t`回放粒度`}
        options={[
          ['M5', t`5 分钟`],
          ['D', t`日线`],
        ]}
        value={bar}
        onValue={(v) => {
          if (v) {
            setBar(v)
            setRange(null)
            setFocus(undefined)
          }
        }}
      />
      <strong>
        {t`回放权益`} · {unit} · {points.length} {t`个推算快照`}
      </strong>
      {symbols.filter((s) => ![...(prices.get(s)?.keys() ?? [])].some((t) => t >= first && t <= to)).join(' · ')}
      {[...closes.values()].some((x) => x.state === 'ready' && x.archived) && (
        <span>{t`含逐笔归档，仅计算有同步报价的时点`}</span>
      )}
      <span>{initial == null ? t`按期末现金倒推` : t`按初始资金重建`}</span>
    </div>
  )
  if (points.length < 2)
    return (
      <>
        {controls}
        <span>
          {!capital
            ? t`缺少可核对的模拟资金`
            : [...closes.values()].some((h) => h.state === 'pending' && h.reason === 'loading')
              ? t`正在回放历史行情`
              : t`缺少完整成交或同步收盘价，请切换回放粒度`}
        </span>
      </>
    )
  const slice = range ? points.filter((p) => p.snapshot.time >= range.from && p.snapshot.time <= range.to) : points
  const selected = slice.length >= 2 ? slice : points
  const left = selected[0],
    right = selected.at(-1)!
  const from = left.snapshot.time,
    end = right.snapshot.time
  const result = periodAttribution({ ...inputs, snapshots: selected.map((p) => p.snapshot) }, account.id, from, end)
  const { risk, rows } = replayBreakdown(selected, prices)
  const name = (key: string) => (key ? key.slice(9) : t`非策略及未归属收支`)
  const chosen = rows.find((r) => r.key === focus)
  const value = (p: typeof left) => (chosen ? (p.bySource.get(chosen.key) ?? ZERO) : p.adjusted)
  const base = value(points[0])
  let peak = base,
    peakTime = points[0].snapshot.time,
    low = ZERO
  let deepest: { from: number; to: number } | null = null
  const curve: EquityCurvePoint[] = []
  for (const p of points) {
    const time = p.snapshot.time,
      v = value(p)
    if (v.gt(peak)) {
      peak = v
      peakTime = time
    }
    const dd = v.minus(peak)
    if (dd.lt(low)) {
      low = dd
      deepest = { from: peakTime, to: time }
    }
    const gain = v.minus(base)
    curve.push({
      time,
      equity: Number(gain),
      drawdown: Number(dd),
      title: formatDateTime(time, zone) + ' · ' + t`权益` + ' ' + dec(p.snapshot.equity).toFormat(2),
      equityText: gain.toFormat(2),
      drawdownText: dd.toFormat(2),
    })
  }
  const label = chosen ? name(chosen.key) : t`累计净收益`
  const pick = (i: number) => setRange({ from: curve[Math.max(0, i - 1)].time, to: curve[Math.max(1, i)].time })
  const detail = result.sections.find((s) => s.unit === unit)
  const entries =
    detail?.rows.filter(
      (r) => !chosen || (r.owner.kind === 'strategy' && r.owner.name ? ownerKey(r.owner) : '') === chosen.key,
    ) ?? []
  return (
    <section aria-label={t`模拟权益回放`}>
      {controls}
      <StatStrip
        label={t`回放区间`}
        items={[
          { id: 'opening', label: t`期初权益`, value: dec(left.snapshot.equity).toFormat(2) },
          { id: 'closing', label: t`期末权益`, value: dec(right.snapshot.equity).toFormat(2) },
          { id: 'net', label: t`扣除出入金后`, value: result.pnl?.toFormat(2) ?? '—' },
          { id: 'return', label: t`时间加权收益`, value: pct(result.performance.twr) },
          {
            id: 'drawdown',
            label: chosen ? name(chosen.key) + ' · ' + t`全程最大回撤` : t`全程最大回撤`,
            value: low.toFormat(2),
          },
          { id: 'factor', label: t`共同因子占比`, value: pct(risk?.explained) },
          { id: 'gap', label: t`未解释差额`, value: result.residual?.toFormat(2) ?? '—' },
        ]}
      />
      <div className="kc-run-curve">
        <EquityCurve
          title={label + ' · ' + unit}
          name={label}
          label={label}
          axis={(n) => n.toFixed(2)}
          zone={zone}
          points={curve}
          tradingTime
          actions={
            <>
              <Button size="sm" disabled={!deepest} onClick={() => setRange(deepest)}>{t`定位最大回撤`}</Button>
              {range && <Button size="sm" onClick={() => setRange(null)}>{t`恢复全段`}</Button>}
            </>
          }
          select={{
            range,
            label: t`拖选回放区间`,
            onPick: pick,
            onBrush: (a, b) => {
              const inside = curve.filter((p) => p.time >= a && p.time <= b)
              if (inside.length > 1) setRange({ from: inside[0].time, to: inside.at(-1)!.time })
              else if (inside.length) pick(curve.indexOf(inside[0]))
            },
            onClear: () => setRange(null),
          }}
        />
      </div>
      <div className="kc-cost-chips">
        <strong>
          {formatDateTime(from, zone)} – {formatDateTime(end, zone)}
        </strong>
        {t`共同因子取回放品种等权收益，风险按逐期盈亏分解`}
      </div>
      <div className="kc-exec-scroll">
        <table aria-label={t`策略收益与风险分解`}>
          <thead>
            <tr>
              {[t`来源`, t`入账净额`, t`浮盈变动`, t`净收益`, t`波动贡献`, t`共同因子`, t`剩余贡献`, t`尾部损失`].map(
                (k) => (
                  <th key={k}>{k}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-pressed={chosen === r}
                    onClick={() => setFocus(chosen === r ? undefined : r.key)}
                  >
                    {name(r.key)}
                  </Button>
                </td>
                <td>{r.booked.toFormat(2)}</td>
                <td>{r.floating.toFormat(2)}</td>
                <td className={r.net.lt(0) ? 'kc-negative' : 'kc-positive'}>{r.net.toFormat(2)}</td>
                <td>{fmt(r.part?.contribution)}</td>
                <td>{fmt(r.part?.first)}</td>
                <td>{fmt(r.part?.remainder)}</td>
                <td>{fmt(r.part?.loss)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PortfolioContribution
        key={JSON.stringify([from, end, focus])}
        section={summarizeEntries(unit, entries)}
        dimension="strategy"
      />
    </section>
  )
}
