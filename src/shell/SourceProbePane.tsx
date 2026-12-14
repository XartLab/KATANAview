// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { datasetName } from '../connections/dataset-names'
import type { ProbeLogEntry, ProbeReport, ProbeSource, SourceProbeClient } from '../connections/source-probe'
import { translateText } from '../i18n/translate-message'
import { formatDateTime, formatMonthDayMinute, formatTime, sameDay } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/Segmented'
import { elapsedOf, ProbeMatrix } from './ProbeMatrix'

// 「连接 › A 股数据源」里的「检测」（#2784，TSP T05）：选一个数据源，点「重新检测」，本机服务逐数据集真取一次（probe.ts），
// 回来画成矩阵（ProbeMatrix）加最近的检测日志。检测在服务里跑，这里只发请求、画结果（前端不直连数据源）。
// 照 TSP 设置页的「重新检测」按钮（shy3130/tick-stock-panel，MIT，ef7a9c9c 的 frontend/src/pages/settings/Keys.tsx：保存并检测、检测中提示），
// 不照它的地方：TSP 检测完只刷新能力表，不留记录；这里每项留结果与耗时，日志可翻到最近 200 条。

/**
 * 检测还在跑时隔多久再取一次结果：检测按配置的 rpm 逐数据集排队真取，一次要几秒到几十秒；取结果是对本机服务的一次 GET，很便宜。
 * 2 秒让检测跑完后最多 2 秒出结果，跟检测本身的时长比不显得慢。
 */
const PROBE_POLL_MS = 2_000

/** 日志先画几条：一次检测最多 7 行，20 条约是最近三次；更多的点开（写出另有几条，不悄悄截断）。 */
const LOG_PREVIEW = 20

export function SourceProbePane({
  client,
  source,
}: {
  client: SourceProbeClient
  /** 只检测这一个源（按配置接的数据源的编辑器里）：不列源、不给选。 */
  source?: string
}) {
  const { t } = useLingui()
  useDisplayZone()
  const [sources, setSources] = useState<ProbeSource[] | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [report, setReport] = useState<ProbeReport | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [allLog, setAllLog] = useState(false)
  // 「今天」以哪一刻为准：拿到检测表时记一次（不在渲染里取时间）。
  const [now, setNow] = useState(0)
  const current = source ?? picked ?? sources?.[0]?.id ?? null
  // 客户端对象可能每次渲染都是新的：按 key（服务地址加接口）判断要不要重新取。
  const key = client.key

  useEffect(() => {
    if (source !== undefined) return
    let live = true
    void client.sources().then((result) => {
      if (live && result.ok) setSources(result.value)
    })
    return () => {
      live = false
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 只认 key，见上
  }, [key, source])

  useEffect(() => {
    if (current === null) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // 打开时服务里的检测还没跑完（关了设置页再开、另一个窗口点的）：隔一会儿再取，直到跑完，结果与日志才出得来、按钮才放开（#2836 审查）。
    // 不用再发一次 run 接上：GET 与 POST 之间检测刚好跑完的话，会多起一次用户没点的检测。
    const load = () =>
      void client.report(current).then((result) => {
        if (!live) return
        setNow(Date.now())
        if (!result.ok) return
        setReport(result.value)
        if (result.value.running) timer = setTimeout(load, PROBE_POLL_MS)
      })
    load()
    return () => {
      live = false
      clearTimeout(timer)
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 只认 key，见上
  }, [key, current])

  if (current === null || (source === undefined && (!sources || sources.length === 0))) return null
  const shown = report?.source === current ? report : null

  const run = async () => {
    setBusy(true)
    setFailure(null)
    const result = await client.run(current)
    setBusy(false)
    setNow(Date.now())
    if (result.ok) setReport(result.value)
    else
      setFailure(
        result.error === 'network' ? t`连不上本机服务，没有检测` : t`没检测成（服务回了 ${result.status ?? '?'}）`,
      )
  }

  const log = shown?.log ?? []
  const visibleLog = allLog ? log : log.slice(0, LOG_PREVIEW)
  const running = busy || (shown?.running ?? false)
  return (
    <section className="kc-probe" aria-label={t`数据源检测`}>
      <header className="kc-custom-head">
        <h4>{t`检测`}</h4>
      </header>
      <p className="k-help">
        {source === undefined
          ? t`选一个数据源点「重新检测」：本机服务把它的每种数据真取一次，记下结果、耗时和错误原文。非交易时段的实时行情只验连通。`
          : t`点「重新检测」：本机服务把这个连接配置里的每个数据集真取一次（按配置的 rpm 排队），记下行数、耗时和错误原文。`}
      </p>
      {sources && sources.length > 1 && source === undefined && (
        <Segmented
          label={t`检测哪个数据源`}
          value={current}
          options={sources.map((item) => [item.id, translateText(item.name)] as const)}
          onValue={(id) => {
            setPicked(id)
            setAllLog(false)
          }}
        />
      )}
      <div className="kc-probe-bar">
        <span className="kc-probe-meta">
          {/* 按配置接的数据源只在要品种的数据集上用样本，不写在这里，免得以为每项都拿它试。 */}
          {!shown
            ? t`读取中…`
            : source !== undefined
              ? shown.checkedAt === null
                ? t`还没检测过`
                : t`上次检测 ${formatDateTime(shown.checkedAt)}`
              : shown.checkedAt === null
                ? t`样本 ${shown.sample} · 还没检测过`
                : t`样本 ${shown.sample} · 上次检测 ${formatDateTime(shown.checkedAt)}`}
        </span>
        <Button size="sm" onClick={() => void run()} disabled={running} aria-busy={running}>
          <RefreshCw aria-hidden="true" className={running ? 'kc-probe-spin' : undefined} />
          {running ? t`检测中…` : t`重新检测`}
        </Button>
      </div>
      {failure !== null && (
        <p className="k-help kc-custom-token is-error" role="alert">
          {failure}
        </p>
      )}
      {shown && <ProbeMatrix rows={shown.rows} running={running} now={now} />}
      {shown && (
        <div className="kc-probe-log">
          <h5>{log.length === 0 ? t`检测日志：还没有` : t`检测日志：最近 ${log.length} 条`}</h5>
          {log.length > 0 && (
            <div className="kc-probe-log-scroll">
              <table aria-label={t`检测日志`}>
                <thead>
                  <tr>
                    <th scope="col" className="is-num">
                      {t`时间`}
                    </th>
                    <th scope="col">{t`数据集`}</th>
                    <th scope="col">{t`结果`}</th>
                    <th scope="col" className="is-num">
                      {t`耗时`}
                    </th>
                    <th scope="col">{t`错误原文`}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleLog.map((entry, index) => (
                    <LogRow key={`${entry.at}-${entry.dataset}-${index}`} entry={entry} now={now} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {log.length > LOG_PREVIEW && (
            <Button variant="link" size="sm" onClick={() => setAllLog((value) => !value)}>
              {allLog
                ? t`只看最近 ${LOG_PREVIEW} 条`
                : t`显示全部 ${log.length} 条（另有 ${log.length - LOG_PREVIEW} 条）`}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

function LogRow({ entry, now }: { entry: ProbeLogEntry; now: number }) {
  const { t, i18n } = useLingui()
  const outcome = entry.outcome === 'failed' ? t`失败` : entry.connectivityOnly ? t`只验连通` : t`通过`
  return (
    <tr data-outcome={entry.outcome}>
      <td className="is-num">{sameDay(entry.at, now) ? formatTime(entry.at) : formatMonthDayMinute(entry.at)}</td>
      <td>
        {typeof entry.label === 'string' ? datasetName(i18n, entry.dataset, entry.label) : translateText(entry.label)}
      </td>
      <td className="kc-probe-outcome">{outcome}</td>
      <td className="is-num">{elapsedOf(entry)}</td>
      <td className="kc-probe-error" title={entry.error}>
        {entry.error ?? '—'}
      </td>
    </tr>
  )
}
