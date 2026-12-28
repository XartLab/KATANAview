// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import '../../styles/data-status.css'
import {
  dataStatusClient,
  type DatasetLight,
  type DatasetStatus,
  type OutcomeStatus,
  type RefetchResult,
} from '../../connections/sources/data-status'
import { formatDate, formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Led, type LedState } from '../../ui/Led'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { DatasetDetail } from './DatasetDetail'
import { declaredRows, storedRows, totalsOf, type Row } from './data-status-model'
import { RateLimitSection } from './RateLimitSection'
import { RateQueueCell } from './RateQueueCell'
import { limiterFor, queueCell } from './rate-limit-model'
import { useRateLimits } from './use-rate-limits'
import { useRateText } from './use-rate-text'
import { useDataStatus } from './use-data-status'
import { useOutcomeText } from './use-outcome-text'

// 「数据」面板（#2377，TSP 数据页 X14、数据健康检查 X15、数据修补 X16 里只做「重新取这一段」）：本地仓库里每个序列一行——来源、覆盖区间、缺口数、最近一次取数；
// 点一行展开缺口与最近的取数记录，缺口旁有「重新取」。数据来自本机服务读的 data:check 同一份逻辑（决策记录 0046），不另算。
// 按配置接的数据源（本地文件、HTTP）的数据不进本地仓库（决策记录 0044、0045），所以只列它们声明了什么，覆盖、缺口、取数写「—」并说明原因。
// 限速排队（#3002）：每秒读本机服务各限频器的快照（use-rate-limits.ts），一行按来源与数据集对上它的限频器（rate-limit-model.ts）：
// 空闲写「—」，排着队写「几条 · 约几秒」，冷却写「冷却 · 还几秒」带原因；点开一行有「限速」一段。对不上、读不到写「—」并说原因。

const LIGHT: Record<DatasetLight, LedState> = { ok: 'ok', warn: 'warn', danger: 'danger' }

export function DataStatusBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const outcomeText = useOutcomeText()
  // 时间按显示时区写：时区变了要重画。
  useDisplayZone()
  const data = useDataStatus()
  const rate = useRateLimits()
  const { cellText } = useRateText()
  /** 重新取的结果写成一句话。 */
  const describeRefetch = (result: RefetchResult): string => {
    const parts: string[] = []
    if (result.filled.segments > 0) parts.push(t`补上 ${result.filled.segments} 段、${result.filled.rows} 行`)
    if (result.empty.confirmed > 0)
      parts.push(t`${result.empty.confirmed} 段确认没有数据（交易日历上没有交易），已记为覆盖`)
    if (result.empty.returnedEmpty > 0) parts.push(t`${result.empty.returnedEmpty} 段来源回了空，缺口还在，下次再试`)
    if (result.failed !== undefined) parts.push(t`取不到：${result.failed}`)
    return parts.join(' · ') || t`没有取到新的数据`
  }
  const stateName = (light: DatasetLight): string =>
    light === 'ok' ? t`正常` : light === 'warn' ? t`有缺口` : t`取数失败`
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [notices, setNotices] = useState<Readonly<Record<string, string>>>({})

  const datasets = data.status?.datasets
  const rows = useMemo<Row[]>(
    () => [...storedRows(datasets ?? []), ...declaredRows(data.declared ?? [])],
    [datasets, data.declared],
  )

  const openConnections = () => ctx.openDialog({ type: 'connections', page: 'connections' })

  if (data.status === null)
    return (
      <div className="kc-data">
        {data.failed ? (
          <PanelState title={t`没有连上本机服务`}>
            <p>{t`数据状态存在本机服务里：用桌面版，或用 pnpm dev:all 起的界面与服务。`}</p>
          </PanelState>
        ) : (
          <PanelState title={t`正在读数据状态`} />
        )}
      </div>
    )

  if (rows.length === 0)
    return (
      <div className="kc-data">
        <PanelState
          title={t`还没有接数据源`}
          actions={
            <>
              <Button variant="primary" onClick={openConnections}>
                {t`打开连接`}
              </Button>
              <Button onClick={data.refresh}>{t`刷新`}</Button>
            </>
          }
        >
          {data.status.warehouse === 'none' && (
            <p>{t`本机服务没有本地仓库（没给数据目录），所以没有可看的数据；按配置接的数据源也还没有。`}</p>
          )}
        </PanelState>
      </div>
    )

  const writable = data.status.warehouse === 'ready'
  const refetch = async (dataset: DatasetStatus, span: { from: number; to: number }) => {
    setBusy((prev) => new Set(prev).add(dataset.id))
    setNotices((prev) => ({ ...prev, [dataset.id]: '' }))
    const reply = await dataStatusClient.refetch({ schema: dataset.schema, instrument: dataset.instrument, ...span })
    setBusy((prev) => {
      const next = new Set(prev)
      next.delete(dataset.id)
      return next
    })
    if (reply.ok) data.replace(reply.dataset)
    const text = reply.ok
      ? describeRefetch(reply.result)
      : reply.error === 'read_only'
        ? t`别的进程持有仓库的写入锁，这里只能看，不能重新取`
        : reply.error === 'no_source'
          ? t`这个序列原来的来源现在没连上，取不了`
          : reply.error === 'no_gap'
            ? t`这一段已经没有缺口了`
            : reply.error === 'busy'
              ? t`这个序列正在重新取，等它取完`
              : reply.error === 'offline'
                ? t`没连上本机服务`
                : t`没取成（${reply.error}）`
    setNotices((prev) => ({ ...prev, [dataset.id]: text }))
  }

  const totals = totalsOf(datasets ?? [])
  const dash = '—'
  const declaredWhy = t`按配置接的数据源的数据不进本地仓库，没有覆盖与缺口可算`
  const fetchText = (outcome: OutcomeStatus) => `${formatDateTime(outcome.at)} · ${outcomeText(outcome)}`
  // 读不到快照时不拿上一份冒充现在的：整列写「—」，原因写在悬停与表下面。
  const rateUnavailable =
    rate.status === null
      ? rate.failed
        ? t`读不到本机服务的限频快照（没连上，或服务版本还没有这个接口）`
        : t`正在读限频快照`
      : rate.failed
        ? t`读不到本机服务的限频快照，停在上一次读到的时候，不当成现在的数`
        : null
  const limiterOf = (row: Row) => (rate.status ? limiterFor(row, rate.status.limiters) : null)
  const queueText = (row: Row) => {
    const limiter = limiterOf(row)
    return rateUnavailable !== null || !limiter ? dash : cellText(queueCell(limiter))
  }
  const columns: GridColumn<Row>[] = [
    {
      id: 'state',
      type: 'custom',
      text: (row) => (row.kind === 'stored' ? stateName(row.status.light) : t`没进仓库`),
      sort: (row) => (row.kind === 'stored' ? ['danger', 'warn', 'ok'].indexOf(row.status.light) : 3),
      cell: (row) => {
        const name = row.kind === 'stored' ? stateName(row.status.light) : t`没进仓库`
        return (
          <span className="kc-data-state" title={row.kind === 'declared' ? declaredWhy : undefined}>
            <Led state={row.kind === 'stored' ? LIGHT[row.status.light] : 'off'} bare label={t`状态：${name}`} />
            {name}
          </span>
        )
      },
    },
    {
      id: 'dataset',
      type: 'custom',
      text: (row) => (row.kind === 'stored' ? `${row.status.instrument} ${row.status.schema}` : row.schema),
      cell: (row) =>
        row.kind === 'stored' ? (
          <div>
            <strong>{row.status.instrument}</strong> <span className="kc-data-muted">{row.status.schema}</span>
          </div>
        ) : (
          <div>
            <strong>{row.schema}</strong>{' '}
            <span className="kc-data-muted">
              {row.how.type === 'file'
                ? t`本地文件 ${row.how.format}`
                : row.how.type === 'http'
                  ? row.how.poll === null
                    ? t`HTTP 历史`
                    : t`HTTP 历史，实时每 ${row.how.poll} 秒轮询`
                  : t`表格数据集`}
            </span>
          </div>
        ),
    },
    { id: 'source', text: (row) => (row.kind === 'stored' ? (row.status.source ?? dash) : row.name) },
    {
      id: 'coverage',
      type: 'custom',
      text: (row) =>
        row.kind === 'stored' && row.status.coverage
          ? `${formatDate(row.status.coverage.from, 'utc')} ~ ${formatDate(row.status.coverage.to - 1, 'utc')}`
          : dash,
      cell: (row) =>
        row.kind === 'stored' && row.status.coverage ? (
          <span title={t`${row.status.coverage.segments} 段（UTC 日）`}>
            {formatDate(row.status.coverage.from, 'utc')} ~ {formatDate(row.status.coverage.to - 1, 'utc')}
          </span>
        ) : (
          <span title={row.kind === 'declared' ? declaredWhy : t`没有已闭合的覆盖`}>{dash}</span>
        ),
    },
    {
      id: 'gaps',
      type: 'custom',
      text: (row) => (row.kind === 'stored' ? String(row.status.gapCount) : dash),
      sort: (row) => (row.kind === 'stored' ? row.status.gapCount : undefined),
      cell: (row) =>
        row.kind === 'stored' ? (
          <span title={t`缺 ${row.status.gapDays} 个交易日`} data-gap-count={row.status.gapCount}>
            {row.status.gapCount}
          </span>
        ) : (
          <span title={declaredWhy}>{dash}</span>
        ),
    },
    {
      id: 'fetch',
      type: 'custom',
      // 单元格显示什么，复制与导出就是什么：时刻加结果。
      text: (row) => (row.kind === 'stored' && row.status.lastFetch ? fetchText(row.status.lastFetch) : dash),
      sort: (row) => (row.kind === 'stored' ? row.status.lastFetch?.at : undefined),
      cell: (row) =>
        row.kind === 'stored' && row.status.lastFetch ? (
          <span data-result={row.status.lastFetch.result}>{fetchText(row.status.lastFetch)}</span>
        ) : (
          <span title={row.kind === 'declared' ? declaredWhy : t`这个序列没有取数记录`}>{dash}</span>
        ),
    },
    {
      id: 'queue',
      type: 'custom',
      text: queueText,
      cell: (row) => <RateQueueCell limiter={limiterOf(row)} unavailable={rateUnavailable} />,
    },
  ]
  // 各列宽度是版面取舍，合计 1000，没有实测依据，待定（#2388）。限速排队从 80 加到 140（#3002）：要放下「12 条 · 约 120 秒」与「冷却 · 还 120 秒」的标签，
  // 从「最近一次取数」（240 → 200）与「数据集」（220 → 200）匀出来。
  const layout: GridColumnLayout[] = [
    { id: 'state', label: t`状态`, width: 110, visible: true },
    { id: 'dataset', label: t`数据集`, width: 200, visible: true },
    { id: 'source', label: t`来源`, width: 100, visible: true },
    { id: 'coverage', label: t`覆盖（UTC 日）`, width: 190, visible: true },
    { id: 'gaps', label: t`缺口`, width: 60, visible: true },
    { id: 'fetch', label: t`最近一次取数`, width: 200, visible: true },
    { id: 'queue', label: t`限速排队`, width: 140, visible: true },
  ]
  const expanded = new Set(open ? [open] : [])

  return (
    <div className="kc-data">
      <div className="kc-data-bar">
        <span className="kc-data-summary">
          {t`${totals.datasets} 个数据集，${totals.gaps} 个缺口，${totals.failed} 个最近取数失败`}
        </span>
        {data.failed && data.updatedAt !== null && (
          <span className="kc-data-stale" role="alert">
            {t`读不到本机服务。停在 ${formatDateTime(data.updatedAt)}`}
          </span>
        )}
        {data.status.warehouse === 'none' && (
          <span className="kc-data-muted">{t`本机服务没有本地仓库（没给数据目录）`}</span>
        )}
        {data.status.warehouse === 'read-only' && (
          <span className="kc-data-muted">
            {data.status.lockProblem === 'no_hard_links'
              ? t`仓库只读：数据目录所在的磁盘不支持硬链接（如 exFAT），换到 NTFS、ext4、APFS 的磁盘才能存`
              : data.status.lockProblem === 'lock_failed'
                ? t`仓库只读：写入锁建不了，每隔一会儿自动再试，原因见本机服务的日志`
                : t`仓库只读：别的进程持有写入锁`}
          </span>
        )}
        <Button size="sm" onClick={data.refresh}>
          {t`刷新`}
        </Button>
      </div>
      <DataGrid
        columns={columns}
        layout={layout}
        rows={rows}
        rowId={(row) => row.id}
        label={t`数据集`}
        rowProps={(row) => ({ 'data-dataset': row.id })}
        renderSubRow={(row) => {
          const limit = <RateLimitSection row={row} limiter={limiterOf(row)} unavailable={rateUnavailable} />
          return row.kind === 'stored' ? (
            <DatasetDetail
              dataset={row.status}
              busy={busy.has(row.id)}
              canRefetch={writable && row.status.source !== null}
              notice={notices[row.id] || null}
              onRefetch={(span) => void refetch(row.status, span)}
              limit={limit}
            />
          ) : (
            <div className="kc-data-detail">
              <p className="kc-data-muted">{declaredWhy}</p>
              {limit}
            </div>
          )
        }}
        expanded={expanded}
        onOpen={(row) => setOpen(open === row.id ? null : row.id)}
        onExpandedChange={(id, next) => setOpen(next ? id : null)}
        density="relaxed"
        autoRowHeight
        ruled
        stretch
        fit
        classNames={{ root: 'kc-data-grid', cell: 'kc-data-cell', subrow: 'kc-data-subrow' }}
      />
      <ul className="kc-data-notes kc-data-muted" aria-label={t`「—」的原因`}>
        {rows.some((row) => row.kind === 'declared') && <li>{t`没进仓库的行：${declaredWhy}`}</li>}
        <li>
          {rateUnavailable !== null
            ? t`限速排队：${rateUnavailable}`
            : t`限速排队：「—」是没在排队，或这个数据集的来源没有登记限频器（悬停看是哪一种）`}
        </li>
      </ul>
    </div>
  )
}
