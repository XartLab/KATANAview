// SPDX-License-Identifier: AGPL-3.0-only
import { useContext, useId, useState, useSyncExternalStore } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useStatusFlash } from '@katana-ui/react'
import { dec, ZERO } from '@katanaview/ledger'
import { engineFresh } from '@katanaview/market/wire/engine'
import { motion, useReducedMotion } from 'motion/react'
import { snappy } from '@katana-ui/react/motion'
import { engine, describeEngine } from '../../connections/service/engine'
import { formatTime, formatHourMinute } from '../../time/format'
import { RollingText } from '../../ui/RollingText'
import type { PanelContext } from '../kit/types'
import { TodayTasksContext, openTodayTask } from '../kit/today-view'
import { sourceName, useToday } from '../ledger-tables/TodayContext'
import { atTime, todayAmount as amount } from '../ledger-tables/today-model'

export function TodayBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const {
    series,
    yesterday,
    labels,
    selected,
    dim,
    host,
    issue,
    fills,
    stories,
    start,
    now,
    data,
    held,
    window,
    story,
    style,
    ambiguous,
  } = useToday(ctx)
  const [currency, choose] = useState('')
  const [hover, setHover] = useState<number | null>(null)
  const state = useSyncExternalStore(engine.subscribe, engine.get, engine.get)
  const tasks = useContext(TodayTasksContext)
  const animate = !useReducedMotion()
  const runs = tasks?.handover.groups.find((g) => g.id === 'runs')
  const active = series.find((s) => s.id === currency) ?? series[0]
  const open = () => host.showPanel('journal')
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
  const x = (time: number) => (1000 * (time - start)) / Math.max(1, now - start)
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
  const times = [...fills, ...stories].map((r) => r.time)
  const moving = (at: number) => {
    const nearest = times.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a), times[0] ?? at)
    setHover(Math.abs(x(nearest) - x(at)) <= 6 ? nearest : at)
  }
  const missing =
    issue ?? (!fills.length ? t`今天还没有成交` : !active ? t`尚无平仓，净盈亏待结算` : t`缺开仓成本或费用币种不一致`)
  const prior = yesterday.find((g) => g.id === active?.id)
  const roll = (n: number, text = amount(n)) => <RollingText animate={animate} text={text} value={n} />
  const winRate = points.length ? (100 * wins) / points.length : 0
  const sum = (rows: readonly { amount: string; currency: string }[], signed = true) => {
    const currencies = new Map<string, typeof ZERO>()
    for (const r of rows) currencies.set(r.currency, (currencies.get(r.currency) ?? ZERO).plus(dec(r.amount)))
    return [...currencies].map(([unit, n]) => (
      <span key={unit} className="kc-today-pnl" data-sign={signed ? n.comparedTo(0) : 0}>
        {' '}
        {roll(n.toNumber(), amount(n.toNumber(), signed))} {unit}
      </span>
    ))
  }
  const unrealized = ambiguous
    ? t`无法拆仓`
    : held.some((l) => l.openPnl === null || l.stoppedAt !== null)
      ? t`缺现价或成本`
      : held.length
        ? sum(held.map((l) => ({ amount: l.openPnl!, currency: l.currency })))
        : t`空仓`
  const fees = sum(
    fills.flatMap((f) => f.fees ?? []),
    false,
  )
  const funding =
    selected && dim === 'strategy'
      ? t`未按策略记账`
      : sum(
          data.funding.filter(
            (f) =>
              window.includes(f.time) &&
              (!selected ||
                (dim === 'instrument' ? f.instrument === selected : f.instrument?.endsWith(`.${selected}`))),
          ),
        )
  const deals = fills.filter((f) => f.time === time)
  const message = stories.find((r) => r.time === time)
  return (
    <section className="kc-today kc-today-summary" style={style}>
      <div className="kc-today-actions">
        {selected && <strong>{labels.get(selected) ?? selected}</strong>}
        {issue || !series.length ? (
          <button onClick={open}>
            {missing} · {t`查看日志`}
          </button>
        ) : (
          series.map((s) => {
            const v = s.net?.toNumber()
            return (
              <button key={s.id} aria-pressed={s === active} onClick={() => (s === active ? open() : choose(s.id))}>
                {sourceName(s.source)} · {s.estimated ? t`估算已平净盈亏` : t`已平净盈亏`}{' '}
                <strong data-sign={Math.sign(v ?? 0)} className="kc-today-value kc-today-pnl">
                  {v === undefined ? missing : roll(v)}
                </strong>{' '}
                {s.currency}
              </button>
            )
          })
        )}
        {!issue && (
          <>
            <button onClick={() => host.showPanel('positions')}>
              {t`未平`} {unrealized}
            </button>
            <button onClick={open}>
              {t`手续费`} {fees.length ? fees : t`无记录`}
            </button>
            <button onClick={() => host.showPanel('accounts')}>
              {t`资金费`} {funding.length ? funding : t`无记录`}
            </button>
            <button onClick={open}>
              {t`成交`} {roll(fills.length, fills.length.toLocaleString())} {t`笔`}
            </button>
            <button onClick={open}>
              {t`胜率`} {points.length ? <>{roll(winRate, winRate.toFixed(1))} %</> : active ? t`缺净额` : t`未平仓`}
            </button>
            <button onClick={open}>
              {t`最大回撤`}{' '}
              {points.length ? (
                <>
                  {roll(-drawdown)} {active.currency}
                </>
              ) : active ? (
                t`缺净额`
              ) : (
                t`未平仓`
              )}
            </button>
            <button onClick={open}>
              {active?.net && prior?.net ? (
                <>
                  {t`较昨日`} {roll(active.net.minus(prior.net).toNumber())} {active.currency}
                </>
              ) : prior ? (
                t`缺可比净额`
              ) : (
                t`昨日无同类平仓`
              )}
            </button>
          </>
        )}
      </div>
      <div className="kc-today-actions">
        <button onClick={current ? () => host.showPanel('runCenter') : connect}>
          {t`全部策略`} · {summary}
          {!current && ` · ${t`检查连接`}`}
        </button>
        {pending.length && tasks ? (
          <button onClick={() => openTodayTask(pending[0], ctx, tasks.openPending, host)}>
            <strong>
              {t`${pending.length} 项待处理 · ${pending[0].text}`} · {pending[0].action}
            </strong>
          </button>
        ) : (
          <strong>{tasks?.ready && tasks.handover.allKnown ? t`没有待办` : t`待办尚未核实`}</strong>
        )}
      </div>
      <div className="kc-today-plot">
        <span className="kc-today-legend">{t`圆点为平仓，短刻度为开仓，橙色为消息`}</span>
        {points.length > 0 &&
          ticks.map((v) => (
            <span className="kc-today-axis kc-today-axis-y" key={v} style={{ top: `${y(v)}%` }}>
              {amount(v)}
            </span>
          ))}
        {[1, 2, 3].map((i) => (
          <span className="kc-today-axis kc-today-axis-x" key={i} style={{ left: `${25 * i}%` }}>
            {formatHourMinute(start + ((now - start) * i) / 4)}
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
            moving(start + ((now - start) * (e.clientX - rect.left)) / rect.width)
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
                initial={animate && flash.flash ? { strokeWidth: 5 } : false}
                animate={{ strokeWidth: selected ? 3 : 2 }}
                transition={animate ? snappy : { duration: 0 }}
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
            <rect key={r.key} x={x(r.time) - 2} width="4" height="9" y="88" fill="var(--signal-orange)" />
          ))}
          {focus && (
            <motion.path
              key={focus.key}
              initial={animate ? { strokeWidth: 5 } : false}
              animate={{ strokeWidth: 2 }}
              transition={animate ? snappy : { duration: 0 }}
              data-story={focus.key}
              d={`M${x(focus.time)} 0V100`}
              stroke="var(--signal-orange)"
            />
          )}
          {hover !== null && <path d={`M${x(time)} 0V100`} stroke="currentColor" />}
        </svg>
        {!points.length && (
          <button className="kc-today-note" onClick={open}>
            {missing} · {t`查看成交`}
          </button>
        )}
      </div>
      <div className="kc-today-actions">
        <span>{formatTime(start)}</span>
        {(hover !== null || focus) && (
          <button onClick={open}>
            {`${formatTime(time)} · ${value === undefined ? missing : amount(value)} ${active?.currency ?? ''}`}
          </button>
        )}
        {deals.map((f) => {
          const close = closeById.get(f.id)
          return (
            <button key={f.id} onClick={open}>
              {f.instrument} · {close ? t`平仓 ${amount(close.change)}` : active?.closes.has(f.id) ? t`平仓` : t`开仓`}{' '}
              · {f.price} × {f.qty}
            </button>
          )
        })}
        {message && <button onClick={() => host.showPanel('news')}>{message.title}</button>}
        <span>{formatTime(now)}</span>
      </div>
    </section>
  )
}
