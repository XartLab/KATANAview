// SPDX-License-Identifier: AGPL-3.0-only
import { SortableTable } from '@katana-ui/react/blocks'
import { datasetTimeZone } from '@katanaview/market/wire/cn/datasets'
import { type DatasetField, type DatasetTable } from '@katanaview/market/wire/dataset'
import { useLingui } from '@lingui/react/macro'
import { useSyncExternalStore } from 'react'
import { formatDateTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { datasetZone, type DisplayZone } from '../time/zone'
import { now as clockNow } from '../connections/clock'
import { datasetName } from '../connections/sources/dataset-names'
import { freshnessByDataset, freshnessLabel } from '../connections/sources/freshness'
import { renderProblem } from '../i18n/problem'
import { useNow } from '../ui/use-now'
import type { AnalysisDefinition } from './definition'
import type { FetchFreshness } from './fetching'
import { isUnavailable } from './format'
import { callBindings, describeValue } from './raw-bindings'
import type { RawEntry, RawLog } from './raw-log'
import { ReasonText } from '../ui/ReasonText'

// 工具的「原数」一栏（决策记录 0037 第 4 条「增强，不替换」，#660；照 Tern 的 Command Lenses：每块都能翻回 Raw）：
// - 每次取数一块：哪个函数、什么参数；query 写数据集名、来源（备源写口径差）、数据时点 asOf 与拿得到的时刻 availableAt，
//   下面是数据集原样返回的表，列头带单位；别的取数函数照原样列出上游给的数。
// - 取不到写原因，不画一张空表了事；还没到写「还没取到」。
// - 最后一节「读数从哪来」：定义里每个绑了平台函数的属性，写成表达式（raw-bindings.ts）。
// - 最前面一节「取数状况」（#2720）：每个查询的新鲜度（实时、延迟、停更、收盘数据）、刷新周期、最近成功与最近错误，跟格头徽标读同一份
//   （取数登记表的 queries，按 connections/freshness.ts 算），每秒只重画这一节。

type Translate = ReturnType<typeof useLingui>['t']

const cellText = (value: unknown, field?: DatasetField, zone?: DisplayZone): string => {
  if (value === null || value === undefined) return '—'
  if (field?.type === 'time' && typeof value === 'number') return formatDateTime(value, zone)
  return typeof value === 'object' ? JSON.stringify(value) : String(value as string | number | boolean)
}

/** 上游给的值摊成一张表：一列数 → 序号与值；一组对象 → 按第一个对象的键出列；一个对象 → 键与值。 */
function genericRows(value: unknown, t: Translate): { columns: string[]; rows: unknown[][] } {
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item !== 'object' || item === null))
      return { columns: ['#', t`值`], rows: value.map((item, index) => [index, item]) }
    const columns = Object.keys((value[0] ?? {}) as object)
    return {
      columns,
      rows: value.map((row) => columns.map((key) => (row as Record<string, unknown>)[key])),
    }
  }
  if (typeof value === 'object' && value !== null) return { columns: [t`项`, t`值`], rows: Object.entries(value) }
  return { columns: [t`值`], rows: [[value]] }
}

function RawDataTable({
  caption,
  head,
  rows,
}: {
  caption: string
  head: readonly string[]
  rows: readonly (readonly string[])[]
}) {
  return (
    <div className="kc-an-table-wrap">
      <SortableTable
        caption={caption}
        rows={rows.map((cells, index) => ({ id: String(index), cells }))}
        rowKey="id"
        columns={head.map((label, index) => ({
          key: String(index),
          label,
          sortable: false,
          render: (row) => row.cells[index],
        }))}
        presentation={{ variant: 'compact', className: 'kc-an-table kc-an-raw-table' }}
      />
    </div>
  )
}

function EntryBlock({ entry, display }: { entry: RawEntry; display: DisplayZone }) {
  const { t } = useLingui()
  const dataset = entry.dataset
  // 数据集自己带交易所时区的（A 股），原数里的时刻也按它写，跟视图里那张表对得上。
  const zone = datasetZone(display, dataset ? datasetTimeZone(String(entry.args.dataset)) : null)
  const title = dataset
    ? `${dataset.name} · ${String(entry.args.dataset)}`
    : describeValue({ '@call': entry.call, args: entry.args })
  const value = entry.value
  let body
  if (value === undefined) body = <p className="kc-an-raw-note">{t`还没取到`}</p>
  else if (isUnavailable(value))
    body = (
      <p className="kc-an-raw-reason" role="status">
        {t`取不到：`}
        <ReasonText reason={value.unavailable} />
      </p>
    )
  else if (dataset) {
    const table = value as DatasetTable
    const source = table.source.fallback
      ? t`${table.source.provider}（备源：${table.source.difference}）`
      : table.source.provider
    body = (
      <>
        <dl className="kc-an-raw-meta">
          <dt>{t`来源`}</dt>
          <dd>{source}</dd>
          <dt>{t`数据时点`}</dt>
          <dd>{formatDateTime(table.asOf, zone)}</dd>
          <dt>{t`拿得到的时刻`}</dt>
          <dd>{formatDateTime(table.availableAt, zone)}</dd>
          <dt>{t`参数`}</dt>
          <dd>{JSON.stringify(entry.args.params ?? {})}</dd>
        </dl>
        {table.rows.length === 0 ? (
          <p className="kc-an-raw-note">{t`数据集回了 0 行`}</p>
        ) : (
          <RawDataTable
            caption={title}
            head={dataset.fields.map((field) => (field.unit ? `${field.label} (${field.unit})` : field.label))}
            rows={table.rows.map((row) => dataset.fields.map((field) => cellText(row[field.name], field, zone)))}
          />
        )}
      </>
    )
  } else {
    const { columns, rows } = genericRows(value, t)
    body = <RawDataTable caption={title} head={columns} rows={rows.map((row) => row.map((cell) => cellText(cell)))} />
  }
  return (
    <section className="kc-an-raw-entry" aria-label={title}>
      <h3 className="kc-an-raw-title">{title}</h3>
      {body}
    </section>
  )
}

/** 「取数状况」一节：每个数据集一行（同一个数据集的几个查询合成一行，写最不新鲜的那个）。 */
function FreshnessRows({ queries, zone }: { queries: readonly FetchFreshness[]; zone: DisplayZone }) {
  const { t, i18n } = useLingui()
  const now = useNow(1000, clockNow)
  const heading = t`取数状况`
  return (
    <section className="kc-an-raw-entry" aria-label={heading}>
      <h3 className="kc-an-raw-title">{heading}</h3>
      <RawDataTable
        caption={heading}
        head={[t`数据`, t`新鲜度`, t`刷新周期`, t`最近成功`, t`最近错误`]}
        rows={freshnessByDataset(queries, now).map(({ state, source }) => [
          [source.dataset ? datasetName(i18n, source.dataset, source.name) : source.name, source.source]
            .filter(Boolean)
            .join(' · '),
          source.absent ? t`没有这份数据` : freshnessLabel(state),
          source.periodMs === null ? t`只取一次` : t`每 ${Math.round(source.periodMs / 1000)} 秒`,
          source.lastSuccessAt === null ? '—' : formatDateTime(source.lastSuccessAt, zone),
          source.lastErrorAt === null || source.lastError === null
            ? '—'
            : `${formatDateTime(source.lastErrorAt, zone)} · ${renderProblem(source.lastError, i18n)}`,
        ])}
      />
    </section>
  )
}

export function RawDataView({
  log,
  definition,
  queries = [],
}: {
  log: RawLog
  definition: AnalysisDefinition
  /** 取数登记表的新鲜度读数（fetching.ts）；没有取数的是空。 */
  queries?: readonly FetchFreshness[]
}) {
  const { t } = useLingui()
  // 显示时区变了跟着重画（决策记录 0023）：下面每一块的时刻都按它写。
  const display = useDisplayZone()
  const entries = useSyncExternalStore(log.subscribe, log.entries, log.entries)
  const bindings = callBindings(definition)
  return (
    <div className="kc-an-raw">
      {entries.length === 0 && <p className="kc-an-raw-note">{t`这份工具没有取数`}</p>}
      {queries.length > 0 && <FreshnessRows queries={queries} zone={display} />}
      {entries.map((entry) => (
        <EntryBlock key={entry.id} entry={entry} display={display} />
      ))}
      {bindings.length > 0 && (
        <section className="kc-an-raw-entry" aria-label={t`读数从哪来`}>
          <h3 className="kc-an-raw-title">{t`读数从哪来`}</h3>
          <ul className="kc-an-raw-bindings">
            {bindings.map((binding) => (
              <li key={`${binding.component}.${binding.prop}`}>
                <span className="kc-an-raw-label">{`${binding.label ?? binding.component} · ${binding.prop}`}</span>
                <code>{binding.expression}</code>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
