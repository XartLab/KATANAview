// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { useRelated } from '../adapters/board-focus'
import { useRowSequence } from '../adapters/row-sequence'
import { newsSourceNames } from '../news-source'
import { formatValue, plainText, type ValueFormat } from '../format'
import type { TableRow } from '../table-rows'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { datasetZone } from '../../time/zone'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

export type FeedFields = {
  time: string
  name: string
  type: string
  value?: string
  key?: string
  /** 第二行的说明（涨停原因这类一段话），整行宽、灰字、一行放不下截断。 */
  detail?: string
  /** 来源的编号（几家用「,」连起来）：换成名字写在标题后面。 */
  source?: string
}

/** 新来的一条高亮多久（毫秒）。 */
const FRESH_MS = 1500

/**
 * 时间流（#443）：照长桥「市场异动」，一行一条：时间、名字、异动类型、数值；新的在上面。
 * 第一次画出来的不算新的；之后新出现的（按 key 字段，没给按时间、名字、种类与数认）短暂高亮。形式接近成交流面板。
 */
export function FeedView({
  rows,
  fields,
  format = 'auto',
  typeLabels,
  reason,
  onRow,
  rowLabel,
  symbolOf,
  exchangeZone,
  missing = [],
}: {
  rows: readonly TableRow[]
  fields: FeedFields
  format?: ValueFormat
  /** 类型列的取值 → 显示的字（异动类型的英文编号换成「火箭发射」）；没列的值原样写。 */
  typeLabels?: Readonly<Record<string, string>>
  reason?: string | Problem | null
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  /** 行的品种编号：给了就把此刻的顺序报给品种详情的上一只 / 下一只，当前品种那一行标成打开着的。 */
  symbolOf?: (row: TableRow) => string | undefined
  /** 这张表的钟点属于哪个交易所时区（TableData.exchangeZone）：时间默认按它写，全局显示时区选了别的才听全局的。 */
  exchangeZone?: string | null
  /** 几家合成的流里没取到的几家：顶上写一句，已有的照画。 */
  missing?: readonly string[]
}) {
  const { t, i18n } = useLingui()
  // 显示时区变了要重画时间（决策记录 0023）。
  const zone = datasetZone(useDisplayZone(), exchangeZone ?? null)
  const keyOf = (row: TableRow) =>
    fields.key
      ? plainText(row[fields.key])
      : // 同一只票同一秒可以有两条（盘口异动先加速下跌、再触板），要带上种类与数。
        [fields.time, fields.name, fields.type, fields.value].map((key) => (key ? plainText(row[key]) : '')).join('|')
  const scope = useRef<HTMLOListElement>(null)
  const seen = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  const keys = rows.map(keyOf).join('\n')
  // 认哪些是新来的要比上一次画的；行是外部数据，变了才比（effect 里记，不在渲染里写 ref）。
  useEffect(() => {
    const now = keys ? keys.split('\n') : []
    // 第一次有数时记下，不算新的（取数之前是空的，那一次不算）。
    if (seen.current === null) {
      if (now.length > 0) seen.current = new Set(now)
      return
    }
    const added = now.filter((key) => !seen.current!.has(key))
    for (const key of added) seen.current.add(key)
    if (added.length > 0) setFresh(new Set(added))
  }, [keys])
  // 撤高亮的计时挂在高亮本身上，不挂在行上：行只换了顺序、截掉旧的（没有新来的）时，计时照走，高亮不会卡住。
  useEffect(() => {
    if (fresh.size === 0) return
    const timer = setTimeout(() => setFresh(new Set()), FRESH_MS)
    return () => clearTimeout(timer)
  }, [fresh])
  const related = useRelated()
  const sorted = related.first(
    [...rows].sort((a, b) => Number(b[fields.time] ?? 0) - Number(a[fields.time] ?? 0)),
    (row) => row,
  )
  const { current, touch } = useRowSequence(
    onRow && symbolOf ? sorted.flatMap((row) => symbolOf(row) ?? []) : null,
    scope,
    '.is-opened',
  )
  if (rows.length === 0)
    return (
      <p className="kc-an-table-reason">
        <ReasonText reason={reason} />
      </p>
    )
  return (
    <ol className={`kc-an-feed${fields.source ? ' has-source' : ''}`} ref={scope}>
      {missing.length > 0 && <li className="kc-an-feed-missing">{t`${missing.join(t`、`)}暂时没取到`}</li>}
      {sorted.map((row) => {
        const key = keyOf(row)
        const time = row[fields.time]
        const value = fields.value ? formatValue(row[fields.value], format, { zone }) : null
        const type = plainText(row[fields.type])
        const detail = fields.detail ? plainText(row[fields.detail]) : ''
        const from = fields.source ? newsSourceNames(i18n, row[fields.source]) : []
        const opened = current !== null && symbolOf?.(row) === current
        return (
          <li
            key={key}
            {...related.mark(row)}
            className={
              [
                fresh.has(key) ? 'is-new' : '',
                onRow ? 'is-link' : '',
                detail ? 'has-detail' : '',
                opened ? 'is-opened' : '',
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            tabIndex={onRow ? 0 : undefined}
            aria-label={onRow && rowLabel ? rowLabel(row) : undefined}
            onClick={
              onRow
                ? () => {
                    touch()
                    onRow(row)
                  }
                : undefined
            }
            onKeyDown={
              onRow
                ? (event) => {
                    if (event.key === 'Enter') {
                      touch()
                      onRow(row)
                    }
                  }
                : undefined
            }
          >
            <span className="kc-an-feed-time">
              {typeof time === 'number' && Number.isFinite(time) ? formatTime(time, false, zone) : '—'}
            </span>
            {/* 格子窄时名字先省略（#2878），完整名在悬停提示里。 */}
            <span className="kc-an-feed-name" title={plainText(row[fields.name]) || undefined}>
              {plainText(row[fields.name]) || '—'}
            </span>
            {fields.source && <span className="kc-an-feed-source">{from.join(' · ')}</span>}
            <span className="kc-an-feed-type">{typeLabels?.[type] ?? type}</span>
            {value && <span className={`kc-an-feed-value${value.tone ? ` is-${value.tone}` : ''}`}>{value.text}</span>}
            {detail && (
              <span className="kc-an-feed-detail" title={detail}>
                {detail}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}
