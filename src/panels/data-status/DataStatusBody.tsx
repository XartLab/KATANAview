// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import '../../styles/data-status.css'
import {
  dataStatusClient,
  type DatasetLight,
  type DatasetStatus,
  type OutcomeStatus,
  type RefetchResult,
} from '../../connections/data-status'
import { formatDate, formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Led, type LedState } from '../../ui/Led'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { DatasetDetail } from './DatasetDetail'
import { DatasetOps, type OpsAvailability } from './DatasetOps'
import { declaredRows, storedRows, totalsOf, type Row } from './data-status-model'
import { isBusy, useDatasetOps, type OpPhase } from './use-dataset-ops'
import { useDataStatus } from './use-data-status'
import { useOpText } from './use-op-text'
import { useOutcomeText } from './use-outcome-text'

// 「数据」面板（#2377，TSP 数据页 X14、数据健康检查 X15、数据修补 X16 里只做「重新取这一段」）：本地仓库里每个序列一行——来源、覆盖区间、缺口数、最近一次取数；
// 点一行展开缺口与最近的取数记录，缺口旁有「重新取」。数据来自本机服务读的 data:check 同一份逻辑（决策记录 0046），不另算。
// 按配置接的数据源（本地文件、HTTP）的数据不进本地仓库（决策记录 0044、0045），所以只列它们声明了什么，覆盖、缺口、取数写「—」并说明原因。
// 数据集操作（#2860，TSP X14 / X06）：每行有「立即同步」，点开一行是全部四个操作（立即同步、扩展历史、清除、重算），进度与结果就地写；
// 「限速排队」一列是这个来源的限频闸的只读计数（排队的操作加等令牌的请求，冷却时写剩几秒），悬停写构成；没有来源的写「—」。

const LIGHT: Record<DatasetLight, LedState> = { ok: 'ok', warn: 'warn', danger: 'danger' }
/** 行展开时「操作」一格的灯：排队与进行中亮（on），做完绿，失败红。 */
const OP_LIGHT: Record<OpPhase, LedState> = { queued: 'on', running: 'on', done: 'ok', failed: 'danger' }

export function DataStatusBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const outcomeText = useOutcomeText()
  // 时间按显示时区写：时区变了要重画。
  useDisplayZone()
  const data = useDataStatus()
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
  const opText = useOpText()
  /** 清除做完：那一行没了，结果写在头上一行。 */
  const [cleared, setCleared] = useState<string | null>(null)
  const ops = useDatasetOps({
    onDataset: data.replace,
    onRate: data.setRate,
    onCleared: (dataset, state) => {
      data.remove(dataset.id)
      setOpen((prev) => (prev === dataset.id ? null : prev))
      const what = `${dataset.instrument} ${dataset.schema}`
      setCleared(t`${what}：${opText.describe(state, dataset)}`)
    },
  })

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
          // 刚把最后一个数据集清除了：不是「还没接数据源」，写清了什么（#2860）
          title={cleared ? t`本机仓库里没有数据集了` : t`还没有接数据源`}
          actions={
            <>
              <Button variant="primary" onClick={openConnections}>
                {t`打开连接`}
              </Button>
              <Button onClick={data.refresh}>{t`刷新`}</Button>
            </>
          }
        >
          {cleared && <p role="status">{cleared}</p>}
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
  const queueWhy = t`没有来源，不经过限频`
  const rateOf = (row: Row) =>
    row.kind === 'stored' && row.status.source ? (data.status?.rates[row.status.source] ?? null) : null
  const availability = (dataset: DatasetStatus): OpsAvailability => {
    const write =
      data.status?.warehouse === 'read-only'
        ? t`仓库只读：别的进程持有写入锁`
        : data.status?.warehouse !== 'ready'
          ? t`本机服务没有本地仓库`
          : null
    return { write, fetch: write ?? (dataset.source === null ? t`这个序列没有记来源，取不了` : null) }
  }
  const runOp = (dataset: DatasetStatus, input: Parameters<typeof ops.run>[1]) => {
    setCleared(null)
    ops.run(dataset, input)
  }
  const opLine = (row: Row) => {
    if (row.kind !== 'stored') return ''
    const state = ops.states[row.id]
    return state ? opText.describe(state, row.status) : ''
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
      // 单元格显示什么，复制与导出就是什么：排队合计，冷却时加剩几秒
      text: (row) => {
        const rate = rateOf(row)
        return rate ? opText.rateCell(rate) : dash
      },
      sort: (row) => rateOf(row)?.queuedOps,
      cell: (row) => {
        const rate = rateOf(row)
        return rate ? (
          <span
            className="kc-dops-queue"
            title={opText.rateTitle(rate)}
            data-queue={rate.queuedOps + rate.waitingRequests}
            data-cooling={rate.coolingUntil > rate.at || undefined}
          >
            {opText.rateCell(rate)}
          </span>
        ) : (
          <span title={row.kind === 'declared' ? declaredWhy : queueWhy}>{dash}</span>
        )
      },
    },
    {
      id: 'ops',
      type: 'custom',
      text: opLine,
      cell: (row) => {
        if (row.kind !== 'stored') return <span title={declaredWhy}>{dash}</span>
        const state = ops.states[row.id]
        const blocked = availability(row.status).fetch
        const running = isBusy(state)
        // 展开着：按钮与完整结果都在下面的详情里，行里只留一颗状态灯（同一句话一屏只出现一次）；没做过操作就什么都不画
        if (open === row.id) {
          const line = opLine(row)
          return state ? (
            <span className="kc-dops-dot" data-phase={state.phase} title={line}>
              <Led state={OP_LIGHT[state.phase]} bare label={t`操作：${line}`} />
            </span>
          ) : null
        }
        return (
          // 行内的按钮不展开这一行
          <div className="kc-dops-cell" onClick={(event) => event.stopPropagation()}>
            <Button
              size="sm"
              pending={running && state?.op === 'sync'}
              disabled={running ? state?.op !== 'sync' : blocked !== null}
              title={blocked ?? t`本机最后一根之后取到最近一个已定版的交易日`}
              aria-label={t`立即同步 ${row.status.instrument} ${row.status.schema}`}
              onClick={() => runOp(row.status, { op: 'sync' })}
            >
              {t`立即同步`}
            </Button>
            <span className="kc-dops-line" data-phase={state?.phase} title={opLine(row) || undefined}>
              {opLine(row)}
            </span>
          </div>
        )
      },
    },
  ]
  // 各列宽度是版面取舍，没有实测依据，待定（#2388）。加了「操作」一列（#2860）：别的列各让出一些，合计 1150（1200 宽的面板放得下全部列，不被收进「+N 列」）。
  const layout: GridColumnLayout[] = [
    { id: 'state', label: t`状态`, width: 96, visible: true },
    { id: 'dataset', label: t`数据集`, width: 180, visible: true },
    { id: 'source', label: t`来源`, width: 72, visible: true },
    { id: 'coverage', label: t`覆盖（UTC 日）`, width: 196, visible: true },
    { id: 'gaps', label: t`缺口`, width: 52, visible: true },
    { id: 'fetch', label: t`最近一次取数`, width: 190, visible: true },
    { id: 'queue', label: t`限速排队`, width: 116, visible: true },
    { id: 'ops', label: t`操作`, width: 248, visible: true },
  ]
  const expanded = new Set(open ? [open] : [])

  return (
    <div className="kc-data">
      <div className="kc-data-bar">
        <span className="kc-data-summary">
          {t`${plural(totals.datasets, { other: '# 个数据集' })}，${plural(totals.gaps, { other: '# 个缺口' })}，${plural(totals.failed, { other: '# 个最近取数失败' })}`}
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
          <span className="kc-data-muted">{t`仓库只读：别的进程持有写入锁`}</span>
        )}
        {cleared && (
          <span className="kc-dops-cleared" role="status">
            {cleared}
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
        renderSubRow={(row) =>
          row.kind === 'stored' ? (
            <>
              <DatasetOps
                dataset={row.status}
                state={ops.states[row.id]}
                blocked={availability(row.status)}
                onRun={(input) => runOp(row.status, input)}
              />
              <DatasetDetail
                dataset={row.status}
                busy={busy.has(row.id) || isBusy(ops.states[row.id])}
                canRefetch={writable && row.status.source !== null}
                notice={notices[row.id] || null}
                onRefetch={(span) => void refetch(row.status, span)}
              />
            </>
          ) : (
            <p className="kc-data-muted kc-data-detail">{declaredWhy}</p>
          )
        }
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
        {rows.some((row) => row.kind === 'stored' && rateOf(row) === null) && <li>{t`限速排队：${queueWhy}`}</li>}
      </ul>
    </div>
  )
}
