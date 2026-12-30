// SPDX-License-Identifier: AGPL-3.0-only
import { ReplayTransport } from '@katana-ui/react/blocks'
import { PnlText } from '@katana-ui/react/quotes'
import { createChart, type ChartApi } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useThemeRevision } from '../../../styles/appearance'
import { zoneShort } from '../../../time/zone'
import { Button } from '../../../ui/Button'
import type { TradeFocus } from '../../kit/order/trade-focus'
import type { PanelContext } from '../../kit/types'
import { backtestArrow } from '../indicators/strategy-overlay'
import { protectionRails, railLayer } from '../indicators/protection-rails'
import { candleColors } from '../appearance/canvas-appearance'
import { chartColors } from '../appearance/css-token'
import { priceText } from '../trade/trade-overlay'
import { clockText } from './replay'
import { replayFrame, tradeReplay, STEP_MS, TRADE_SPEEDS, type ReplayTrade } from './trade-replay'
import './single-trade-replay.css'

type Props = {
  ctx: Pick<PanelContext, 'settings'>
  api: Pick<ChartApi, 'options'> & { mainSeries: () => Pick<ReturnType<ChartApi['mainSeries']>, 'bars'> }
  focus: Pick<TradeFocus, 'workspaceId' | 'chartId' | 'runKey' | 'symbol'> & { trade: ReplayTrade }
  onClose: () => void
}

export function SingleTradeReplay(props: Props) {
  const { focus, ctx } = props
  const { id, entryTime, exitTime } = focus.trade
  const key = [focus.runKey, focus.symbol, id, entryTime, exitTime, ctx.settings.barType, ctx.settings.timeframe]
  return <Player key={JSON.stringify(key)} {...props} />
}

function Player({ ctx, api, focus, onClose }: Props) {
  const { t } = useLingui()
  const { trade } = focus
  const read = () => tradeReplay(api.mainSeries().bars(), ctx.settings, trade)
  const [replay, setReplay] = useState(read)
  const [step, setStep] = useState(0)
  const [running, setRunning] = useState(true)
  const [speed, setSpeed] = useState(1)
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ChartApi | null>(null)
  const themeRevision = useThemeRevision()
  const { precision, timeZone: zone } = api.options()
  const frame = useMemo(() => replay && replayFrame(replay, step, precision), [replay, step, precision])
  const end = replay?.end ?? 0
  const playing = running && step < end
  const move = (next: number, play = false) => {
    setRunning(play)
    setStep(Math.max(0, Math.min(end, next)))
  }

  useEffect(() => {
    if (!playing) return
    const timer = window.setTimeout(() => setStep(step + 1), STEP_MS / speed)
    return () => window.clearTimeout(timer)
  }, [playing, step, speed])

  // 原图继续收行情。这里只复制画面配置，在独立图表上画已走到的 K 线，不接回放会话和交易层。
  useLayoutEffect(() => {
    if (!host.current || !replay) return
    const { colors, precision, timeFormat, localization, dayBars, intervalMs } = api.options()
    const view = createChart(host.current, {
      colors,
      precision,
      timeZone: zone,
      timeFormat,
      localization,
      dayBars,
      intervalMs,
      volume: { visible: false },
      lastPrice: { line: false, label: 'off', countdown: false, pulse: false, momentum: false },
      highLow: 'off',
      maxima: 'off',
    })
    chart.current = view
    return () => {
      view.remove()
      chart.current = null
    }
  }, [api, replay, zone])

  useLayoutEffect(() => {
    const view = chart.current
    if (view) view.applyOptions({ colors: candleColors(ctx.settings, chartColors(view.element)) })
  }, [api, replay, zone, ctx.settings, themeRevision])

  useLayoutEffect(() => {
    const view = chart.current
    if (!view || !frame || !replay) return
    view.mainSeries().setData(frame.bars)
    view.setVisibleLogicalRange(replay.range)
    view.setTradeLinks(frame.link ? [frame.link] : [])
    const fills = frame.deferBar ? [] : frame.fills
    if (focus.runKey === 'journal') view.setFillMarkers(fills)
    else {
      const colors = chartColors(view.element)
      view.setSeriesMarkers(
        fills.map((fill) => {
          const entry = fill.id === 'entry'
          const side = entry ? (trade.side === 'long' ? t`开多` : t`开空`) : t`平仓`
          return backtestArrow(
            fill.id,
            fill.time,
            entry,
            colors,
            `${t`回测成交`} · ${side} ${priceText(trade.quantity)} @ ${fill.text}`,
          )
        }),
      )
      if (frame.link) {
        const rails = protectionRails([trade], colors, frame.time, 0)
        if (rails.length) return view.attachPrimitive(railLayer(rails))
      }
    }
  }, [api, frame, replay, zone, focus.runKey, trade, t, themeRevision])

  return (
    <section
      className="kc-single-trade-replay"
      aria-label={t`单笔回放`}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') onClose()
      }}
    >
      <header>
        <strong>{t`单笔回放`}</strong>
        <div className="kc-single-trade-info">
          <span>{focus.symbol}</span>
          {frame?.fills[0] && (
            <span>
              {trade.side === 'long' ? t`开多` : t`开空`} {priceText(trade.quantity)} @ {frame.fills[0].text}
            </span>
          )}
          {frame?.link && (
            <>
              <span>
                {t`平仓`} {priceText(trade.quantity)} @ {frame.fills[1].text}
              </span>
              <PnlText as="strong" value={trade.pnl}>
                {t`盈亏`} {trade.pnl > 0 ? '+' : ''}
                {trade.pnl.toFixed(2)}
              </PnlText>
            </>
          )}
        </div>
        <Button size="sm" onClick={onClose}>{t`退出回放`}</Button>
      </header>
      {replay && frame ? (
        <>
          <div className="kc-single-trade-view" ref={host} />
          <ReplayTransport
            time={step}
            start={0}
            end={end}
            formatTime={() => clockText(frame.time, zone)}
            playing={playing}
            speed={speed}
            speeds={TRADE_SPEEDS}
            defaultSkipTicks={1}
            onPlay={() => move(step === end ? 0 : step, true)}
            onPause={() => move(step)}
            onStep={() => move(step + 1)}
            onSpeedChange={setSpeed}
            onSeek={(target) => move(target)}
            onSkipTicks={(n) => move(step + n)}
            labels={{
              group: t`单笔回放`,
              play: step === end ? t`重播` : t`播放`,
              pause: t`暂停`,
              step: t`下一根`,
              speed: t`倍速`,
              progress: t`回放进度`,
              time: zoneShort(zone),
              jumpTo: t`跳到时刻`,
              jump: t`跳转`,
              invalidTime: t`请输入 YYYY-MM-DD HH:mm:ss`,
              skipTicks: t`跳过 K 线数`,
              skip: t`按根跳过`,
              synced: (n) => t`同步中 · ${n} 个面板`,
            }}
          />
        </>
      ) : (
        <div className="kc-single-trade-empty" role="status">
          {trade.open || trade.exitTime === null || trade.exitPrice === null ? (
            t`这笔交易还没有平仓。`
          ) : (
            <>
              {t`图中缺少开仓或平仓时的 K 线。`}
              <Button size="sm" onClick={() => setReplay(read())}>{t`重试`}</Button>
            </>
          )}
        </div>
      )}
    </section>
  )
}
