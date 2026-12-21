// SPDX-License-Identifier: AGPL-3.0-only
import { StatusIcon, type StatusIconTone } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ChevronRight } from 'lucide-react'
import { Fragment, useState } from 'react'
import { datasetName } from '../../connections/sources/dataset-names'
import type { ProbeResult, ProbeRow } from '../../connections/sources/source-probe'
import { translateText } from '../../i18n/translate-message'
import { formatDayMinute, formatTime, sameDay } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'

// 数据源检测矩阵（#2784，TSP T05）：行 = 数据集，列 = 能力（这次的结果）/ 耗时 / 上次成功 / 限频与批量。失败的那一格是个按钮，
// 点开在下面展开错误原文（等宽、可选中复制、不截断）与建议；非交易时段只验了连通的标黄、写明。比 TSP 多的：TSP 的能力表只按档位推断「有 / 没有」，
// 不真取、没有耗时与原文（读自 shy3130/tick-stock-panel ef7a9c9c 的 frontend/src/lib/capability-labels.tsx 与 pages/settings/Keys.tsx）。
// 只画给它的行，不取数；通用的形状（行、状态、展开原文），以后搬到 KatanaUI。

/** 毫秒写成人看的耗时：一秒以内写毫秒，再长写到十分之一秒。 */
function formatElapsed(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

// 失败且不到 1 ms：多半是没发出请求（配置缺项），写「0 ms」像是测过了，写「—」（第 23 轮主会话评审）。
export function elapsedOf(result: Pick<ProbeResult, 'outcome' | 'ms'>): string {
  return result.outcome === 'failed' && result.ms < 1 ? '—' : formatElapsed(result.ms)
}

/** tone 为 null 的不画状态图标（没检测过、不提供）：一列全是「i」只是噪音。 */
type Cell = { tone: StatusIconTone | null; text: string }

export function ProbeMatrix({ rows, running, now }: { rows: readonly ProbeRow[]; running: boolean; now: number }) {
  const { t, i18n } = useLingui()
  useDisplayZone()
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const when = (at: number) => (sameDay(at, now) ? formatTime(at) : formatDayMinute(at))
  const cellOf = (row: ProbeRow): Cell => {
    if (!row.supported) return { tone: null, text: t`不提供` }
    if (running) return { tone: 'pending', text: t`检测中` }
    if (!row.last) return { tone: null, text: t`未检测` }
    if (row.last.outcome === 'failed') return { tone: 'danger', text: t`失败` }
    if (row.last.connectivityOnly) return { tone: 'warn', text: t`只验连通` }
    return { tone: 'ok', text: t`通过` }
  }
  // 两样都不知道（本机的源没有请求口限频、或没声明这项）只写一个「—」。
  const limitsOf = (row: ProbeRow) => {
    if (!row.supported || (row.limits.rpm === null && row.limits.batch === null)) return '—'
    const rpm = row.limits.rpm === null ? '—' : t`${row.limits.rpm}/分`
    return row.limits.batch === null ? rpm : t`${rpm} · ${row.limits.batch} 只`
  }
  return (
    <table className="kc-probe-matrix" aria-label={t`检测结果`}>
      <thead>
        <tr>
          <th scope="col">{t`数据集`}</th>
          <th scope="col">{t`能力`}</th>
          <th scope="col" className="is-num">
            {t`耗时`}
          </th>
          <th scope="col" className="is-num">
            {t`上次成功`}
          </th>
          <th
            scope="col"
            className="is-num"
            title={t({ message: '请求口限频（每分钟最多几次）与一次最多几只；本机的源没有限频', context: 'tooltip' })}
          >
            {t`限频 · 批量`}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          // 按配置接的数据源给的是数据集定义里的英文名（原话）：认得的数据集换成本地的名字。
          const label = typeof row.label === 'string' ? datasetName(i18n, row.id, row.label) : translateText(row.label)
          const cell = cellOf(row)
          const failed = !running && row.last?.outcome === 'failed'
          const expanded = failed && open.has(row.id)
          const detail = row.last?.detail === undefined ? '' : translateText(row.last.detail)
          // 能力格后面的小字：取到了什么（「5 根 D」）；只验了连通的写「非交易时段」；没就绪还没检测过的写原因。不提供的不写（行名已经说了是哪项）。
          const note = !row.supported
            ? ''
            : running
              ? ''
              : row.last?.connectivityOnly
                ? ''
                : row.reason && !row.last
                  ? translateText(row.reason.text)
                  : detail
          const detailId = `kc-probe-detail-${row.id}`
          return (
            <Fragment key={row.id}>
              <tr data-dataset={row.id} data-outcome={running ? 'running' : (row.last?.outcome ?? 'none')}>
                <th scope="row" title={label}>
                  {label}
                </th>
                <td>
                  {failed ? (
                    <button
                      type="button"
                      className="kc-probe-cell"
                      aria-expanded={expanded}
                      aria-controls={detailId}
                      onClick={() => toggle(row.id)}
                    >
                      <StatusIcon tone="danger" label="" />
                      <span>{cell.text}</span>
                      <ChevronRight aria-hidden="true" className="kc-probe-chevron" />
                    </button>
                  ) : (
                    <span
                      className="kc-probe-cell"
                      data-tone={cell.tone ?? 'none'}
                      title={row.last?.connectivityOnly ? detail : undefined}
                    >
                      {cell.tone && <StatusIcon tone={cell.tone} label="" />}
                      <span>{cell.text}</span>
                      {note !== '' && (
                        <small className="kc-probe-note" title={note}>
                          {note}
                        </small>
                      )}
                    </span>
                  )}
                </td>
                <td className="is-num">{row.last && !running ? elapsedOf(row.last) : '—'}</td>
                <td className="is-num">{row.lastOkAt === null ? '—' : when(row.lastOkAt)}</td>
                <td className="is-num">{limitsOf(row)}</td>
              </tr>
              {expanded && row.last && (
                <tr className="kc-probe-detail" id={detailId}>
                  <td colSpan={5}>
                    <dl>
                      <dt>{t`错误原文`}</dt>
                      <dd>
                        <pre>{row.last.error ?? '—'}</pre>
                      </dd>
                      {row.last.hint !== undefined && (
                        <>
                          <dt>{t`建议`}</dt>
                          <dd>{translateText(row.last.hint)}</dd>
                        </>
                      )}
                      <dt>{t`检测于`}</dt>
                      <dd>{when(row.last.at)}</dd>
                    </dl>
                  </td>
                </tr>
              )}
            </Fragment>
          )
        })}
      </tbody>
    </table>
  )
}
