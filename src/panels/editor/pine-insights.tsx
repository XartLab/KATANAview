// SPDX-License-Identifier: AGPL-3.0-only
import type { PineProfile, PineStop } from '@katanaview/pine-wasm'
import type { Bar } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { debugPine, profilePine } from '../../analysis/pine/study'
import { openSourceIds } from '../../connections/connect/connection'
import { sourceFor } from '../../connections/sources/sources'
import { formatDateTime } from '../../time/format'
import { Button } from '../../ui/Button'
import { chartFrame } from '../kit/chart-interval'
import { usePanelHost } from '../kit/host'
import type { PanelInstance } from '../kit/types'

/** 性能分析与调试取图上品种最近多少根（引擎的耗时是按这个根数量的，见 packages/pine-wasm/README.md）。 */
const PINE_BARS = 5000

type Debug = { source: string; bars: Bar[]; line: number; bar: number; stop: PineStop | null }

/** 脚本编辑器里的性能分析与断点查看：都拿联动图表的品种和周期跑脚本，改了脚本旧结果就收起。 */
export function usePineInsights({
  text,
  latest,
  chart,
  setNote,
  cursorLine,
  selectLine,
}: {
  text: string
  latest: React.RefObject<string>
  chart: PanelInstance | null | undefined
  setNote: (note: string) => void
  cursorLine: () => number
  selectLine: (line: number) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (s) => openSourceIds(s.prefs.connections))
  const [profile, setProfile] = useState<{ source: string; data: PineProfile } | null>(null)
  const [debug, setDebug] = useState<Debug | null>(null)
  const [busy, setBusy] = useState(false)

  async function task(work: () => Promise<void>) {
    setBusy(true)
    setNote('')
    try {
      await work()
    } catch (error) {
      setNote(t`脚本没跑成：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setBusy(false)
    }
  }

  /** 联动图表的品种与最近的 K 线；拿不到时写明原因，返回 null。 */
  async function chartBars(): Promise<{ symbol: string; bars: Bar[] } | null> {
    const fail = (note: string) => {
      setNote(note)
      return null
    }
    if (!chart?.symbol) return fail(t`没有联动的图表`)
    const interval = chartFrame(chart.config.settings)
    if (!interval) return fail(t`只支持时间周期的图`)
    const source = sourceFor(chart.symbol, connections, chart.id)
    if (!source) return fail(t`图表的数据源没有连接`)
    const signal = new AbortController().signal
    const bars = await source.feed().getBars({ symbol: chart.symbol, interval, limit: PINE_BARS, signal })
    return bars.length > 0 ? { symbol: chart.symbol, bars } : fail(t`没有取到 K 线`)
  }

  const analyze = () =>
    task(async () => {
      const data = await chartBars()
      if (!data) return
      const outcome = await profilePine(text, data.symbol, data.bars)
      if (latest.current !== text) return
      if (!outcome.ok) return setNote(outcome.error)
      setProfile({ source: text, data: outcome.profile })
    })

  async function stopAt(symbol: string, bars: Bar[], line: number, bar: number) {
    const outcome = await debugPine(text, symbol, bars, { line, bar })
    if (latest.current !== text) return
    if (!outcome.ok) return setNote(outcome.error)
    setDebug({ source: text, bars, line, bar, stop: outcome.stop })
  }

  const inspect = () =>
    task(async () => {
      const line = cursorLine()
      const data = await chartBars()
      if (data) await stopAt(data.symbol, data.bars, line, data.bars.length - 1)
    })

  const step = (by: number) =>
    task(async () => {
      if (debug && chart?.symbol) await stopAt(chart.symbol, debug.bars, debug.line, debug.bar + by)
    })

  const measured = profile?.source === text ? profile.data : null
  const stopped = debug?.source === text ? debug : null
  const groupName = { local: t`局部变量`, global: t`全局变量`, persistent: t`持久变量（var）` }

  return {
    buttons: (
      <>
        <Button size="sm" disabled={busy} onClick={() => void inspect()}>{t`看这一行的变量`}</Button>
        <Button size="sm" disabled={busy} onClick={() => void analyze()}>{t`性能分析`}</Button>
      </>
    ),
    results: (
      <>
        {stopped && (
          <section aria-label={t`变量`}>
            <div className="kc-editor-step">
              {t`第 ${stopped.line} 行执行前 · ${formatDateTime(stopped.bars[stopped.bar].time)} 这根`}
              <Button size="sm" disabled={busy || stopped.bar === 0} onClick={() => void step(-1)}>{t`上一根`}</Button>
              <Button size="sm" disabled={busy || stopped.bar === stopped.bars.length - 1} onClick={() => void step(1)}>
                {t`下一根`}
              </Button>
            </div>
            {!stopped.stop && <div>{t`这一根没有执行到这一行`}</div>}
            {stopped.stop?.groups.map((group) => (
              <dl key={group.group}>
                <dt>{groupName[group.group]}</dt>
                {group.variables.map((variable) => (
                  <dd key={variable.name}>
                    <code>
                      {variable.name} = {variable.value ?? '—'}
                    </code>
                  </dd>
                ))}
              </dl>
            ))}
          </section>
        )}
        {measured && (
          <section aria-label={t`性能分析结果`}>
            <div>{t`${measured.bars} 根 K 线，默认参数，总耗时 ${measured.total_ms.toFixed(1)} 毫秒`}</div>
            {[...measured.lines]
              .sort((a, b) => b.share - a.share)
              .map((row) => (
                <button key={row.line} type="button" onClick={() => selectLine(row.line)}>
                  {t`第 ${row.line} 行 · ${(row.share * 100).toFixed(1)}% · ${row.executions} 次`}
                  <code> {text.split('\n')[row.line - 1]?.trim()}</code>
                </button>
              ))}
          </section>
        )}
      </>
    ),
  }
}
