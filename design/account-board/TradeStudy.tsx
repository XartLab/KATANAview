// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@katana-ui/react'
import { ReplayTransport } from '@katana-ui/react/blocks'
import { createChart, type ChartApi, type TradeLink } from '@katanaview/chart'
import { chartOptions } from '../../src/panels/chart/LiveChart'
import { token } from '../../src/panels/chart/appearance/css-token'
import { strategyMarkers } from '../../src/panels/chart/indicators/strategy-overlay'
import { drawHoldingStrip } from '../../src/panels/chart/indicators/holding-strip'
import { loadTradeStudy } from './trade-study'
import './trade-study.css'

type Sample = Awaited<ReturnType<typeof loadTradeStudy>>
const clock = (time: number) => new Date(time).toISOString().slice(11, 16)
const money = (value: number) => (value > 0 ? '+' : '') + value.toFixed(2)
const listeners = new Set<() => void>()
let sample: Sample | null = null
let current = -1
let error = ''
let loading = false
let version = 0
function notify() {
  version++
  for (const update of listeners) update()
}
function pick(index: number) {
  current = index
  notify()
}
function subscribe(update: () => void) {
  listeners.add(update)
  return () => listeners.delete(update)
}
async function request() {
  if (loading || sample) return
  loading = true
  error = ''
  notify()
  try {
    sample = await loadTradeStudy()
    // 首次比较选一笔有完整开平过程的交易。所有画板只读同一份结果。
    let duration = -1
    sample.result.trades.forEach((trade, i) => {
      if (
        trade.exitBar !== null &&
        (current < 0 || (trade.entryBar >= 10 && trade.exitBar - trade.entryBar >= duration))
      ) {
        current = i
        duration = trade.entryBar < 10 ? -1 : trade.exitBar - trade.entryBar
      }
    })
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  } finally {
    loading = false
    notify()
  }
}
export function TradeStudy({ id }: { id: string }) {
  useSyncExternalStore(subscribe, () => version)
  useEffect(() => {
    void request()
  }, [])
  if (!sample)
    return (
      <div className="study-wait">
        {error || t`正在读取 OKX 分钟行情…`}
        {error && (
          <Button size="sm" onClick={() => void request()}>
            {t`重试`}
          </Button>
        )}
      </div>
    )
  return <Study id={id} data={sample} index={current} />
}

function Study({ id, data: { bars, result }, index }: { id: string; data: Sample; index: number }) {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ChartApi | null>(null)
  const replay = id === 'study-replay'
  const links = id === 'study-links'
  const holding = id === 'study-hold'
  const trades = result.trades
  const selected = trades[index]
  const [frame, setFrame] = useState<{ index: number; bar: number } | null>(null)
  const [running, setRunning] = useState(false)
  const [speed, setSpeed] = useState(1)
  const replaying = replay && frame?.index === index && selected
  const start = selected ? Math.max(0, selected.entryBar - 2) : 0
  const end = selected?.exitBar ?? bars.length - 1
  const bar = replaying ? frame.bar : bars.length - 1
  const move = (step: number, play = false) => {
    setRunning(play)
    setFrame({ index, bar: Math.min(end, Math.max(start, step)) })
  }
  useEffect(() => {
    if (!replaying || !running || bar >= end) return
    const timer = window.setTimeout(() => setFrame({ index, bar: bar + 1 }), 1000 / speed)
    return () => window.clearTimeout(timer)
  }, [index, replaying, running, bar, end, speed])

  useEffect(() => {
    const api = createChart(host.current!, {
      ...chartOptions({ showVolume: false }, null, false, 'BTCUSDT.P'),
      precision: 1,
      volume: { visible: false },
      timeZone: 'utc',
      highLow: 'off',
      maxima: 'off',
      lastPrice: { line: false, label: 'off', momentum: false, pulse: false },
    })
    chart.current = api
    return () => {
      api.remove()
      chart.current = null
    }
  }, [])
  useEffect(() => {
    if (replaying || holding) return
    return chart.current!.subscribeClick(({ index: barIndex }) => {
      if (barIndex === null) return
      const n = trades.findIndex(
        (trade) => trade.entryBar <= barIndex && (trade.exitBar === null || barIndex <= trade.exitBar),
      )
      if (n < 0) return
      pick(n)
      if (replay) {
        setFrame({ index: n, bar: Math.max(0, trades[n].entryBar - 2) })
        setRunning(true)
      }
    })
  }, [trades, replaying, replay, holding])
  useEffect(() => {
    const api = chart.current!
    api.mainSeries().setData(replaying ? bars.slice(0, bar + 1) : bars)
    const count = replaying ? Math.max(20, end - start + 10) : Math.min(52, bars.length)
    const focus = selected ? Math.round((selected.entryBar + end) / 2) : bars.length - 1
    const to = replaying ? Math.max(count - 1, end + 2) : Math.min(bars.length + 1, Math.max(count, focus + count / 2))
    api.setVisibleLogicalRange({ from: Math.max(-1, to - count), to })
    if (id === 'study-original') {
      api.setSeriesMarkers(
        strategyMarkers(
          'tsmom',
          { title: t`时间序列动量`, strategy: { signals: ['Long'] } },
          result,
          { buy: token('--pnl-up', '#5bd36b'), sell: token('--pnl-down', '#ff5a5a') },
          { buy: t`买`, sell: t`卖`, exit: t`平仓` },
        ),
      )
      return
    }
    if (holding) return drawHoldingStrip(api, trades, index, pick)
    const lines: TradeLink[] = []
    if (links || replaying) {
      trades.forEach((trade, i) => {
        if (trade.exitPrice === null || trade.exitTime === null || (replaying && (i !== index || bar < end))) return
        lines.push({
          id: String(trade.id),
          fromTime: trade.entryTime,
          fromPrice: trade.entryPrice,
          toTime: trade.exitTime,
          toPrice: trade.exitPrice,
          profit: trade.pnl >= 0,
          ...(i === index
            ? {
                focus: {
                  title: trade.side === 'long' ? t`多` : t`空`,
                  body: money(trade.pnl) + ' USDT',
                  exit: trade.side === 'long' ? ('sell' as const) : ('buy' as const),
                },
              }
            : {}),
        })
      })
    }
    api.setTradeLinks(lines)
    api.setSeriesMarkers(
      replaying && bar >= selected.entryBar && bar < end
        ? [
            {
              id: 'current',
              time: selected.entryTime,
              position: 'belowBar',
              shape: 'arrowUp',
              color: token('--pnl-up', '#5bd36b'),
              text: selected.entryPrice.toFixed(1),
            },
          ]
        : [],
    )
  }, [bar, bars, end, holding, id, index, links, replaying, result, selected, start, trades])

  const choose = (n: number) => {
    pick(n)
    setFrame(null)
    setRunning(false)
  }
  return (
    <section className="trade-study">
      <header>
        <strong>BTCUSDT.P</strong>
        <span>{t`OKX · 1m · 回测`}</span>
        <span className="study-gap" />
        <Button size="sm" aria-label={t`上一笔`} disabled={index <= 0} onClick={() => choose(index - 1)}>
          ‹
        </Button>
        <span>
          {index + 1} / {trades.length}
        </span>
        <Button
          size="sm"
          aria-label={t`下一笔`}
          disabled={index >= trades.length - 1}
          onClick={() => choose(index + 1)}
        >
          ›
        </Button>
        {replay &&
          selected &&
          (replaying ? (
            <Button size="sm" onClick={() => choose(index)}>
              {t`只看价格`}
            </Button>
          ) : (
            <Button size="sm" variant="primary" onClick={() => move(start, true)}>
              {t`回放这笔`}
            </Button>
          ))}
      </header>
      <div className="study-main" ref={host} />
      {replaying ? (
        <ReplayTransport
          className="study-replay"
          formatTime={clock}
          time={bars[bar].time}
          start={bars[start].time}
          end={bars[end].time}
          playing={running && bar < end}
          speed={speed}
          speeds={[0.5, 1, 2, 4]}
          defaultSkipTicks={1}
          onPlay={() => move(bar === end ? start : bar, true)}
          onPause={() => move(bar)}
          onStep={() => move(bar + 1)}
          onSpeedChange={setSpeed}
          onSeek={(time) => move(bars.findIndex((b) => b.time >= time))}
          onSkipTicks={(n) => move(bar + n)}
          labels={{
            group: t`单笔回放`,
            play: bar === end ? t`重播` : t`播放`,
            pause: t`暂停`,
            step: t`下一根`,
            speed: t`倍速`,
            progress: t`回放进度`,
            time: 'UTC',
            jumpTo: t`跳到时刻（UTC）`,
            jump: t`跳转`,
            invalidTime: t`请输入 YYYY-MM-DD HH:mm:ss`,
            skipTicks: t`跳过 K 线数`,
            skip: t`按根跳过`,
            synced: (n) => t`同步中 · ${n} 个面板`,
          }}
        />
      ) : (
        <footer>
          {selected ? (
            <>
              <span>UTC</span>
              <span>
                {clock(selected.entryTime)} <b>{selected.entryPrice.toFixed(1)}</b>
              </span>
              <span>→</span>
              <span>
                {selected.exitTime === null ? t`持仓中` : clock(selected.exitTime)}{' '}
                <b>{selected.exitPrice?.toFixed(1)}</b>
              </span>
              <span className="study-gap" />
              <b style={{ color: selected.pnl >= 0 ? 'var(--pnl-up)' : 'var(--pnl-down)' }}>
                {money(selected.pnl)} USDT
              </b>
            </>
          ) : (
            t`区间内没有已完成交易`
          )}
        </footer>
      )}
    </section>
  )
}
