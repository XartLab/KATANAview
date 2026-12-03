// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { frameMs } from '@katanaview/market'
import type { ChartApi } from '@katanaview/chart'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { localService } from '../../connections/local-service'
import { requestKit, type KitSnapshot } from '../../connections/kit-monitor'
import { useThemeRevision } from '../../styles/appearance'
import { Button } from '../../ui/Button'
import type { PanelContext } from '../kit/types'
import { token } from './css-token'
import { forecastPaths } from './kit-forecast-paths'
import { forecastView } from './kit-forecast-view'
import { forecastTarget } from './kit-forecast-target'

export function KitForecastOverlay({
  api,
  ctx,
  symbol,
  replay,
}: {
  api: ChartApi | null
  ctx: PanelContext
  symbol: string
  replay: boolean
}) {
  const { t } = useLingui()
  const service = useSyncExternalStore(localService.subscribe, localService.get)
  const [snapshot, setSnapshot] = useState<KitSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const desired = useRef(true)
  const revision = useRef(0)
  const interacted = useRef(false)
  const fitted = useRef('')
  const timeframe = String(ctx.settings.timeframe)
  const target = forecastTarget(symbol, timeframe, String(ctx.settings.barType), replay)
  const key = target ? `${target.symbol}:${target.scale}` : ''
  const selected =
    !error && service.status === 'connected' && target
      ? snapshot?.rows.find((row) => row.symbol === target.symbol && row.scale === target.scale)
      : undefined
  const theme = useThemeRevision()

  useEffect(() => {
    if (!api) return
    const mark = () => {
      interacted.current = true
    }
    api.element.addEventListener('pointerdown', mark)
    api.element.addEventListener('wheel', mark, { passive: true })
    api.element.addEventListener('keydown', mark)
    return () => {
      api.element.removeEventListener('pointerdown', mark)
      api.element.removeEventListener('wheel', mark)
      api.element.removeEventListener('keydown', mark)
    }
  }, [api])

  useEffect(() => {
    if (service.status !== 'connected' || !key) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let first = desired.current
    const poll = async () => {
      const endpoint = localService.endpoint()
      if (!endpoint) {
        timer = setTimeout(() => void poll(), 3000)
        return
      }
      const current = revision.current
      try {
        const value = await requestKit(endpoint, first ? 'start' : 'status', fetch, controller.signal)
        first = false
        if (!controller.signal.aborted && current === revision.current) {
          setSnapshot(value)
          setError(null)
        }
      } catch (cause) {
        first = false
        if (!controller.signal.aborted && current === revision.current)
          setError(cause instanceof Error ? cause.message : t`无法读取 KiT 状态`)
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 3000)
    }
    void poll()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [service.status, key, t])

  useEffect(() => {
    const interval = frameMs(timeframe)
    if (
      !api ||
      !interval ||
      selected?.status !== 'ready' ||
      !selected.trajectory ||
      selected.inputEnd === undefined ||
      selected.inputClose === undefined
    )
      return
    const { trajectory, inputEnd, inputClose } = selected
    const bars = () => api.mainSeries().bars()
    if (fitted.current !== key && !interacted.current && bars().length) {
      const horizon = (trajectory.times.at(-1)! - inputEnd) / interval
      api.setVisibleLogicalRange(forecastView(bars().length, horizon))
      fitted.current = key
    }
    return api.attachPrimitive(
      forecastPaths(inputClose, trajectory.paths, trajectory.times, token('--signal-blue', '#4fa3ff'), {
        inputEnd,
        intervalMs: interval,
        bars,
        foreground: token('--ink-100', '#eeeeee'),
      }),
    )
  }, [api, key, selected, timeframe, theme])

  const command = async (action: 'start' | 'stop') => {
    desired.current = action === 'start'
    const current = ++revision.current
    const endpoint = localService.endpoint()
    if (!endpoint) return
    try {
      const value = await requestKit(endpoint, action)
      if (current === revision.current) {
        setSnapshot(value)
        setError(null)
      }
    } catch (cause) {
      if (current === revision.current) setError(cause instanceof Error ? cause.message : t`KiT 操作失败`)
    }
  }
  const detail = !target
    ? t`仅支持 OKX BTC/ETH 永续的时间柱`
    : (error ??
      (service.status !== 'connected'
        ? t`本机服务未连接`
        : selected?.status === 'ready' && selected.inputEnd !== undefined
          ? `${selected.mode === 'derived' ? `${selected.scale} ← ${selected.nativeScale}` : t`原生预测`} · ${new Date(selected.inputEnd).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${selected.samples} ${t`条样本`}`
          : (selected?.message ??
            (selected?.status === 'stale'
              ? t`预测已过期`
              : selected?.status === 'insufficient_forecast_coverage'
                ? t`预测范围不足`
                : (snapshot?.message ?? t`等待预测`)))))
  return (
    <div className="kc-kit-forecast-status" role="status">
      <span>
        {t`KiT`} · {detail}
      </span>
      {target && (
        <Button
          type="button"
          size="sm"
          onClick={() =>
            void command(snapshot?.status === 'running' || snapshot?.status === 'starting' ? 'stop' : 'start')
          }
        >
          {snapshot?.status === 'running' || snapshot?.status === 'starting' ? t`停止` : t`启动`}
        </Button>
      )}
      <span>{t`样本中位数与 5% / 95% 分位不保证价格范围`}</span>
    </div>
  )
}
