// SPDX-License-Identifier: AGPL-3.0-only
import { useContext, useId, useState, useSyncExternalStore } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useStatusFlash } from '@katana-ui/react'
import { dec, ZERO, type Dec } from '@katanaview/ledger'
import { engineFresh } from '@katanaview/market/wire/engine'
import { motion } from 'motion/react'
import { snappy } from '@katana-ui/react/motion'
import { engine, describeEngine } from '../../connections/service/engine'
import type { AccountRiskView } from '../../execution/risk'
import { formatTime, formatHourMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { RollingText } from '../../ui/RollingText'
import { Button } from '../../ui/Button'
import type { PanelContext } from '../kit/types'
import { TodayTasksContext, openJournal, openTodayTask } from '../kit/today-view'
import { sourceName, useToday } from '../ledger-tables/use-today'
import { atTime, todayAmount as amount } from '../ledger-tables/today-model'

export function TodayBody({ ctx }: { ctx: PanelContext }) {
  useDisplayZone()
  const { t } = useLingui()
  const { data, views, series, yesterday, labels, selected, dim, host, issue, stories, start, now, story, style } =
    useToday(ctx)
  const [currency, choose] = useState('')
  const [hover, setHover] = useState<number | null>(null)
  const state = useSyncExternalStore(engine.subscribe, engine.get, engine.get)
  const tasks = useContext(TodayTasksContext)
  const runs = tasks?.handover.groups.find((g) => g.id === 'runs')
  const active = series.find((s) => s.id === currency) ?? series[0]
  const fills = active?.fills ?? []
  const held = active?.held ?? []
  const open = () => openJournal(host, 'trips')
  const openFills = () => openJournal(host, 'executions')
  const closeById = new Map(active?.net ? active.points.map((p) => [p.id, p]) : [])
  const connect = () => ctx.openDialog({ type: 'connections' })
  const offline =
    tasks?.connected === false ||
    state.code === 'disconnected' ||
    (state.view?.link === 'connecting' && !!state.view.snapshot)
  const absent = state.code === 'unavailable' || state.view?.link === 'off'
  const current = !offline && state.view?.snapshot && engineFresh(state.view, now)
  const summary = offline
    ? t`服务断线，策略状态未知`
    : absent
      ? t`引擎未接，策略状态未知`
      : !current
        ? describeEngine(state, now).detail
        : (runs?.rows[0]?.text ?? runs?.unknown ?? (tasks?.ready ? t`没有运行中的策略` : t`正在读取策略状态`))
  const pending = tasks?.items.filter((r) => !r.recovered) ?? []
  const points = active?.net ? active.points : []
  const focus = stories.find((r) => r.key === story)
  const flash = useStatusFlash(`${dim}|${selected}|${focus?.key ?? ''}`)
  const gradient = useId()
  // 横轴从今天第一笔成交画起（前面留一点空），不从零点：不然有交易的那段全挤在最右边
  const first = fills[0]?.time
  const from =
    first === undefined
      ? start
      : Math.max(start, Math.min(first, focus?.time ?? first) - Math.max(60_000, (now - first) / 25))
  const x = (time: number) => (1000 * (time - from)) / Math.max(1, now - from)
  // 比第一笔还早的消息贴在左边缘；点那条消息，横轴会往前展开到它
  const told = stories.filter((r) => r.time >= from)
  // 一张委托会撮合成几十笔碎成交：笔数按委托算，读数也按委托合并
  const orderOf = (f: (typeof fills)[number]) => (f.orderId ? `${f.accountId}|${f.orderId}` : f.id)
  const orderCount = new Set(fills.map(orderOf)).size
  let low = 0,
    high = 0,
    drawdown = 0,
    wins = 0
  for (const p of points) {
    high = Math.max(high, p.value)
    low = Math.min(low, p.value)
    drawdown = Math.max(drawdown, high - p.value)
    if (p.change > 0) wins++
  }
  const y = (v: number) => (high === low ? 46 : 82 - (72 * (v - low)) / (high - low))
  const ticks = [...new Set([high, high / 2, 0, low / 2, low])].filter(
    (v) => v === 0 || (Math.abs(y(v) - y(0)) >= 18 && (v === high || v === low || Math.abs(y(v) - y(v * 2)) >= 18)),
  )
  const time = hover ?? focus?.time ?? now
  const value = atTime(points, time)?.value ?? (points.length ? 0 : undefined)
  let plot = '',
    baseline = '',
    previous = 0,
    left = 0
  for (const p of points) {
    const right = x(p.time)
    if (previous === 0) baseline += `M${left} ${y(0)}H${right}`
    plot += `${previous === 0 ? `M${right} ${y(0)}` : `H${right}`}V${y(p.value)}`
    previous = p.value
    left = right
  }
  if (previous === 0) baseline += `M${left} ${y(0)}H1000`
  else plot += 'H1000'
  const times = [...fills, ...told].map((r) => r.time)
  const moving = (at: number) => {
    const nearest = times.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a), times[0] ?? at)
    setHover(Math.abs(x(nearest) - x(at)) <= 6 ? nearest : at)
  }
  const missing =
    issue ??
    (!fills.length
      ? t`今天还没有成交`
      : !active?.closes.size
        ? t`尚无平仓，净盈亏待结算`
        : t`缺开仓成本或费用币种不一致`)
  const prior = yesterday.find((g) => g.id === active?.id)
  const roll = (n: number, text = amount(n)) => <RollingText animate text={text} value={n} />
  const winRate = points.length ? (100 * wins) / points.length : 0
  const money = (n: Dec | null | undefined, signed = true) =>
    n && active ? (
      <span className="kc-today-pnl" data-sign={signed ? n.comparedTo(0) : 0}>
        {sourceName(active.source)} · {roll(n.toNumber(), amount(n.toNumber(), signed))} {active.currency}
      </span>
    ) : (
      t`无记录`
    )
  const unrealized = active?.ambiguous
    ? t`无法拆仓`
    : held.some((l) => l.openPnl === null || l.stoppedAt !== null)
      ? t`缺现价或成本`
      : held.length
        ? money(held.reduce((total, l) => total.plus(l.openPnl!), ZERO))
        : t`空仓`
  const hit = new Map<string, typeof fills>()
  for (const f of fills) if (f.time === time) hit.set(orderOf(f), [...(hit.get(orderOf(f)) ?? []), f])
  const deals = [...hit.values()].map((parts) => {
    const qty = parts.reduce((sum, f) => sum.plus(f.qty), ZERO)
    const value = parts.reduce((sum, f) => sum.plus(dec(f.price).times(f.qty)), ZERO)
    const changes = parts.flatMap((f) => closeById.get(f.id)?.change ?? [])
    return {
      ...parts[0]!,
      qty: qty.toFixed(),
      // 均价照成交价的小数位写
      price: qty.isZero()
        ? parts[0]!.price
        : value.div(qty).toFixed(Math.max(...parts.map((f) => (f.price.split('.')[1] ?? '').length))),
      closed: parts.some((f) => active?.closes.has(f.id)),
      change: changes.length ? changes.reduce((sum, n) => sum + n, 0) : null,
    }
  })
  const message = stories.find((r) => r.time === time)
  const accountNames = new Map(data.accounts.map((a) => [a.id, a.name]))
  const missingLabel = (code: AccountRiskView['evaluation']['today']['missing'][number]) => {
    switch (code) {
      case 'noEquity':
        return t`缺实时权益`
      case 'noBaseline':
        return t`缺今日起点权益`
      case 'lateBaseline':
        return t`今日起点晚于 0 点`
      case 'staleEquity':
        return t`权益读数已过期`
      case 'transfersUnsynced':
        return t`转账未同步`
      case 'fundingUnsynced':
        return t`资金费未同步`
      case 'equityCurrencyMismatch':
        return t`权益币种无法换算`
      case 'unconvertedTransfer':
        return t`有未换算的出入金`
      case 'missingPrices':
        return t`有仓位缺行情`
      case 'otherCurrency':
        return t`有其他币种未换算`
    }
  }
  const equityRows =
    !selected && !issue
      ? [...views.values()].map((view) => ({
          accountId: view.accountId,
          name: accountNames.get(view.accountId) ?? view.accountId,
          today: view.evaluation.today,
        }))
      : []
  return (
    <section className="kc-today kc-today-summary" style={style}>
      <div className="kc-today-actions kc-today-hero">
        {selected && <strong>{labels.get(selected) ?? selected}</strong>}
        {equityRows.map(({ accountId, name, today }) => {
          const pnlNum = dec(today.pnl).toNumber()
          const ccy = today.currency
          const since =
            today.baselineTime !== null && !today.baselineFromMidnight ? formatHourMinute(today.baselineTime) : null
          const otherDec = dec(today.other)
          const otherText = !otherDec.isZero() ? amount(otherDec.toNumber()) : null
          const missingText =
            today.basis === 'fallback' && today.missing.length > 0 ? today.missing.map(missingLabel).join(t`；`) : null
          return (
            <Button
              variant="ghost"
              className="h-auto"
              key={`equity:${accountId}`}
              onClick={() => host.showPanel('riskManager')}
            >
              {name} · {t`今日盈亏`}{' '}
              <strong data-sign={Math.sign(pnlNum)} className="kc-today-value kc-today-pnl">
                {roll(pnlNum)}
              </strong>{' '}
              {ccy}
              {since && <> · {t`从 ${since} 算起`}</>}
              {otherText && <> · {t`其他 ${otherText} ${ccy}`}</>}
              {missingText && <> · {missingText}</>}
            </Button>
          )
        })}
        {issue || !series.length ? (
          <Button variant="ghost" className="h-auto" onClick={open}>
            {missing} · {t`查看日志`}
          </Button>
        ) : (
          series.map((s) => {
            const v = s.net?.toNumber()
            return (
              <Button
                variant="ghost"
                className="h-auto"
                key={s.id}
                aria-pressed={s === active}
                onClick={() => (s === active ? open() : choose(s.id))}
              >
                {sourceName(s.source)} · {s.estimated ? t`估算已平净盈亏` : t`已平净盈亏`}{' '}
                <strong data-sign={Math.sign(v ?? 0)} className="kc-today-value kc-today-pnl">
                  {v === undefined ? (s.closes.size ? t`缺开仓成本或费用币种不一致` : t`未平仓`) : roll(v)}
                </strong>{' '}
                {s.currency}
              </Button>
            )
          })
        )}
      </div>
      <div className="kc-today-actions kc-today-facts">
        {!issue && (
          <>
            <Button variant="ghost" className="h-auto" onClick={() => host.showPanel('positions')}>
              {t`未平`} {unrealized}
            </Button>
            <Button variant="ghost" className="h-auto" onClick={open}>
              {t`手续费`} {money(active?.fees, false)}
            </Button>
            <Button variant="ghost" className="h-auto" onClick={() => host.showPanel('accounts')}>
              {t`资金费`} {selected && dim === 'strategy' ? t`未按策略记账` : money(active?.funding)}
            </Button>
            <Button variant="ghost" className="h-auto" onClick={openFills}>
              {t`成交`} {roll(orderCount, orderCount.toLocaleString())} {t`笔委托`}
            </Button>
            <Button variant="ghost" className="h-auto" onClick={open}>
              {t`胜率`}{' '}
              {points.length ? <>{roll(winRate, winRate.toFixed(1))} %</> : active?.closes.size ? t`缺净额` : t`未平仓`}
            </Button>
            <Button variant="ghost" className="h-auto" onClick={open}>
              {t`最大回撤`}{' '}
              {points.length ? (
                <>
                  {roll(-drawdown)} {active.currency}
                </>
              ) : active?.closes.size ? (
                t`缺净额`
              ) : (
                t`未平仓`
              )}
            </Button>
            <Button variant="ghost" className="h-auto" onClick={open}>
              {active?.net && prior?.net ? (
                <>
                  {t`较昨日`} {roll(active.net.minus(prior.net).toNumber())} {active.currency}
                </>
              ) : prior ? (
                t`缺可比净额`
              ) : (
                t`昨日无同类平仓`
              )}
            </Button>
          </>
        )}
      </div>
      <div className="kc-today-actions">
        <Button variant="ghost" className="h-auto" onClick={current ? () => host.showPanel('runCenter') : connect}>
          {t`全部策略`} · {summary}
          {!current && ` · ${t`检查连接`}`}
        </Button>
        {pending.length && tasks ? (
          <Button
            variant="ghost"
            className="h-auto"
            onClick={() => openTodayTask(pending[0], ctx, tasks.openPending, host)}
          >
            <strong>
              {t`${pending.length} 项待处理 · ${pending[0].text}`} · {pending[0].action}
            </strong>
          </Button>
        ) : (
          <strong>{tasks?.ready && tasks.handover.allKnown ? t`没有待办` : t`待办尚未核实`}</strong>
        )}
      </div>
      <div className="kc-today-plot">
        {points.length > 0 &&
          ticks.map((v) => (
            <span className="kc-today-axis kc-today-axis-y" key={v} style={{ top: `${y(v)}%` }}>
              {amount(v)}
            </span>
          ))}
        {[1, 2, 3].map((i) => (
          <span className="kc-today-axis kc-today-axis-x" key={i} style={{ left: `${25 * i}%` }}>
            {(now - from < 20 * 60_000 ? formatTime : formatHourMinute)(from + ((now - from) * i) / 4)}
          </span>
        ))}
        <svg
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={t`今日已平净盈亏、成交和消息`}
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            moving(from + ((now - from) * (e.clientX - rect.left)) / rect.width)
          }}
        >
          <defs>
            <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
              <stop offset={y(0) / 100} stopColor="var(--pnl-up)" />
              <stop offset={y(0) / 100} stopColor="var(--pnl-down)" />
            </linearGradient>
          </defs>
          {ticks.map((v) => (
            <path
              key={v}
              d={`M0 ${y(v)}H1000`}
              stroke={v === 0 ? 'var(--ink-300)' : 'var(--line-100)'}
              strokeDasharray={v === 0 ? '4 3' : undefined}
            />
          ))}
          {!!points.length && (
            <>
              <path d={baseline} stroke="var(--ink-300)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
              <motion.path
                key={flash.key}
                initial={flash.flash ? { strokeWidth: 5 } : false}
                animate={{ strokeWidth: selected ? 3 : 2 }}
                transition={snappy}
                d={plot}
                fill="none"
                stroke={`url(#${gradient})`}
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
          {fills.map((f) => {
            const close = closeById.get(f.id)
            const h = y(close?.value ?? atTime(points, f.time)?.value ?? 0)
            return active?.closes.has(f.id) ? (
              <circle
                key={f.id}
                cx={x(f.time)}
                cy={h}
                r="3"
                fill={!close?.change ? 'var(--ink-100)' : close.change > 0 ? 'var(--pnl-up)' : 'var(--pnl-down)'}
                stroke="var(--kc-surface)"
              />
            ) : (
              <path key={f.id} d={`M${x(f.time)} ${h - 4}v8`} stroke="var(--ink-100)" />
            )
          })}
          {stories.map((r) => (
            <rect key={r.key} x={Math.max(0, x(r.time) - 2)} width="4" height="9" y="88" fill="var(--signal-orange)" />
          ))}
          {focus && (
            <motion.path
              key={focus.key}
              initial={{ strokeWidth: 5 }}
              animate={{ strokeWidth: 2 }}
              transition={snappy}
              data-story={focus.key}
              d={`M${x(focus.time)} 0V100`}
              stroke="var(--signal-orange)"
            />
          )}
          {hover !== null && <path d={`M${x(time)} 0V100`} stroke="currentColor" />}
        </svg>
        {!points.length && (
          <Button variant="ghost" className="h-auto kc-today-note" onClick={open}>
            {missing} · {t`查看成交`}
          </Button>
        )}
      </div>
      <div className="kc-today-actions">
        <span>{formatTime(from)}</span>
        {hover === null && !focus && <span className="kc-today-legend">{t`圆点为平仓，短刻度为开仓，橙色为消息`}</span>}
        {(hover !== null || focus) && (
          <Button variant="ghost" className="h-auto" onClick={open}>
            {`${formatTime(time)} · ${value === undefined ? missing : amount(value)} ${active?.currency ?? ''}`}
          </Button>
        )}
        {deals.map((f) => {
          return (
            <Button variant="ghost" className="h-auto" key={f.id} onClick={open}>
              {f.instrument} · {f.change !== null ? t`平仓 ${amount(f.change)}` : f.closed ? t`平仓` : t`开仓`} ·{' '}
              {f.price} × {f.qty}
            </Button>
          )
        })}
        {message && (
          <Button variant="ghost" className="h-auto" onClick={() => host.showPanel('news')}>
            {message.title}
          </Button>
        )}
        <span>{formatTime(now)}</span>
      </div>
    </section>
  )
}
