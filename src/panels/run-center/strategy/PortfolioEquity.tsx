// SPDX-License-Identifier: AGPL-3.0-only
import { PortfolioIndexImport } from './PortfolioIndexImport'
import { PortfolioFactors } from './PortfolioFactors'
import { PortfolioJobs } from './PortfolioJobs'
import { PortfolioCalendar } from './PortfolioCalendar'
import { useMemo, useState, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import { dec, parseDec, pnlCurrency, ZERO, type Account, type BookInput } from '@katanaview/ledger'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip } from '../../../ui/StatStrip'
import { EquityCurve, type EquityCurvePoint } from '../../kit/table/EquityCurve'
import { useReplayMarket, pair } from './use-replay-market'
import { combinedReturn, mergeReplay, relativeSeries, benchmarkPath, type ReplayConfig } from './merge-replay'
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
  tools: (from: number, to: number, strategy?: string) => ReactNode
}
export function PortfolioEquity({ account, current, specs, unit, now, since, tools }: Props) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [range, setRange] = useState<{ from: number; to: number } | null>(null)
  const [focus, setFocus] = useState<string>()
  const [bar, setBar] = useState('M5')
  const combined = unit === 'combined'
  const currency = combined ? 'CNY' : unit
  const [config, setConfig] = useState<ReplayConfig>({ rates: new Map(), schedules: [] })

  const [indexMode, setIndexMode] = useState('reset')
  const [showIndex, setShowIndex] = useState(combined)
  const [factorMode, setFactorMode] = useState('markets')
  const reset = account.paper?.lastResetAt ?? account.replay?.start ?? 0
  const until = account.replay?.lastTime ?? now
  const balance = account.venue?.balances
  const initial = currency === account.currency ? (account.paper?.initialCash ?? account.replay?.cash) : null
  const capital = initial ?? balance?.items.find((b) => b.ccy === currency)?.cash
  const otherCash = balance?.items.find((b) => b.ccy === 'USDT')?.cash
  const to = initial == null && balance ? Math.min(until, balance.at) : until
  const trades = useMemo(
    () =>
      current.trades.filter((x) => {
        const spec = specs.get(x.instrument)
        return (
          x.deletedAt === null &&
          x.time >= reset &&
          x.time <= to &&
          spec &&
          (pnlCurrency(spec) === currency || (combined && pnlCurrency(spec) === 'USDT'))
        )
      }),
    [current, reset, to, specs, currency, combined],
  )
  const symbols = [...new Set(trades.map((t) => t.instrument))]
  const first = trades.reduce((v, r) => Math.min(v, r.time), to)
  const step = bar === 'M5' ? 300000 : DAY
  const start = Math.max(reset, since ? until - (now - since) : 0, first - (step === DAY ? 7 : 1) * DAY)
  const { closes, prices, rates, simulated, waiting } = useReplayMarket(
    trades,
    start,
    to,
    first,
    step,
    combined,
    account.source === 'sim',
    config.rates,
  )
  const { points, inputs, used, skipped } = useMemo(() => {
    const inputs = {
      ...current,
      snapshots: [],
      trades: current.trades.filter((r) => r.time >= reset),
      cashflows: current.cashflows.filter((f) => f.currency === currency && f.time >= reset),
      journal: current.journal.filter((j) => j.pnlCurrency === currency && j.closeTime >= reset),
    }
    const complete =
      !waiting &&
      !trades.some((r) => r.kind === 'opening') &&
      !current.trades.some((r) => r.deletedAt === null && r.time >= reset && r.time <= to && !specs.has(r.instrument))
    const before = [...prices.values()]
      .slice(0, 1)
      .flatMap((m) => [...m.keys()])
      .filter((t) => t < first && t >= start && [...prices.values()].every((m) => m.has(t)))
    const opening = before.length ? Math.max(...before) : Math.max(first - 1, start)
    const run = (ccy: string, cash?: string | null) => {
      if (!complete || !cash || !parseDec(cash)) return []
      const all = periodAttribution(
        {
          ...inputs,
          cashflows: current.cashflows.filter((f) => f.currency === ccy && f.time >= reset),
          journal: current.journal.filter((j) => j.pnlCurrency === ccy && j.closeTime >= reset),
        },
        account.id,
        reset,
        to,
      )
      if (all.estimates) return []
      const native = new Map([...prices].filter(([symbol]) => pnlCurrency(specs.get(symbol)!) === ccy))
      return replayEquity({
        account,
        currency: ccy,
        capital: cash,
        closing: initial == null,
        trades: trades.filter((x) => native.has(x.instrument)),
        specs,
        owner: current.owner,
        entries: all.sections.find((s) => s.unit === ccy)?.rows ?? [],
        prices: native,
        from: opening,
        to,
      })
    }
    const local = run(currency, capital)
    const { points, used } = combined
      ? mergeReplay(local, run('USDT', otherCash), rates)
      : { points: local, used: new Map<number, string>() }
    return {
      prices,
      points: (points.at(-1)?.snapshot.time ?? -1) >= first ? points : [],
      inputs,
      used,
      skipped: combined ? local.length - points.length : 0,
    }
  }, [
    prices,
    rates,
    account,
    current,
    currency,
    reset,
    trades,
    to,
    capital,
    otherCash,
    initial,
    specs,
    start,
    first,
    combined,
    waiting,
  ])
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
        {t`回放权益`} · {currency} · {points.length} {t`个推算快照`}
      </strong>
      {combined && (
        <Segmented
          size="sm"
          label={t`风险因子`}
          options={[
            ['markets', t`A 股 + 合约`],
            ['fx', t`A 股 + 汇率`],
          ]}
          value={factorMode}
          onValue={(v) => v && setFactorMode(v)}
        />
      )}
      {!config.schedules.length && (
        <Segmented
          size="sm"
          label={t`基准调权`}
          value={indexMode}
          options={[
            ['reset', t`每日等权`],
            ['hold', t`买入持有`],
          ]}
          onValue={(v) => v && setIndexMode(v)}
        />
      )}
      <Button size="sm" aria-pressed={showIndex} onClick={() => setShowIndex(!showIndex)}>{t`基准对比`}</Button>
      {simulated.length > 0 && (
        <span>
          {t`模拟补点`} · {simulated.join(' / ')}
        </span>
      )}
      {combined && (
        <span>
          {config.rates.size
            ? t`导入汇率`
            : simulated.includes(pair)
              ? t`模拟汇率`
              : rates.size
                ? t`历史汇率`
                : t`缺少汇率`}
        </span>
      )}
      {skipped > 0 && (
        <span>
          {t`缺同步估值或汇率，已跳过`} · {skipped}
        </span>
      )}
      <PortfolioIndexImport
        symbols={symbols}
        config={config}
        setConfig={setConfig}
        reset={() => {
          setRange(null)
          setShowIndex(true)
        }}
      />
      {symbols.filter((s) => ![...(prices.get(s)?.keys() ?? [])].some((t) => t >= first && t <= to)).join(' · ')}
      {!simulated.length && [...closes.values()].some((x) => x.state === 'ready' && x.archived) && (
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
            : waiting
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
  const stocks = new Map([...prices].filter(([s]) => pnlCurrency(specs.get(s)!) === 'CNY'))
  const contracts = new Map([...prices].filter(([s]) => !stocks.has(s)))
  const secondary = factorMode === 'fx' ? new Map([[pair, used]]) : contracts
  const { risk, rows } = replayBreakdown(selected, combined ? stocks : prices, combined ? secondary : undefined)
  const converted = new Map(prices)
  if (combined)
    for (const [symbol, marks] of contracts) {
      converted.set(
        symbol,
        new Map(
          [...marks].flatMap(([time, mark]) =>
            used.has(time) ? [[time, String(Number(mark) * Number(used.get(time)))] as const] : [],
          ),
        ),
      )
    }
  const times = points.map((p) => p.snapshot.time)
  const idx = benchmarkPath(times, converted, config.schedules, indexMode === 'reset')
  const a = times.indexOf(from),
    b = times.indexOf(end)
  const indexReturn =
    idx.values[a] !== null && idx.values[b] !== null ? (1 + idx.values[b]!) / (1 + idx.values[a]!) - 1 : null
  const gains = right.adjusted.minus(left.adjusted)
  const residual = combined ? gains.minus(rows.reduce((sum, r) => sum.plus(r.net), ZERO)) : result.residual
  const twr = combined ? combinedReturn(selected) : result.performance.twr
  const reference = idx.values.map((r) => (r === null ? null : r * Number(points[0].snapshot.equity)))
  const name = (key: string) => (key === 'fx' ? t`汇兑损益` : key ? key.slice(9) : t`非策略及未归属收支`)
  const chosen = rows.find((r) => r.key === focus)
  const value = (p: typeof left) => (chosen ? (p.bySource.get(chosen.key) ?? ZERO) : p.adjusted)
  const base = value(points[0])
  let peak = base,
    peakTime = points[0].snapshot.time,
    low = ZERO
  let deepest: { from: number; to: number } | null = null
  const stats = relativeSeries(selected, idx.values.slice(a, b + 1))
  const longest = { from: 0, to: 0 }
  const curve: EquityCurvePoint[] = []
  for (const p of points) {
    const time = p.snapshot.time,
      v = value(p)
    if (v.lt(peak) && time - peakTime > longest.to - longest.from) {
      longest.from = peakTime
      longest.to = time
    }
    if (v.gte(peak)) {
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
  const active = reference.map((v, i) => (v === null ? null : curve[i].equity - v))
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
          { id: 'net', label: t`扣除出入金后`, value: gains.toFormat(2) },
          { id: 'return', label: t`时间加权收益`, value: pct(twr) },
          {
            id: 'drawdown',
            label: chosen ? name(chosen.key) + ' · ' + t`全程最大回撤` : t`全程最大回撤`,
            value: low.toFormat(2),
          },
          { id: 'factor', label: t`共同因子占比`, value: pct(risk?.explained) },
          { id: 'benchmark', label: t`基准收益`, value: pct(indexReturn) },
          {
            id: 'active',
            label: t`超额收益`,
            value: pct(indexReturn === null || twr === null ? null : Number(twr) - indexReturn),
          },
          { id: 'gap', label: t`未解释差额`, value: residual?.toFormat(2) ?? '—' },
        ]}
      />
      <div className="kc-run-curve">
        <EquityCurve
          title={label + ' · ' + currency}
          references={
            showIndex && !chosen
              ? [
                  { id: 'benchmark', name: t`动态基准`, values: reference, texts: idx.values.map((v) => pct(v)) },
                  { id: 'active', name: t`超额损益`, values: active, texts: active.map(fmt) },
                ]
              : []
          }
          name={label}
          label={label}
          axis={(n) => n.toFixed(2)}
          zone={zone}
          points={curve}
          tradingTime
          actions={
            <>
              <Button size="sm" disabled={!deepest} onClick={() => setRange(deepest)}>{t`定位最大回撤`}</Button>
              {longest.to > longest.from && (
                <Button size="sm" onClick={() => setRange(longest)}>
                  {t`最长水下区间`} · {((longest.to - longest.from) / 3600000).toFixed(1)} h
                </Button>
              )}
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
        {combined
          ? risk?.singular
            ? t`两个因子没有独立波动，请更换参考因子`
            : t`因子方差贡献` + ' · ' + pct(risk?.factorShares[0]) + ' / ' + pct(risk?.factorShares[1])
          : t`共同因子取回放品种等权收益，风险按逐期盈亏分解`}
      </div>
      <div className="kc-exec-scroll">
        <table aria-label={t`策略收益与风险分解`}>
          <thead>
            <tr>
              {[
                t`来源`,
                t`入账净额`,
                t`浮盈变动`,
                t`净收益`,
                t`波动贡献`,
                ...(combined ? [t`A 股因子`, factorMode === 'fx' ? t`汇率因子` : t`合约因子`] : [t`共同因子`]),
                t`剩余贡献`,
                t`尾部损失`,
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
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
                <td>{r.key === 'fx' ? '—' : r.booked.toFormat(2)}</td>
                <td>{r.floating.toFormat(2)}</td>
                <td className={r.net.lt(0) ? 'kc-negative' : 'kc-positive'}>{r.net.toFormat(2)}</td>
                <td>{fmt(r.part?.contribution)}</td>
                <td>{fmt(r.part?.first)}</td>
                {combined && <td>{fmt(r.part?.other)}</td>}
                <td>{fmt(r.part?.remainder)}</td>
                <td>{fmt(r.part?.loss)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {combined && (
        <div className="kc-cost-chips">
          {pair} · {Number(used.get(from)).toFixed(5)} → {Number(used.get(end)).toFixed(5)} ·{' '}
          {t`原币盈亏按期末汇率折算，期初外币权益单列汇兑损益`}
        </div>
      )}
      {tools(from, end, chosen && name(chosen.key))}
      <PortfolioFactors points={selected} currency={currency} focus={chosen?.key} scope={chosen && name(chosen.key)} />
      {stats && (
        <PortfolioCalendar
          stats={stats}
          times={times.slice(a, b + 1)}
          index={idx.values.slice(a, b + 1)}
          pick={setRange}
          pct={pct}
        />
      )}
      {showIndex && (
        <div className="kc-exec-scroll">
          <table aria-label={t`动态基准权重`}>
            <thead>
              <tr>
                <th>{config.schedules.length ? t`导入基准` : t`动态基准权重`}</th>
                <th>{t`期初权重`}</th>
                <th>{t`期末权重`}</th>
              </tr>
            </thead>
            <tbody>
              {symbols.map((s) => (
                <tr key={s}>
                  <td>{s}</td>
                  <td>{pct(idx.values[a] === null ? null : (idx.weights[a].get(s) ?? 0))}</td>
                  <td>{pct(idx.values[b] === null ? null : (idx.weights[b].get(s) ?? 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PortfolioJobs
        key={JSON.stringify([account.id, unit, bar])}
        account={account.name}
        currency={currency}
        selected={selected}
        prices={converted}
        schedules={config.schedules}
      />
      {!combined && (
        <PortfolioContribution
          key={JSON.stringify([from, end, focus])}
          section={summarizeEntries(unit, entries)}
          dimension="strategy"
        />
      )}
    </section>
  )
}
