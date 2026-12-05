// SPDX-License-Identifier: AGPL-3.0-only
import { TABLE_ROW_PX, useTableDensity, type TableDensity } from './density'
import { useRowEnter } from './use-row-enter'
import { cnLabelsFor } from './cn-labels'
import { cnItemColumn, seatChipText, seatMoreText, SEATS_SHOWN } from './cn-columns'
import { parseSeatChips } from '@katanaview/market/cn-dragon-tiger-derived'
import { parseSpark } from '@katanaview/market/cn-pools-derived'
import { filledSteps, parseSteps } from '../step-series'
import { StepsCell } from './StepsCell'
import type { CnLabels } from '@katana-ui/react/cn'
import {
  DataGrid,
  DataGridHostProvider,
  type DataGridHost,
  type GridColumn,
  type GridColumnLayout,
  type GridRowProps,
} from '@katana-ui/react/blocks'
import { Sparkline, SymbolMark, symbolMenu } from '@katana-ui/react'
import type { SymbolRowActions } from '../functions'
import { useLingui } from '@lingui/react/macro'
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { formatDate } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { datasetZone, type DisplayZone } from '../../time/zone'
import { StaleNote } from '../../ui/StaleNote'
import { ReasonText } from '../../ui/ReasonText'
import { useGridCountTexts } from '../../ui/grid-texts'
import type { Problem } from '../../i18n/problem'
import { formatValue, plainText, type Stale } from '../format'
import { columnScale, ruleFor, type CellPick, type TableColumn, type TableRow } from '../table-rows'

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

/**
 * 列优先级（KatanaUI#122）：窄格放不下时从大数的先收。名称列（第一列）1、主数列（第一个数值列，没有数值列就是第二列）2，
 * 其余按声明顺序接着数；这两列同时标 compact（#117，compact 分量只留名字与一个主数）。
 * 依据：用户 2026-11-22 授权的实现决定（#2274）：名称 1、主数 2、其余按声明顺序。
 * 标了 pin 的列排在其余列前面（#2477）：这张表就是为它开的列（龙虎榜的席位、情绪历史的「缺什么」）写在最后也不先收。
 */
export function columnPriorities(columns: readonly TableColumn[]): { priority: number; core: boolean }[] {
  const main = columns.findIndex((column, i) => i > 0 && column.format !== undefined && column.format !== 'text')
  const mainAt = main >= 0 ? main : columns.length > 1 ? 1 : -1
  const rest = columns.map((column, i) => ({ column, i })).filter(({ i }) => i !== 0 && i !== mainAt)
  const order = [...rest.filter(({ column }) => column.pin), ...rest.filter(({ column }) => !column.pin)]
  const rank = new Map(order.map(({ i }, at) => [i, at + 3]))
  return columns.map((_, i) =>
    i === 0
      ? { priority: 1, core: true }
      : i === mainAt
        ? { priority: 2, core: true }
        : { priority: rank.get(i)!, core: false },
  )
}

/** 目录的列声明 → DataGrid 的列。数的写法仍是 formatValue（口径：加号、减号、紧凑写法不变），DataGrid 管对齐、等宽数字与行。 */
function gridColumns(
  columns: readonly TableColumn[],
  scales: ReadonlyMap<string, number>,
  pick: CellPick | undefined,
  zone: DisplayZone,
  cn: boolean,
  labels: CnLabels,
): GridColumn<Item>[] {
  const ranks = columnPriorities(columns)
  const build = (column: TableColumn): GridColumn<Item> => {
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
    const market = cnItemColumn<Item>(column, labels, linked)
    if (market) return market
    if (column.item === 'symbol')
      // 品种圆标加名称（#2477，照 TradingView 的成分表：每只票前一个圆标，2026-11-30 读板块页）：有徽标来源（LogoProvider）时是徽标，
      // 没有或取不到时是字母圆标（A 股代码没有字母，取名称首字）。这一列的值是名称；复制与导出只写名称。
      return {
        id: column.key,
        type: 'custom',
        text: (item) => plainText(read(item)),
        cell: (item) => {
          const name = plainText(read(item))
          // 代码带交易所后缀（603259.SH）时拆开：后缀当场所传，不然字母圆标会把后缀的字母（SH、SZ）当成品种的字母。
          const [code, venue] = plainText(item.row[column.codeKey ?? 'symbol']).split('.')
          if (!name) return '—'
          return (
            <span className="kc-an-symbol">
              {/* 圆标是装饰：名称就在旁边，读屏不念两遍。 */}
              <span className="kc-an-symbol-mark" aria-hidden="true">
                <SymbolMark symbol={code || undefined} venue={venue} name={name} size="sm" />
              </span>
              <span className="kc-an-symbol-name">{name}</span>
            </span>
          )
        },
      }
    if (column.item === 'spark')
      // 行里的迷你线（#2463）：值是数字数组的 JSON 文字（如 cn.ladder 的 spark 列），用 KatanaUI 的 Sparkline 画，线色按头尾涨跌。
      // 没有数（来源没接、这一行没有）写「—」。复制与导出写这列数本身。
      return {
        id: column.key,
        type: 'custom',
        text: (item) => parseSpark(read(item)).join(' '),
        cell: (item) => {
          const values = parseSpark(read(item))
          return values.length > 1 ? <Sparkline values={values} label={column.label} className="kc-an-spark" /> : '—'
        },
      }
    if (column.item === 'steps')
      // 台阶线（#2666，竞价走势）：一个值占一格、缺的格断开不插值，以 0 为基准分涨跌色（step-series.ts）；点它弹出大图（StepsCell）。
      // 格名来自 map（下标 → 名字，如 0 → 09:15），大图的标题取这一行 nameKey、codeKey 的字段（默认 name、symbol）。复制与导出写那串数，缺的写「—」。
      return {
        id: column.key,
        type: 'custom',
        text: (item) =>
          parseSteps(read(item))
            .map((value) => (value === null ? '—' : String(value)))
            .join(' '),
        cell: (item) => {
          const steps = parseSteps(read(item))
          if (filledSteps(steps) < 1) return '—'
          const code = plainText(item.row[column.codeKey ?? 'symbol'])
          return (
            <StepsCell
              steps={steps}
              label={column.label}
              name={plainText(item.row[column.nameKey ?? 'name']) || code}
              code={code ? (code.split('.')[0] ?? code) : null}
              slots={steps.map((_, at) => column.map?.[String(at)] ?? String(at + 1))}
            />
          )
        },
      }
    if (column.item === 'badge')
      return {
        id: column.key,
        type: 'custom',
        text: (item) => column.map?.[plainText(read(item))] ?? plainText(read(item)),
        cell: (item) => {
          const text = plainText(read(item))
          const tone = column.tones?.[text] ?? 'neutral'
          // 空串是「这一行本来就没有」（如竞价榜里昨日没涨停的票没有层级，#2666），留白，同文字列；null 才是取不到，写「—」。
          if (read(item) === '') return ''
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
      const cell = formatValue(value, format, { digits: column.digits, signed: column.signed, zone, cn })
      const unit = column.unitKey ? item.row[column.unitKey] : undefined
      return { cell, text: typeof value === 'number' && typeof unit === 'string' ? `${cell.text}${unit}` : cell.text }
    }
    const number = (item: Item) => {
      const value = read(item)
      return typeof value === 'number' && Number.isFinite(value) ? value : null
    }
    // 规则上色（column.rules）在最前：第一条满足的规则定色调，没有规则命中再按 toneVs 或数的正负。
    const toneFor = (item: Item) =>
      ruleFor(column.rules, number(item))?.tone ??
      (column.toneVs ? toneOf(read(item), item.row[column.toneVs]) : shown(item).cell.tone)
    const filled = column.rules?.some((rule) => rule.fill)
    const base: GridColumn<Item> = {
      id: column.key,
      type: 'number',
      text: (item) => shown(item).text,
      sort: (item) => number(item) ?? undefined,
      tone: toneFor,
      ...(filled
        ? {
            fill: (item: Item) => {
              const rule = ruleFor(column.rules, number(item))
              return rule?.fill && rule.tone !== 'muted' ? rule.tone : undefined
            },
          }
        : {}),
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
  }
  return columns.map((column, at) => {
    const rank = ranks[at]
    return { ...build(column), ...(rank ? { priority: rank.priority, ...(rank.core ? { compact: true } : {}) } : {}) }
  })
}

/** 估算宽度（没有画布时用，如服务端渲染、单测）：汉字一个字号宽，别的字符约 0.55 个。 */
const estimateWidth = (text: string, size: number): number => {
  let sum = 0
  for (const ch of text) sum += ch.charCodeAt(0) > 0x2e80 ? size : size * 0.55
  return sum
}

let canvas: CanvasRenderingContext2D | null | undefined

/** 量字：画布按 token 里的数据字号与无衬线字体（跟 DataGrid 的格子同一档）；取不到画布时退回估算。表头是 600 字重。 */
function textMeter(): { measure: (text: string, bold?: boolean) => number; em: number } {
  if (typeof document === 'undefined') return { measure: (text) => estimateWidth(text, 12), em: 12 }
  const style = getComputedStyle(document.documentElement)
  const size = style.getPropertyValue('--text-data-size').trim() || '12px'
  const family = style.getPropertyValue('--font-sans').trim() || 'sans-serif'
  const em = Number.parseFloat(size) || 12
  if (canvas === undefined) {
    try {
      canvas = document.createElement('canvas').getContext('2d')
    } catch {
      canvas = null
    }
  }
  const ctx = canvas
  if (!ctx) return { measure: (text) => estimateWidth(text, em), em }
  return {
    measure: (text, bold) => {
      ctx.font = `${bold ? '600 ' : ''}${size} ${family}`
      return ctx.measureText(text).width
    },
    em,
  }
}

/** 格子左右内距加 2px 余量（字体晚到、等宽数字比画布量的略宽）：看板里各 6px（board.css 收了一档），单放各 8px 再多留 4px。 */
const CELL_PAD: Readonly<Record<TableDensity, number>> = { compact: 14, default: 20 }
/** 条形列里数字最少占几个字符宽（kc-an-cell-num 的 min-width，看板里收到 6ch）。 */
const NUM_CH: Readonly<Record<TableDensity, number>> = { compact: 6, default: 7 }
/** 文字列的上限：长文别把别的列挤出去（格子放不下它时靠省略号）。 */
const TEXT_CAP = 260

/** 把多出来的宽度给末尾文字列时留的余量（像素）：量出来的宽与格子实际占的宽差几像素（滚动条、取整），不留会在放得下的边上来回收列。 */
const FILL_SLACK = 24

/**
 * 宽表的多余宽度（#2666 主会话评审：竞价榜在 1600 宽时列与列之间空出大块）：DataGrid 的 stretch 按列宽比例摊多出来的地方，
 * 数字列跟着变宽，数离表头、条离数都远了。末尾一列是文字列（题材、公告标题这类长文）时，多出来的宽度都给它，其余列按内容宽；
 * 末尾不是文字列、或量不了容器宽时照旧按比例摊。
 */
export function fillLast(columns: readonly TableColumn[], widths: number[], box: number | null | undefined): number[] {
  const last = columns.length - 1
  const tail = columns[last]
  if (!box || !tail || tail.item || (tail.format && tail.format !== 'text')) return widths
  const spare = box - widths.reduce((sum, width) => sum + width, 0) - FILL_SLACK
  return spare > 0 ? widths.map((width, at) => (at === last ? width + spare : width)) : widths
}

/**
 * 列宽按内容算：表头与本列所有格子里最长的字量出来，加内距；文字列至少放得下 4 个汉字，别的列不设下限（数不会比自己的字窄）。
 * 条形列加条与间距（看板里条 40px 加 6px 间距，单放时 56px 加 8px），徽标加徽标的内距。
 * DataGrid 的 stretch 是按这个宽度的比例分剩下的地方，所以放得下时多出来的空间按内容比例摊开，放不下才横向滚动。
 */
export function columnWidths(
  columns: readonly TableColumn[],
  grid: readonly GridColumn<Item>[],
  items: readonly Item[],
  density: TableDensity,
): number[] {
  const { measure, em } = textMeter()
  const pad = CELL_PAD[density]
  const barPx = density === 'compact' ? 36 : 64
  return columns.map((column, i) => {
    const head = measure(column.label, true)
    let cells = 0
    const text = grid[i]?.text
    if (text) for (const item of items) cells = Math.max(cells, measure(text(item)))
    // 条形列：数字最少占 7 个字符宽（kc-an-cell-num），条在它左边。
    if (column.item === 'bar' || column.item === 'centerBar')
      return Math.ceil(Math.max(head, Math.max(measure('0'.repeat(NUM_CH[density])), cells) + barPx) + pad)
    if (column.item === 'badge' || column.item === 'streak' || column.item === 'limitStatus' || column.item === 'board')
      return Math.ceil(Math.max(head, cells + 14) + pad)
    // 行里的迷你线：固定 72px（kc-an-spark 的宽），不按复制用的那串数量。
    if (column.item === 'spark' || column.item === 'steps') return Math.ceil(Math.max(head, 72) + pad)
    // 品种圆标加名称：名称的宽加圆标 18px 与 6px 间隔，受文字列的上限管。
    if (column.item === 'symbol') return Math.min(TEXT_CAP, Math.ceil(Math.max(head, cells + 24) + pad))
    // 一排席位（#2463）：宽度按屏幕上那一排小块量（简称加净额，每块 12px 内距、4px 字距、4px 间隔），不按复制用的全名量，也不受文字列的上限管：
    // 一行最多画 SEATS_SHOWN 个加一个「+N」，要一眼看全，放不下由表格横向滚动。
    if (column.item === 'seats') {
      let row = 0
      for (const item of items) {
        const chips = parseSeatChips(item.row[column.key])
        const shown = chips.slice(0, SEATS_SHOWN)
        const more = chips.length > shown.length ? measure(seatMoreText(chips.length - shown.length)) + 16 : 0
        const width = shown.reduce((total, chip) => total + measure(seatChipText(chip, column.map)) + 20, more)
        row = Math.max(row, width)
      }
      return Math.ceil(Math.max(head, row) + pad)
    }
    const widest = Math.max(head, cells)
    const isText = !column.format || column.format === 'text'
    const wide = Math.ceil(widest + pad)
    return isText ? Math.min(TEXT_CAP, Math.max(wide, Math.ceil(em * 4 + pad))) : wide
  })
}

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
  symbolOf,
  actions,
  pick,
  className,
  headOnly,
  exchangeZone,
  cn = false,
  containerWidth,
}: {
  columns: readonly TableColumn[]
  sections: readonly TableSection[]
  reason?: string | Problem | null
  stale?: Stale | null
  empty?: string
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  /** 这一行的品种编号（联动品种的表才有）：有了，行菜单里多出加自选、新建提醒（宿主给了的）与复制代码。 */
  symbolOf?: (row: TableRow) => string | undefined
  actions?: SymbolRowActions
  pick?: CellPick
  className?: string
  /** 只画表头：加载态先画真表头，骨架占它下面的行区（#1234）。 */
  headOnly?: boolean
  /** 这张表的钟点属于哪个交易所时区（TableData.exchangeZone）：时刻列默认按它写，全局显示时区选了别的才听全局的。 */
  exchangeZone?: string | null
  /** 这张表是 A 股的数据集（TableData.cn）：金额与紧凑写法写成万 / 亿。 */
  cn?: boolean
  /** 列优先级用的容器宽度（像素）：省略时 DataGrid 自己量；单测与服务端渲染量不了，由调用方给（KatanaUI#122 的 containerWidth）。 */
  containerWidth?: number
}) {
  const { t, i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale)
  // 显示时区变了要重画时间（决策记录 0023）。
  const zone = datasetZone(useDisplayZone(), exchangeZone ?? null)
  const density = useTableDensity()
  const gridHost: DataGridHost = { texts: useGridCountTexts() }
  const all = sections.flatMap((section) => section.rows)
  const wrap = useRef<HTMLDivElement>(null)
  // 表的可用宽度（只用来把多出来的宽度给末尾的文字列，见 fillLast）；量不了（单测、服务端渲染）时是 null，照旧按比例摊。
  const [boxWidth, setBoxWidth] = useState<number | null>(null)
  useEffect(() => {
    const element = wrap.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setBoxWidth(entry ? Math.floor(entry.contentRect.width) : null))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // 行的身份：每节的 key 加每行第一列的值；价格这类每秒变的值不在里面，所以只有换了哪些行才算变（use-row-enter.ts）。
  const first = columns[0]?.key
  useRowEnter(
    wrap,
    sections
      .map((section) => `${section.key}:${section.rows.map((row) => (first ? String(row[first]) : '')).join(',')}`)
      .join('|'),
  )
  const key = JSON.stringify(columns)
  const scalesKey = columns
    .filter((column) => column.item === 'centerBar')
    .map((column) => `${column.key}:${columnScale(all, column.key)}`)
    .join()
  /* oxlint-disable react-hooks/exhaustive-deps -- key 与 scalesKey 就是 columns 与 all 的内容；labels 按语言取、同一语言是同一个对象；对象每次渲染都是新的，列对象要稳定（DataGrid 的约定） */
  const grid = useMemo(() => {
    const scales = new Map(
      columns
        .filter((column) => column.item === 'centerBar')
        .map((column) => [column.key, columnScale(all, column.key)]),
    )
    return gridColumns(columns, scales, pick, zone, cn, labels)
  }, [key, scalesKey, pick, zone, cn, labels])
  /* oxlint-enable react-hooks/exhaustive-deps */
  const widths = fillLast(
    columns,
    columnWidths(
      columns,
      grid,
      all.map((row, index): Item => ({ index, row, muted: false })),
      density,
    ),
    containerWidth ?? boxWidth,
  )
  const layout: GridColumnLayout[] = columns.map((column, i) => ({
    id: column.key,
    label: column.label,
    width: widths[i] ?? 100,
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
  // 有两节以上带行时不收列：后面的节没有表头（hideHeader），收不了列，只有第一节收会对不齐。按日分组的表格与分组列表都是这样。
  const collapseColumns = visible.filter((section) => section.rows.length > 0).length <= 1
  const empty0 = sections.every((section) => section.rows.length === 0 && !section.title)
  return (
    <DataGridHostProvider value={gridHost}>
      <div ref={wrap} className={`kc-an-table-wrap ${className ?? ''}`}>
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
              collapseColumns={collapseColumns}
              containerWidth={containerWidth}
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
                  collapseColumns={collapseColumns}
                  containerWidth={containerWidth}
                  interactive={onRow !== undefined}
                  onOpen={onRow ? (item) => onRow(item.row) : undefined}
                  rowProps={rowProps}
                  rowActions={
                    onRow
                      ? (item) => {
                          const symbol = symbolOf?.(item.row)
                          const add = actions?.addToWatchlist
                          const alert = actions?.newAlert
                          return symbolMenu({
                            openChart: { label: t`联动到这一行`, onSelect: () => onRow(item.row) },
                            ...(symbol && add
                              ? {
                                  addToWatchlist: {
                                    label: t`加入自选「${add.list}」`,
                                    onSelect: () => add.run(symbol),
                                  },
                                }
                              : {}),
                            ...(symbol && alert
                              ? { newAlert: { label: t`新建提醒…`, onSelect: () => alert(symbol) } }
                              : {}),
                            ...(symbol
                              ? {
                                  copyCode: {
                                    label: t`复制代码`,
                                    onSelect: () => void navigator.clipboard?.writeText(symbol),
                                  },
                                }
                              : {}),
                          })
                        }
                      : undefined
                  }
                  classNames={{ root: 'kc-an-grid' }}
                />
              )}
            </Fragment>
          )
        })}
      </div>
    </DataGridHostProvider>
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
