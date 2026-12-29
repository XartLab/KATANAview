// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { isCnDataset } from './table-rows'
import { datasetTimeZone } from '@katanaview/market/wire/cn/datasets'
import { useEffect, useEffectEvent, useMemo } from 'react'
import { datasetName } from '../connections/sources/dataset-names'
import type { DatasetChoices } from '../connections/sources/sources'
import { renderProblem } from '../i18n/problem'
import { formatHourMinute } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { Button } from '../ui/Button'
import { DataTable } from './adapters/DataTable'
import type { SymbolRowActions } from './functions'
import { useDatasetTable } from './use-dataset-table'
import { checkPageFields, symbolField, type PageIssue } from './user-page'
import { fitDigits, pageColumns, pageFieldName } from './user-page-columns'
import { pageTable, type PageDefinition } from './user-page-rows'
import '../styles/analysis.css'

// 自建分析页（#2783）的正文：取数据集（query.get）→ pageTable 变换 → 分析组件同一张表格（DataTable）。
// 分析组件面板里打开的、设置里编辑时右边的即时预览，都是它；预览给 preview，字段对不上时把问题列出来，不自动停用。
// A 股的表：金额写成万 / 亿、钟点按交易所时区、涨跌类按设置里的涨跌配色上色（都是 DataTable 的口径）；有品种代码的行点一下联动品种。

export function UserPageView({
  definition,
  connections,
  choices,
  onSymbol,
  actions,
  onFieldIssues,
  onConnect,
  preview,
}: {
  definition: PageDefinition
  connections: readonly string[]
  choices: DatasetChoices
  /** 点了一行：把这一行的品种写进联动组。不给（设置里的预览）就不能点。 */
  onSymbol?: (symbol: string) => void
  actions?: SymbolRowActions
  /** 数据集的字段对不上这张页（装载失败）：面板里据此自动停用并写原因。 */
  onFieldIssues?: (issues: readonly PageIssue[]) => void
  /** 没有连接提供数据集时给一个「连接…」（面板里开连接窗）。 */
  onConnect?: () => void
  /** 编辑时的预览：字段对不上时照实列出问题。 */
  preview?: boolean
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const state = useDatasetTable(definition.dataset, connections, choices)
  const spec = state && state.status !== 'no-provider' ? state.spec : null
  const issues = useMemo(() => (spec ? checkPageFields(definition, spec.fields) : []), [definition, spec])
  const report = useEffectEvent((found: readonly PageIssue[]) => onFieldIssues?.(found))
  useEffect(() => {
    if (issues.length > 0) report(issues)
  }, [issues])
  const result = useMemo(
    () =>
      spec && state?.status === 'ready' && issues.length === 0
        ? pageTable(
            definition,
            spec.fields,
            state.table.rows,
            [symbolField(spec.fields)?.name, spec.fields.find((field) => field.role === 'label')?.name].filter(
              (name) => name !== undefined,
            ),
          )
        : null,
    [definition, spec, state, issues],
  )
  const columns = useMemo(
    () => (result && spec ? fitDigits(pageColumns(i18n, result.columns, spec.fields), result.rows) : []),
    [result, spec, i18n],
  )

  if (!state) return null
  const name = datasetName(
    i18n,
    definition.dataset,
    state.status === 'no-provider' ? state.known?.spec.name : state.spec.name,
  )
  if (state.status === 'no-provider')
    return (
      <div className="kc-upage-state" role="status">
        <p>{t`没有连接提供「${name}」`}</p>
        <p className="kc-upage-hint">
          {state.known
            ? t`这张页取的数据集 ${definition.dataset} 由「${state.known.source}」提供，在连接窗里打开它。`
            : t`本机服务的连接里没有数据集 ${definition.dataset}。`}
        </p>
        {onConnect && (
          <p>
            <Button onClick={onConnect}>{t`连接…`}</Button>
          </p>
        )}
      </div>
    )
  if (issues.length > 0)
    return (
      <div className="kc-upage-state" role="alert">
        <p>{preview ? t`这张页跟「${name}」的字段对不上：` : t`装载失败：这张页跟「${name}」的字段对不上`}</p>
        <ul>
          {issues.map((issue) => {
            const text = renderProblem(issue.problem, i18n)
            return <li key={`${issue.path}:${text}`}>{text}</li>
          })}
        </ul>
      </div>
    )
  if (state.status === 'loading')
    return (
      <p className="kc-upage-hint" role="status">
        {t`正在取「${name}」…`}
      </p>
    )
  if (state.status === 'error')
    return (
      <div className="kc-upage-state" role="alert">
        <p>{t`取不到「${name}」`}</p>
        <p className="kc-upage-hint">{renderProblem(state.reason, i18n)}</p>
      </div>
    )
  if (!result) return null
  const symbol = definition.template === 'dimension' ? undefined : symbolField(state.spec.fields)
  const linkable = symbol && onSymbol ? symbol.name : undefined
  const labelField = state.spec.fields.find((field) => field.role === 'label')?.name
  const hidden = result.total - result.rows.length
  const cn = isCnDataset(definition.dataset)
  const shownRows = result.rows.length
  const total = result.total
  const dimension = state.spec.fields.find((field) => field.name === definition.dimension)
  const groupBy = pageFieldName(i18n, dimension, definition.dimension ?? '')
  // 表下一行：截了前几行就写「前 N 行 · 另有 M 行没列出」（不悄悄截断，也不再另写总数）；没截写共几行（几组）。
  const count =
    hidden > 0
      ? definition.template === 'dimension'
        ? t`前 ${shownRows} 组 · 另有 ${hidden} 组没列出 · 按「${groupBy}」分组`
        : t`前 ${shownRows} 行 · 另有 ${hidden} 行没列出`
      : definition.template === 'dimension'
        ? t`${total} 组 · 按「${groupBy}」分组`
        : t`共 ${total} 行`
  return (
    <div className="kc-upage">
      <DataTable
        columns={columns}
        sections={[{ key: 'rows', rows: result.rows }]}
        stale={state.stale}
        exchangeZone={datasetTimeZone(definition.dataset)}
        cn={cn}
        empty={result.total === 0 && state.table.rows.length > 0 ? t`筛完没有剩下的行` : t`数据集这一次是空的`}
        onRow={
          linkable
            ? (row) => {
                const value = row[linkable]
                if (typeof value === 'string' && value) onSymbol?.(value)
              }
            : undefined
        }
        rowLabel={
          linkable
            ? (row) => {
                const title = labelField && typeof row[labelField] === 'string' ? row[labelField] : row[linkable]
                return t`联动品种：${String(title)}`
              }
            : undefined
        }
        symbolOf={
          linkable
            ? (row) => {
                const value = row[linkable]
                return typeof value === 'string' && value ? value : undefined
              }
            : undefined
        }
        actions={actions}
      />
      <p className="kc-upage-foot">
        {/* 一行都没有时表里已写「筛完没有剩下的行」，不再写「共 0 行」。 */}
        {total > 0 && <span className={hidden > 0 ? 'kc-upage-more' : undefined}>{count}</span>}
        <span>{t`${name} · ${state.source} · ${formatHourMinute(state.table.asOf, zone)}`}</span>
      </p>
    </div>
  )
}
