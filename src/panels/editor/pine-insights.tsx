// SPDX-License-Identifier: AGPL-3.0-only
import type { PineProfile, PineStep, PineStop } from '@katanaview/pine-wasm'
import type { Bar } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { debugPine, profilePine } from '../../analysis/pine/study'
import { openSourceIds } from '../../connections/connect/connection'
import { sourceFor } from '../../connections/sources/sources'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'
import { chartFrame } from '../kit/chart-interval'
import { usePanelHost } from '../kit/host'
import type { PanelInstance } from '../kit/types'
import { RowButton } from './RowButton'

/** 性能分析与调试取图上品种最近多少根（引擎的耗时是按这个根数量的，见 packages/pine-wasm/README.md）。 */
const PINE_BARS = 5000

/** symbol、frame、bars 是停下时的那份数据；line、bar 是断点，steps 是停下以后又走过的步子。 */
type Debug = {
  source: string
  symbol: string
  frame: string
  bars: Bar[]
  line: number
  bar: number
  steps: PineStep[]
  stop: PineStop | null
}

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
  // 调试停在哪根按显示时区写，改时区要跟着重画。
  useDisplayZone()
  const connections = useSelector(host.store, (s) => openSourceIds(s.prefs.connections))
  const [profile, setProfile] = useState<{ source: string; data: PineProfile; unfed: boolean } | null>(null)
  const [debug, setDebug] = useState<Debug | null>(null)
  const [busy, setBusy] = useState(false)
  const [watches, setWatches] = useState<string[]>([])
  const [expression, setExpression] = useState('')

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
  async function chartBars(): Promise<{ symbol: string; frame: string; bars: Bar[] } | null> {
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
    return bars.length > 0 ? { symbol: chart.symbol, frame: interval, bars } : fail(t`没有取到 K 线`)
  }

  const analyze = () =>
    task(async () => {
      const data = await chartBars()
      if (!data) return
      const outcome = await profilePine(text, data.symbol, data.bars)
      if (latest.current !== text) return
      if (!outcome.ok) return setNote(outcome.error)
      setProfile({ source: text, data: outcome.profile, unfed: outcome.unfed })
    })

  async function stopAt(to: Omit<Debug, 'source' | 'stop'>, watched: string[]) {
    const { symbol, bars, line, bar, steps } = to
    const outcome = await debugPine(text, symbol, bars, { line, bar, steps, watches: watched })
    if (latest.current !== text) return
    if (!outcome.ok) return setNote(outcome.error)
    setDebug({ ...to, source: text, stop: outcome.stop })
  }

  const inspect = () =>
    task(async () => {
      const line = cursorLine()
      const data = await chartBars()
      if (data) await stopAt({ ...data, line, bar: data.bars.length - 1, steps: [] }, watches)
    })

  /** 从现在停的地方出发：换一根、多走一步，或换了监视表达式原地重算。 */
  const move = (to: Partial<Pick<Debug, 'bar' | 'steps'>>, watched = watches) =>
    task(async () => {
      if (stopped) await stopAt({ ...stopped, ...to }, watched)
    })

  const watch = (next: string[]) => {
    setWatches(next)
    void move({}, next)
  }

  const measured = profile?.source === text ? profile.data : null
  // 图表换了品种或周期，停着的那份变量就是别的数据的了：收起，跟改了脚本一样。
  const stopped =
    debug?.source === text && debug.symbol === chart?.symbol && debug.frame === chartFrame(chart.config.settings)
      ? debug
      : null
  const at = stopped?.stop?.bar_index ?? stopped?.bar ?? 0
  const line = stopped?.stop?.line ?? stopped?.line ?? 0
  const time = stopped?.stop?.time ?? stopped?.bars[stopped.bar]?.time ?? 0
  const groupName = { local: t`局部变量`, global: t`全局变量`, persistent: t`持久变量（var）` }

  return {
    busy,
    chartBars,
    inspect: () => void inspect(),
    analyze: () => void analyze(),
    /** 有结果要看：变量或耗时，改了脚本就没了。 */
    shown: Boolean(stopped || measured),
    close: () => {
      setDebug(null)
      setProfile(null)
    },
    results: (
      <>
        {stopped && (
          <section aria-label={t`变量`}>
            <div className="kc-editor-step">
              {t`第 ${line} 行执行前 · ${formatDateTime(time)} 这根`}
              {stopped.stop?.function && <code>{stopped.stop.function}</code>}
              <Button size="sm" disabled={busy || at === 0} onClick={() => void move({ bar: at - 1, steps: [] })}>
                {t`上一根`}
              </Button>
              <Button
                size="sm"
                disabled={busy || at >= stopped.bars.length - 1}
                onClick={() => void move({ bar: at + 1, steps: [] })}
              >
                {t`下一根`}
              </Button>
              {(
                [
                  ['into', t`单步`, !stopped.stop],
                  ['over', t`跨过`, !stopped.stop],
                  ['out', t`跳出函数`, !stopped.stop?.function],
                ] as const
              ).map(([step, label, off]) => (
                <Button
                  key={step}
                  size="sm"
                  disabled={busy || off}
                  onClick={() => void move({ steps: [...stopped.steps, step] })}
                >
                  {label}
                </Button>
              ))}
            </div>
            {!stopped.stop && (
              <div>{stopped.steps.length > 0 ? t`往后没有可停的地方了` : t`这一根没有执行到这一行`}</div>
            )}
            <TextInput
              size="sm"
              aria-label={t`监视表达式`}
              placeholder={t`监视表达式，回车添加`}
              value={expression}
              onChange={(event) => setExpression(event.target.value)}
              onKeyDown={(event) => {
                const added = expression.trim()
                if (event.key !== 'Enter' || event.nativeEvent.isComposing || busy || !added) return
                setExpression('')
                if (!watches.includes(added)) watch([...watches, added])
              }}
            />
            {stopped.stop?.watches.map((row) => (
              <div key={row.expression} className="kc-editor-step">
                <code>
                  {row.expression} = {row.value ?? '—'}
                </code>
                {row.error && <span className="kc-editor-bad">{row.error}</span>}
                <Button size="sm" disabled={busy} onClick={() => watch(watches.filter((w) => w !== row.expression))}>
                  {t`移除`}
                </Button>
              </div>
            ))}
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
            {profile?.unfed && <div>{t`脚本读了其他品种，这次没取它们的数据`}</div>}
            {[...measured.lines]
              .sort((a, b) => b.share - a.share)
              .map((row) => (
                <RowButton key={row.line} onClick={() => selectLine(row.line)}>
                  {t`第 ${row.line} 行 · ${(row.share * 100).toFixed(1)}% · ${row.executions} 次`}
                  <code> {text.split('\n')[row.line - 1]?.trim()}</code>
                </RowButton>
              ))}
          </section>
        )}
      </>
    ),
  }
}
