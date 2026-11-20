// SPDX-License-Identifier: AGPL-3.0-only
import { TABLE_ROW_PX, useTableDensity } from './density'
import { DataGrid, type GridColumn, type GridColumnLayout, type GridRowProps } from '@katana-ui/react/blocks'
import { symbolMenu } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Fragment, useMemo, type ReactNode } from 'react'
import { formatDate } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { StaleNote } from '../../ui/StaleNote'
import { ReasonText } from '../../ui/ReasonText'
import type { Problem } from '../../i18n/problem'
import { formatValue, plainText, type Stale } from '../format'
import { columnScale, type CellPick, type TableColumn, type TableRow } from '../table-rows'

/** 表里的一节：表格是一节（按日分组时每天一节），分组列表每组两节（正常的、淡的）。 */
export type TableSection = {
  key: string
  title?: ReactNode
  rows: readonly TableRow[]
  muted?: boolean
  subtitle?: ReactNode
}

type Item = { index: number; row: TableRow; muted: boolean }

const toneOf = (value: unknown, other: unknown): 'up' | 'down' | undefined => {
  if (typeof value !== 'number' || typeof other !== 'number' || !Number.isFinite(value) || !Number.isFinite(other))
    return undefined
  return value > other ? 'up' : value < other ? 'down' : undefined
}

/** 目录的列声明 → DataGrid 的列。数的写法仍是 formatValue（口径：加号、减号、紧凑写法不变），DataGrid 管对齐、等宽数字与行。 */
function gridColumns(
  columns: readonly TableColumn[],
  scales: ReadonlyMap<string, number>,
  pick: CellPick | undefined,
): GridColumn<Item>[] {
  return columns.map((column): GridColumn<Item> => {
    const read = (item: Item) => item.row[column.key]
    const linked = (content: ReactNode, text: string) => {
      const channel = column.channel
      if (!pick || !channel || !text) return content
      return (
        <button
          type="button"
          className="kc-an-cell-link"
          aria-label={pick.label(channel, text)}
          onClick={(event) => {
            event.stopPropagation()
            pick.onPick(channel, text)
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {content}
        </button>
      )
    }
    if (column.item === 'badge')
      return {
        id: column.key,
        type: 'custom',
        text: (item) => column.map?.[plainText(read(item))] ?? plainText(read(item)),
        cell: (item) => {
          const text = plainText(read(item))
          const tone = column.tones?.[text] ?? 'neutral'
          return text
            ? linked(<span className={`kc-an-badge is-${tone}`}>{column.map?.[text] ?? text}</span>, text)
            : '—'
        },
      }
    if (!column.format || column.format === 'text')
      return {
        id: column.key,
        type: 'text',
        text: (item) => {
          const value = read(item)
          return value === undefined || value === null ? '—' : (column.map?.[plainText(value)] ?? plainText(value))
        },
        render: column.channel
          ? (item) => {
              const text = plainText(read(item))
              return linked(column.map?.[text] ?? text, text)
            }
          : undefined,
      }
    const format = column.format
    const shown = (item: Item) => {
      const value = read(item)
      const cell = formatValue(value, format, { digits: column.digits, signed: column.signed })
      const unit = column.unitKey ? item.row[column.unitKey] : undefined
      return { cell, text: typeof value === 'number' && typeof unit === 'string' ? `${cell.text}${unit}` : cell.text }
    }
    const toneFor = (item: Item) =>
      column.toneVs ? toneOf(read(item), item.row[column.toneVs]) : shown(item).cell.tone
    const number = (item: Item) => {
      const value = read(item)
      return typeof value === 'number' && Number.isFinite(value) ? value : null
    }
    const base: GridColumn<Item> = {
      id: column.key,
      type: 'number',
      text: (item) => shown(item).text,
      sort: (item) => number(item) ?? undefined,
      tone: toneFor,
    }
    if (column.item === 'bar')
      return {
        ...base,
        type: 'custom',
        cell: (item) => {
          const value = number(item)
          if (value === null) return shown(item).text
          const share = Math.max(0, Math.min(1, value / (column.max ?? 1)))
          return (
            <span className={`kc-an-cell-bars is-${toneFor(item) ?? 'flat'}`}>
              <span className="kc-an-cell-bar" aria-hidden="true">
                <span style={{ width: `${share * 100}%` }} />
              </span>
              <span className="kc-an-cell-num">{shown(item).text}</span>
            </span>
          )
        },
      }
    if (column.item === 'centerBar')
      return {
        ...base,
        type: 'custom',
        cell: (item) => {
          const value = number(item)
          if (value === null) return shown(item).text
          const share = Math.min(1, Math.abs(value) / (scales.get(column.key) ?? 1)) * 50
          return (
            <span className={`kc-an-cell-bars is-${toneFor(item) ?? 'flat'}`}>
              <span className="kc-an-cell-center" aria-hidden="true">
                <span className={value < 0 ? 'is-neg' : 'is-pos'} style={{ width: `${share}%` }} />
              </span>
              <span className="kc-an-cell-num">{shown(item).text}</span>
            </span>
          )
        },
      }
    return base
  })
}

const widthOf = (column: TableColumn, first: boolean): number =>
  column.item === 'bar' || column.item === 'centerBar' ? 150 : column.item === 'badge' ? 90 : first ? 140 : 100

/**
 * 表格与分组列表的画法：KatanaUI 的 DataGrid（列类型、等宽数字、行快捷操作与右键菜单都是它的）。目录的 schema 不变；
 * 行已经按 sortBy 排好（presorted），表头不能点着排。DataGrid 一张表一个滚动区，没有分组行，所以按节画：每节一张 fit 高度的表，
 * 节标题自己画；只有第一节画表头，后面的 hideHeader，列宽按比例撑满，各节对得齐。
 */
export function DataTable({
  columns,
  sections,
  reason,
  stale,
  empty,
  onRow,
  rowLabel,
  pick,
  className,
  headOnly,
}: {
  columns: readonly TableColumn[]
  sections: readonly TableSection[]
  reason?: string | Problem | null
  stale?: Stale | null
  empty?: string
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  pick?: CellPick
  className?: string
  /** 只画表头：加载态先画真表头，骨架占它下面的行区（#1234）。 */
  headOnly?: boolean
}) {
  const { t } = useLingui()
  useDisplayZone()
  const density = useTableDensity()
  const all = sections.flatMap((section) => section.rows)
  const key = JSON.stringify(columns)
  const scalesKey = columns
    .filter((column) => column.item === 'centerBar')
    .map((column) => `${column.key}:${columnScale(all, column.key)}`)
    .join()
  /* oxlint-disable react-hooks/exhaustive-deps -- key 与 scalesKey 就是 columns 与 all 的内容；对象每次渲染都是新的，列对象要稳定（DataGrid 的约定） */
  const grid = useMemo(() => {
    const scales = new Map(
      columns
        .filter((column) => column.item === 'centerBar')
        .map((column) => [column.key, columnScale(all, column.key)]),
    )
    return gridColumns(columns, scales, pick)
  }, [key, scalesKey, pick])
  /* oxlint-enable react-hooks/exhaustive-deps */
  const layout: GridColumnLayout[] = columns.map((column, i) => ({
    id: column.key,
    label: column.label,
    width: widthOf(column, i === 0),
    visible: true,
    // 横向滚动时第一列粘在左边（分组列表的各节各是一张表，不固定）。
    fixed: i === 0 && className !== 'kc-an-grouped',
    align: column.format && column.format !== 'text' ? 'end' : 'start',
  }))
  if (columns.length === 0) return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
  const rowProps = (item: Item): GridRowProps => ({
    ...(onRow && rowLabel ? { 'aria-label': rowLabel(item.row) } : {}),
    ...(item.muted ? { className: 'is-muted' } : {}),
  })
  const visible = sections
  const empty0 = sections.every((section) => section.rows.length === 0 && !section.title)
  return (
    <div className={`kc-an-table-wrap ${className ?? ''}`}>
      {stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />}
      {(visible.length === 0 || empty0) && (
        <>
          <DataGrid<Item>
            columns={grid}
            layout={layout}
            rows={[]}
            rowId={(item) => String(item.index)}
            label={t`表格`}
            presorted
            stretch
            fit
            density={density}
            interactive={false}
          />
          {!headOnly && (
            <p className={`kc-an-table-reason${reason ? ' is-unavailable' : ''}`}>
              {reason ? <ReasonText reason={reason} /> : empty || '—'}
            </p>
          )}
        </>
      )}
      {visible.map((section, s) => {
        const rows = section.rows.map((row, index): Item => ({ index, row, muted: section.muted ?? false }))
        return (
          <Fragment key={section.key}>
            {section.title}
            {rows.length > 0 && (
              <DataGrid<Item>
                columns={grid}
                layout={layout}
                rows={rows}
                rowId={(item) => `${section.key}:${item.index}`}
                label={t`表格`}
                presorted
                stretch
                fit
                density={density}
                maxHeight={Math.max(120, rows.length * TABLE_ROW_PX[density] + 40)}
                hideHeader={visible.slice(0, s).some((before) => before.rows.length > 0)}
                interactive={onRow !== undefined}
                onOpen={onRow ? (item) => onRow(item.row) : undefined}
                rowProps={rowProps}
                rowActions={
                  onRow
                    ? (item) =>
                        symbolMenu({
                          openChart: { label: t`联动到这一行`, onSelect: () => onRow(item.row) },
                        })
                    : undefined
                }
                classNames={{ root: 'kc-an-grid' }}
              />
            )}
          </Fragment>
        )
      })}
    </div>
  )
}

/** 按日分组的节：groupBy 是毫秒时间戳字段，行要已经排好，每到新的一天（显示时区）起一节。 */
export function daySections(rows: readonly TableRow[], field: string | undefined, zone: string): TableSection[] {
  if (!field) return [{ key: 'all', rows }]
  const sections: { day: string | null; rows: TableRow[] }[] = []
  for (const row of rows) {
    const stamp = row[field]
    const day = typeof stamp === 'number' && Number.isFinite(stamp) ? formatDate(stamp, zone) : null
    const last = sections.at(-1)
    if (last && last.day === day) last.rows.push(row)
    else sections.push({ day, rows: [row] })
  }
  return sections.map((section, i) => ({
    key: `d${i}`,
    rows: section.rows,
    title: section.day !== null ? <h4 className="kc-an-table-group">{section.day}</h4> : undefined,
  }))
}
