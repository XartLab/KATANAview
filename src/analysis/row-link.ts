// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import { isCall, isRecord, pathOf } from './binding'
import type { AnalysisComponent } from './definition'
import { bindData, dataField, linkedRows } from '@katana-ui/react'
import { LINK_CHANNELS, type LinkChannel, type AnalysisEnv } from './functions'
import type { TableRow, TableData } from './table-rows'

export const AnalysisSelection = createContext<Readonly<Partial<Record<LinkChannel, unknown>>>>({})

type LinkOptions = { link?: string; linkAs?: LinkChannel }

/** 显式列优先；空串禁用。只把本面板公开的三个维度传回宿主，不传播账户、订单或内部字段。 */
export function rowLink(rows: readonly TableRow[], { link, linkAs }: LinkOptions = {}) {
  if (link !== undefined) return { field: link || undefined, channel: linkAs ?? 'symbol' } as const
  const { columns } = bindData(rows)
  for (const channel of linkAs ? [linkAs] : LINK_CHANNELS) {
    const field = columns[channel]
    if (!field) continue
    const values = rows.map((r) => r[field]).filter((v) => v != null && v !== '')
    if (
      values.length &&
      values.every(
        (value) =>
          typeof value === 'string' &&
          value.trim() === value &&
          (channel !== 'tradeDate' || /^\d{4}-\d{2}-\d{2}$/.test(value)),
      )
    )
      return { field, channel }
  }
  return { field: undefined, channel: linkAs ?? 'symbol' } as const
}

/** 仅当数据本身同时给出品种和毫秒时点，才允许联到图上具体一笔。 */
export function linkAction(
  env: Pick<AnalysisEnv, 'link' | 'showRange'>,
  data: Pick<TableData, 'rows' | 'fields'>,
  options: LinkOptions = {},
  xField?: string,
) {
  const { field, channel } = rowLink(data.rows, options)
  const time =
    xField && data.fields?.some((f) => f.name === xField && f.type === 'time') ? xField : dataField(data.rows, 'time')
  if (!field) return { field, channel, onRow: undefined }
  const onRow = (row: TableRow) => {
    const value = row[field]
    if (typeof value !== 'string' || !value.trim()) return
    const at = time ? row[time] : null
    if (
      options.link == null &&
      channel === 'symbol' &&
      env.showRange &&
      typeof at === 'number' &&
      Number.isSafeInteger(at) &&
      // 当前行情时间应为毫秒，拒绝误作 1970 年的秒值和误作未来的微秒值。
      at >= 100_000_000_000 &&
      at < 10_000_000_000_000
    ) {
      env.showRange(value, at, at)
      return
    }
    env.link(channel, value)
  }
  return { field, channel, onRow }
}

/** 只给明细时间序列补数据集自己声明的参数。来源表保留全量，显式范围或多品种查询不改。 */
export function wireQueryLinks(components: AnalysisComponent[], dataset: AnalysisEnv['dataset']) {
  return components.map((item) => {
    const rows = item.rows
    if (
      (item.component !== 'AiInsightCard' && item.component !== 'Series') ||
      item.link === '' ||
      !isCall(rows) ||
      rows['@call'] !== 'query' ||
      typeof rows.args?.dataset !== 'string'
    )
      return item
    const spec = dataset(rows.args.dataset)?.spec
    const props = spec?.params?.properties
    const params = rows.args.params ?? {}
    if (!isRecord(props) || !isRecord(params) || pathOf(params) || isCall(params)) return item
    const fill: Record<string, unknown> = {}
    for (const [key, channel] of [
      ['symbol', 'symbol'],
      ['sector', 'sector'],
      ['date', 'tradeDate'],
    ] as const) {
      const property = props[key]
      if (!isRecord(property) || property.type !== 'string' || Object.hasOwn(params, key)) continue
      if (key === 'symbol' && Object.hasOwn(params, 'symbols')) continue
      if (key === 'date' && ['start', 'end', 'from', 'to', 'dates'].some((k) => Object.hasOwn(params, k))) continue
      fill[key] = { '@path': '/' + channel }
    }
    if (!Object.keys(fill).length) return item
    return { ...item, rows: { ...rows, args: { ...rows.args, params: { ...params, ...fill } } } }
  })
}

/** 多品种变换结果不能连成一条曲线。明细跟随宿主选中的品种，保持横轴时间序列。 */
export function seriesScope(data: TableData, action: ReturnType<typeof rowLink>, current: unknown, xField?: string) {
  const { channel, field } = action
  if (!field || field === xField || channel === 'tradeDate' || !data.rows.length) return data
  const ids = new Set(data.rows.map((row) => row[field]).filter(Boolean))
  if (ids.size < 2) return data
  const rows =
    typeof current === 'string' && current ? linkedRows(data.rows, { [channel]: current }, { [channel]: field }) : []
  return { ...data, rows }
}
