// SPDX-License-Identifier: AGPL-3.0-only
import { TABLE_ROW_PX, useTableDensity, type TableDensity } from './density'
import { useInBoardCell } from './board-cell'
import { useRowEnter } from './use-row-enter'
import { cutSections, useRowBudget } from './use-row-budget'
import { useTableRoom } from './use-table-room'
import { revealRow, tableSymbols, useRowSequence } from './row-sequence'
import { fitColumns, type NameShrink } from './fit-columns'
import { cnLabelsFor } from './cn-labels'
import {
  cnItemColumn,
  DAY_STRIP_STEP,
  FULL_CHIPS,
  SEAT_LABEL_EM,
  SEAT_NAME_EM,
  seatChipLabel,
  seatMoreText,
  type ChipFit,
  poolItemColumn,
  THEMES_SHOWN,
} from './cn-columns'
import { stockTouches } from './dragon-tiger-cells'
import { parseSeatChips } from '@katanaview/market/cn-dragon-tiger-derived'
import { parseSpark } from '@katanaview/market/cn-pools-derived'
import type { CnLabels } from '@katana-ui/react/cn'
import {
  DataGrid,
  DataGridHostProvider,
  type DataGridHost,
  type GridColumn,
  type GridColumnLayout,
  type GridRowProps,
  type SortSpec,
} from '@katana-ui/react/blocks'
import { Sparkline, SymbolMark, symbolMenu } from '@katana-ui/react'
import type { SymbolRowActions } from '../functions'
import { useLingui } from '@lingui/react/macro'
import { Eye } from 'lucide-react'
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { formatDate } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { datasetZone, type DisplayZone } from '../../time/zone'
import { StaleNote } from '../../ui/StaleNote'
import { ReasonText } from '../../ui/ReasonText'
import { useGridCountTexts } from '../../ui/grid-texts'
import type { Problem } from '../../i18n/problem'
import { boardOf } from '../cn-pieces'
import { formatValue, plainText, type Stale } from '../format'
import { sameTheme } from '@katanaview/market/cn-themes'
import { useBoardFocus, useBoardStock, useRelated } from './board-focus'
import { useSymbolTheme } from './theme-icon'
import { StockLogo } from './StockLogo'
import { ThemeIcon } from './ThemeIcon'
import { columnScale, ruleFor, type CellPick, type TableColumn, type TagPick, type TableRow } from '../table-rows'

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
  // 标了 lead 的列顶替第一个数值列当主列（#2689：盘中异动的「信号」列，窄格里留名称与信号）。
  const lead = columns.findIndex((column, i) => i > 0 && column.lead)
  const main =
    lead > 0 ? lead : columns.findIndex((column, i) => i > 0 && column.format !== undefined && column.format !== 'text')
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

/** 涨跌幅那一格的底色到头对应的涨跌：主板一个涨停。只在「盘前盘中盘后」里画（theme-focus.css 的 .is-heat）。 */
const FULL_HEAT = 0.1

/** 目录的列声明 → DataGrid 的列。数的写法仍是 formatValue（口径：加号、减号、紧凑写法不变），DataGrid 管对齐、等宽数字与行。 */
function gridColumns(
  columns: readonly TableColumn[],
  scales: ReadonlyMap<string, number>,
  pick: CellPick | undefined,
  zone: DisplayZone,
  cn: boolean,
  labels: CnLabels,
  topicOf: ((symbol: string) => string | undefined) | null,
  fit: ChipFit = FULL_CHIPS,
  tags?: TagPick,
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
    const market = cnItemColumn<Item>(column, labels, linked, pick, fit, tags) ?? poolItemColumn<Item>(column)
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
          const symbol = plainText(item.row[column.codeKey ?? 'symbol'])
          const [code, venue] = symbol.split('.')
          if (!name) return '—'
          // 看板里（盘前盘中盘后）：有公司 logo 就画，没有时题材的图标比名称首字有用；指数、外盘不画。
          const topic = topicOf?.(symbol) ?? plainText(item.row.industry ?? '')
          return (
            <span className="kc-an-symbol">
              {/* 圆标是装饰：名称就在旁边，读屏不念两遍。 */}
              {topicOf ? (
                <StockLogo symbol={symbol}>{topic && <ThemeIcon name={topic} size={13} />}</StockLogo>
              ) : column.mark !== false ? (
                <span className="kc-an-symbol-mark" aria-hidden="true">
                  <SymbolMark symbol={code || undefined} venue={venue} name={name} size="sm" />
                </span>
              ) : null}
              {/* 名称列有上限时长名省略号，悬停看全名。 */}
              <span className="kc-an-symbol-name" title={name}>
                {name}
              </span>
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
        // 类型留 number（只换画法 cell）：DataGrid 按类型挑比较方式，custom 按文字比，表头点着排时负数、小数会排乱（#2689 实测）。
        ...base,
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
    // 看板里的涨跌幅一列都铺底色（样例的写法），声明了正负条的、没声明的一样。
    const heat =
      format === 'percent' && (column.item === 'centerBar' || (topicOf !== null && column.key === 'changePercent'))
    if (column.item === 'centerBar' || heat)
      return {
        // 类型留 number（只换画法 cell）：DataGrid 按类型挑比较方式，custom 按文字比，表头点着排时负数、小数会排乱（#2689 实测）。
        ...base,
        cell: (item) => {
          const value = number(item)
          if (value === null) return shown(item).text
          const share = Math.min(1, Math.abs(value) / (scales.get(column.key) ?? 1)) * 50
          return (
            <span
              className={`kc-an-cell-bars is-${toneFor(item) ?? 'flat'}${heat ? ' is-heat' : ''}`}
              style={{ '--heat': Math.min(1, Math.abs(value) / FULL_HEAT) } as CSSProperties}
            >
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

/**
 * 看板的格子里收掉整列没有值的列（#3124）：炸板池没有连板、全是主板时没有板块标，一整列「—」占地方不说事。
 * 第一列与钉住的列（pin）留着；一行都没有时照声明画表头。单开分析面板时不收。
 */
export function filledColumns(
  columns: readonly TableColumn[],
  rows: readonly TableRow[],
  compact = true,
): readonly TableColumn[] {
  if (rows.length === 0) return columns
  const blank = (column: TableColumn) => (row: TableRow) => {
    const value = row[column.key]
    if (column.item === 'board') {
      const kind = boardOf(value, column.nameKey ? row[column.nameKey] : undefined)
      return kind === null || kind === 'main'
    }
    return value === undefined || value === null || value === ''
  }
  const kept = columns.filter(
    (column, i) => i === 0 || column.pin || (!compact && !column.hideEmpty) || !rows.every(blank(column)),
  )
  return kept.length === columns.length ? columns : kept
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
/**
 * 「+N 列」胶囊让出的宽（px）：照 KatanaUI DataGrid 的 COLUMNS_TOGGLE_RESERVE（68，2026-11-22 文档站实测「+99 cols」65 取整，
 * blocks/data-grid/priority-columns.ts；它没从包出口导出）。
 */
const TOGGLE_RESERVE = 68

/**
 * 一排小块画几个（#2663）：表里有席位（seats）或票名小块（stocks）列时，从满的个数往下减，直到名称、主数与这一列加上「+N 列」胶囊
 * 放得进 available；席位至少一块（点开买卖前五的入口），票名小块可以是 0（只剩「N 只」按钮）。available 不是正数（还没量到）照满的画。
 * widthsOf 是按某个个数量出的各列宽（columnWidths）。
 */
export function fitChips(
  columns: readonly TableColumn[],
  widthsOf: (fit: ChipFit) => readonly number[],
  available: number,
): ChipFit {
  const at = columns.findIndex((column) => column.item === 'seats' || column.item === 'stocks')
  if (at < 0 || available <= 0) return FULL_CHIPS
  const key = columns[at]!.item === 'seats' ? 'seats' : 'stocks'
  const least = key === 'seats' ? 1 : 0
  const ranks = columnPriorities(columns)
  const core = columns.flatMap((_, i) => (i !== at && ranks[i]!.priority <= 2 ? [i] : []))
  for (let n = FULL_CHIPS[key]; n > least; n--) {
    const fit = { ...FULL_CHIPS, [key]: n }
    const widths = widthsOf(fit)
    const total = widths.reduce((sum, width) => sum + width, 0)
    if (total <= available) return fit
    if (core.reduce((sum, i) => sum + widths[i]!, widths[at]!) + TOGGLE_RESERVE <= available) return fit
  }
  return { ...FULL_CHIPS, [key]: least }
}

/**
 * 排序箭头占的宽：KatanaUI DataGrid 表头的箭头字（▲▼，caption 字号约 10px）加它和字之间的 4px。
 * 2026-12-23 在浏览器里看到「几天几板」排着时表头被挤成「▼ 几天...」，按这个宽补上后放得下。
 */
const SORT_MARK_PX = 14
/** 条形列里数字最少占几个字符宽（kc-an-cell-num 的 min-width，看板里收到 6ch）。 */
const NUM_CH: Readonly<Record<TableDensity, number>> = { compact: 6, default: 7 }
/** 文字列的上限：长文别把别的列挤出去（格子放不下它时靠省略号）。 */
const TEXT_CAP = 260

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
  /** 表头能点着排：排着的那一列表头前多一个箭头，每列表头都留出它的宽（SORT_MARK_PX），点哪列都不把表头的字挤成省略号。 */
  sortable = false,
  /** 条形列的小条画不画：看板的窄格（board.css 420px 那一档）把小条藏了，这时不给它留宽（#2878）。 */
  bars = true,
  fit: ChipFit = FULL_CHIPS,
): number[] {
  const { measure: measureText, em } = textMeter()
  const measure = (text: string, bold?: boolean) => measureText(text, bold) + (bold && sortable ? SORT_MARK_PX : 0)
  const pad = CELL_PAD[density]
  const barPx = !bars ? 0 : density === 'compact' ? 36 : 64
  return columns.map((column, i) => {
    const head = measure(column.label, true)
    let cells = 0
    const text = grid[i]?.text
    // 数值列等宽，只量最长的那几个：五千行一格一格量要一百多毫秒。
    const numeric = column.format !== undefined && column.format !== 'text'
    let longest = 0
    if (text)
      for (const item of items) {
        const written = text(item)
        if (numeric && written.length < longest) continue
        longest = written.length
        cells = Math.max(cells, measure(written))
      }
    // 条形列：数字最少占 7 个字符宽（kc-an-cell-num），条在它左边。
    if (column.item === 'bar' || column.item === 'centerBar')
      return Math.ceil(Math.max(head, Math.max(measure('0'.repeat(NUM_CH[density])), cells) + barPx) + pad)
    if (
      column.item === 'badge' ||
      column.item === 'streak' ||
      column.item === 'limitStatus' ||
      column.item === 'board' ||
      column.item === 'window'
    )
      return Math.ceil(Math.max(head, cells + 14) + pad)
    // 一排题材药丸：每个药丸的字加 12px 内距、4px 间隔，最多 THEMES_SHOWN 个加一个「+N」；受文字列的上限管（窄了药丸自己省略）。
    if (column.item === 'themes') {
      let row = 0
      for (const item of items) {
        const themes = (text?.(item) ?? '').split('+').filter((theme) => theme !== '')
        const shown = themes.slice(0, THEMES_SHOWN)
        const more = themes.length > shown.length ? measure(`+${themes.length - shown.length}`) + 16 : 0
        row = Math.max(
          row,
          shown.reduce((total, theme) => total + measure(theme) + 16, more),
        )
      }
      return Math.min(TEXT_CAP, Math.ceil(Math.max(head, row) + pad))
    }
    // 一排信号徽标：每枚两边内距 8px、之间隔 2px。
    if (column.item === 'signals') {
      let row = 0
      for (const item of items) {
        const ids = plainText(item.row[column.key]).split(',')
        row = Math.max(
          row,
          ids.reduce((total, id) => total + measure(column.map?.[id] ?? id) + 10, -2),
        )
      }
      // 徽标的宽是量准的，不留文字列那 4px 富余。
      return Math.ceil(Math.max(head, row) + pad - 4)
    }
    // 行里的迷你线：固定 72px（kc-an-spark 的宽），不按复制用的那串数量。
    if (column.item === 'spark') return Math.ceil(Math.max(head, 72) + pad)
    // 逐日小格（#2674）：按天数乘每格的宽，不按复制用的那串字量，也不受文字列的上限管。
    if (column.item === 'dayStrip') {
      let days = 0
      for (const item of items) days = Math.max(days, text ? text(item).length : 0)
      return Math.ceil(Math.max(head, days * DAY_STRIP_STEP) + pad)
    }
    // 品种圆标加名称：名称的宽加圆标 18px 与 6px 间隔，受文字列的上限管。
    if (column.item === 'symbol')
      return Math.min(
        column.maxWidth ?? TEXT_CAP,
        Math.ceil(Math.max(head, cells + (column.mark === false ? 0 : 24)) + pad),
      )
    // 一排席位（#2463）：宽度按屏幕上那一排小块量（简称加净额，每块 12px 内距、4px 字距、4px 间隔），不按复制用的全名量，也不受文字列的上限管：
    // 一行最多画 fit.seats 个加一个「+N」（格子窄时少画，见 fitChips）。
    // 营业部碰过的票（#2663）：「N 只」按钮加最多 fit.stocks 个票名小块，同 seats 按屏幕上那一排量。
    if (column.item === 'stocks') {
      let row = 0
      for (const item of items) {
        const touches = stockTouches(item.row[column.key])
        const shown = touches.slice(0, fit.stocks)
        const width = shown.reduce(
          (total, touch) => total + measure(touch.name) + 20,
          // 按钮上的字是「N 只」：数字加一个汉字宽，量成两个字符多一点（这里不放中文字面量）。
          touches.length > 0 ? measure(`${touches.length}MM`) + 20 : 0,
        )
        row = Math.max(row, width)
      }
      return Math.ceil(Math.max(head, row) + pad)
    }
    // 营业部名（#2663）：按 SEAT_NAME_EM 个字宽封顶，屏幕上多的省略。
    if (column.item === 'seatName') return Math.ceil(Math.max(head, Math.min(cells, SEAT_NAME_EM * em)) + pad)
    if (column.item === 'seats') {
      let row = 0
      for (const item of items) {
        const chips = parseSeatChips(item.row[column.key])
        const shown = chips.slice(0, fit.seats)
        const more = chips.length > shown.length ? measure(seatMoreText(chips.length - shown.length)) + 16 : 0
        // 小块只写名字，按 SEAT_LABEL_EM 个字宽封顶（屏幕上多的省略）。
        const width = shown.reduce(
          (total, chip) => total + Math.min(measure(seatChipLabel(chip, column.map)), SEAT_LABEL_EM * em) + 20,
          more,
        )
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
 * 名称列放得下最长的真实 A 股简称：证券简称最长 4 个汉字，风险警示的票前面再加「*ST」（沪深交易所的证券简称规则，待核对：
 * 2026-12-18 没读到交易所的原文，只有这条口径，#2878 主会话定）。按这一列的字体量这串字，不写死像素。
 */
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只拿来量宽、不上屏的字（四个汉字字宽一样，取哪个都行），不是界面文案
const LONGEST_SHORT_NAME = '*ST国国国国'

/**
 * 名称列（第一列）挤不下时缩到哪（#2878）：floor 放得下 LONGEST_SHORT_NAME，真名在它以内不省略；min 是省略以后最窄的宽，2 个字。
 * 都加内距，品种列再加圆标 18px 与 6px 间隔。第一列不是文字或品种列（数字、条形、徽标）时不缩，返回 null。
 */
function nameShrink(column: TableColumn | undefined, density: TableDensity): NameShrink | null {
  if (!column) return null
  const symbol = column.item === 'symbol'
  if (!symbol && !(column.item === undefined && (!column.format || column.format === 'text'))) return null
  const extra = CELL_PAD[density] + (symbol ? 24 : 0)
  const { measure, em } = textMeter()
  return { floor: Math.ceil(measure(LONGEST_SHORT_NAME) + extra), min: Math.ceil(em * 2 + extra) }
}

/** 「最后看的那只」还在表里才认它：刷新移出表之后，空格按键盘所在的行开。 */
export function stillListed(
  symbol: string | null,
  rows: readonly TableRow[],
  symbolOf: ((row: TableRow) => string | undefined) | undefined,
): string | null {
  return symbol !== null && rows.some((row) => symbolOf?.(row) === symbol) ? symbol : null
}

/**
 * 表格与分组列表的画法：KatanaUI 的 DataGrid（列类型、等宽数字、行快捷操作与右键菜单都是它的）。目录的 schema 不变；
 * 行已经按 sortBy 排好（presorted），表头不能点着排。DataGrid 一张表一个滚动区，没有分组行，所以按节画：每节一张 fit 高度的表，
 * 节标题自己画；只有第一节画表头，后面的 hideHeader，列宽按比例撑满，各节对得齐。
 */
const HIDDEN_NAMES_MAX_CHARS = 34

function summarizeHiddenNames(labels: readonly string[]): string {
  const full = labels.join(' · ')
  if (full.length <= HIDDEN_NAMES_MAX_CHARS) return full
  const limit = HIDDEN_NAMES_MAX_CHARS - 1
  const picked: string[] = []
  let len = 0
  for (const label of labels) {
    const next = picked.length === 0 ? label.length : len + 3 + label.length
    if (next > limit) break
    picked.push(label)
    len = next
  }
  if (picked.length === 0) return `${labels[0]!.slice(0, limit)}…`
  return `${picked.join(' · ')}…`
}

export function DataTable({
  columns: declared,
  sections,
  reason,
  stale,
  empty,
  onRow,
  opened,
  rowLabel,
  symbolOf,
  actions,
  pick,
  tags,
  className,
  headOnly,
  exchangeZone,
  cn = false,
  containerWidth,
  stretch = true,
  sort,
  onSortChange,
  fill = false,
}: {
  columns: readonly TableColumn[]
  sections: readonly TableSection[]
  reason?: string | Problem | null
  stale?: Stale | null
  empty?: string
  onRow?: (row: TableRow) => void
  /** 联动组当前的那一行（左边一道强调色，KatanaUI DataGrid 的 isOpened）；跟点过、键盘停着的行（选中样式）分开。 */
  opened?: (row: TableRow) => boolean
  rowLabel?: (row: TableRow) => string
  /** 这一行的品种编号（联动品种的表才有）：有了，行菜单里多出加自选、新建提醒（宿主给了的）与复制代码。 */
  symbolOf?: (row: TableRow) => string | undefined
  actions?: SymbolRowActions
  pick?: CellPick
  /** 信号徽标能点（只看这一类）。 */
  tags?: TagPick
  className?: string
  /** 只画表头：加载态先画真表头，骨架占它下面的行区（#1234）。 */
  headOnly?: boolean
  /** 这张表的钟点属于哪个交易所时区（TableData.exchangeZone）：时刻列默认按它写，全局显示时区选了别的才听全局的。 */
  exchangeZone?: string | null
  /** 这张表是 A 股的数据集（TableData.cn）：金额与紧凑写法写成万 / 亿。 */
  cn?: boolean
  /** 列优先级用的容器宽度（像素）：省略时 DataGrid 自己量；单测与服务端渲染量不了，由调用方给（KatanaUI#122 的 containerWidth）。 */
  containerWidth?: number
  /** 放得下时把多出来的宽按比例分给各列（默认）；false 时各列按内容宽、靠左排，余下的留白（列少的表不被拉满整宽）。 */
  stretch?: boolean
  /**
   * 点表头排序（#3004）：给了 onSortChange，第一张画表头的表头能点；每节的行在节里排（节的次序不动，照 TradingView 自选表的分组），
   * 用列自己的排序值（数列是数，A 股的几种格子是它们的排序值，文字列按字）。没有值的行不论正倒序都排在节尾。sort 由调用方存。
   */
  sort?: SortSpec | null
  onSortChange?: (next: SortSpec | null) => void
  /**
   * 撑满父级、自己滚动（#2689）：一节的表不按行数撑高，DataGrid 只画看得见的行（虚拟滚动），五千多行也不卡。父级要是有高度的 flex 列。
   */
  fill?: boolean
}) {
  const { t, i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale)
  // 显示时区变了要重画时间（决策记录 0023）。
  const zone = datasetZone(useDisplayZone(), exchangeZone ?? null)
  const density = useTableDensity()
  const inBoard = useInBoardCell()
  const gridHost: DataGridHost = { texts: useGridCountTexts() }
  // 只有一节的表按行数组的身份留着：排序、联动这类重画不把五千行再量一遍（#2689）。
  const source = sections.length === 1 ? sections[0]!.rows : sections
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- source 就是 sections 的内容
  const all = useMemo(() => sections.flatMap((section) => section.rows), [source])
  const columns =
    density === 'compact' || declared.some((column) => column.hideEmpty)
      ? filledColumns(declared, all, density === 'compact')
      : declared
  const wrap = useRef<HTMLDivElement>(null)
  // 容器宽（#2663）：席位、票名小块一排画几个按它算（fitChips）。只在表里有这两种列时量。
  const chipped = columns.some((column) => column.item === 'seats' || column.item === 'stocks')
  const [hostWidth, setHostWidth] = useState(0)
  useEffect(() => {
    const node = wrap.current
    if (!chipped || !node) return
    // 下一帧再记：在回调里直接改宽会让这一帧重新排版，浏览器报「ResizeObserver loop completed with undelivered notifications」。
    let frame = 0
    const observer = new ResizeObserver(([entry]) => {
      cancelAnimationFrame(frame)
      const width = Math.round(entry?.contentRect.width ?? 0)
      frame = requestAnimationFrame(() => setHostWidth(width))
    })
    observer.observe(node)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [chipped])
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
  const topicOf = useSymbolTheme()
  const base = useMemo(() => {
    const scales = new Map(
      columns
        .filter((column) => column.item === 'centerBar')
        .map((column) => [column.key, columnScale(all, column.key)]),
    )
    return gridColumns(columns, scales, pick, zone, cn, labels, topicOf, FULL_CHIPS, tags)
  }, [key, scalesKey, pick, zone, cn, labels, topicOf, tags])
  const items = all.map((row, index): Item => ({ index, row, muted: false }))
  const sortable = onSortChange !== undefined
  // 条形列的小条画不画：看板窄格里 board.css 把它藏起来，同一档把 --kc-an-bars 设成 none，这里读它（420 只写在样式表一处）。
  const [bars, setBars] = useState(true)
  // 席位、票名小块一排画几个：按容器宽算（fitChips）；量宽只用各列的 text，跟画几个无关，所以先用满个数的列量。
  const chips = fitChips(
    columns,
    (chips) => columnWidths(columns, base, items, density, sortable, bars, chips),
    containerWidth ?? hostWidth,
  )
  const full = chips.seats === FULL_CHIPS.seats && chips.stocks === FULL_CHIPS.stocks
  const grid = useMemo(() => {
    if (full) return base
    const scales = new Map(
      columns
        .filter((column) => column.item === 'centerBar')
        .map((column) => [column.key, columnScale(all, column.key)]),
    )
    return gridColumns(columns, scales, pick, zone, cn, labels, topicOf, chips, tags)
  }, [base, full, chips.seats, chips.stocks])
  /* oxlint-enable react-hooks/exhaustive-deps */
  // 看板选中了题材时，有关的票在每一节里排前面，其余变暗跟在后面（#3124）；一行都不去掉。
  const related = useRelated()
  const ordered = sections.map((section) => ({
    ...section,
    rows: related.first(sort ? sortedRows(section.rows, grid, sort) : section.rows, (row) => row),
  }))
  // 看板的格子里一行一个板块时，点一行是选这个板块（再点取消），选中了把别的行变暗；表里没有选中的那个就不变暗（#3124）。
  const focus = useBoardFocus()
  // 只有一节的长表在看板格子里收到格子剩下的高（use-table-room.ts）；几节叠着的（按板数、按日分组）由格子滚，滚到哪挂到哪（use-row-budget.ts）。
  const only = ordered.length === 1 ? ordered[0] : undefined
  const fullHeight = Math.max(120, (only?.rows.length ?? 0) * TABLE_ROW_PX[density] + 40)
  const room = useTableRoom(wrap, fullHeight, inBoard && !fill && only !== undefined)
  const rowOf = (symbol: string) =>
    wrap.current?.querySelector<HTMLElement>(`.k-grid-row[data-symbol="${CSS.escape(symbol)}"]`) ?? null
  const stacked = inBoard && !fill && only === undefined
  const { budget, all: mountAll } = useRowBudget(wrap, TABLE_ROW_PX[density], stacked)
  /** 要找的行滚在外面、没挂着：先把表滚到它那儿，下一帧虚拟列表就把它挂上。几节叠着的表全挂上再滚过去。 */
  const bringIn = (symbol: string) => {
    if (stacked && budget !== Number.POSITIVE_INFINITY) {
      mountAll()
      requestAnimationFrame(() => {
        const row = rowOf(symbol) ?? wrap.current?.querySelector<HTMLElement>('.k-grid-row.is-opened')
        if (row) revealRow(row)
      })
      return
    }
    const at = only?.rows.findIndex((row) => symbolOf?.(row) === symbol) ?? -1
    const scroller = wrap.current?.querySelector<HTMLElement>('.k-grid-scroll')
    if (at < 0 || !scroller) return
    scroller.scrollTop = Math.max(0, (at + 1) * TABLE_ROW_PX[density] - scroller.clientHeight / 2)
  }
  // 品种详情的上一只 / 下一只（#2843）：联动品种的表把此刻显示的顺序报上去（行已经排好、筛好，presorted；点表头排过的按排过的；节按屏幕从上到下）。
  // 当前品种那一行标成打开着的（DataGrid 的 isOpened：左边一道强调线，同自选）。
  const { current, touch, preview } = useRowSequence(
    onRow && symbolOf && !headOnly && !focus ? tableSymbols(ordered, symbolOf) : null,
    wrap,
    '.k-grid-row.is-opened',
    bringIn,
  )
  // 个股预览（#2985，宿主接了才有）：行尾的预览钮、右键菜单、双击行、行上按空格；关掉后最后看的那一行滚进视野并拿到焦点。
  const canPreview = preview !== undefined && symbolOf !== undefined
  // 关掉预览时最后看的那只：那一行标成选中（DataGrid 的选中底色），滚进视野，焦点回到表上；点了别的行就清掉。
  // DataGrid 的选择是它自己管的（没有受控的 cursor），所以这一行的选中由这里经 rowProps 画，键盘所在的行不跟过去（应在 KatanaUI 加受控 cursor）。
  const [returned, setReturned] = useState<string | null>(null)
  useEffect(() => {
    if (returned === null) return
    const land = (row: HTMLElement) => {
      revealRow(row)
      row.closest<HTMLElement>('[tabindex]')?.focus({ preventScroll: true })
    }
    const row = rowOf(returned)
    if (row) return land(row)
    bringIn(returned)
    const frame = requestAnimationFrame(() => {
      const late = rowOf(returned)
      if (late) land(late)
    })
    return () => cancelAnimationFrame(frame)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 只在换了最后看的那只时滚一次；行情重画不把用户滚开的表拉回来
  }, [returned])
  const showPreview = (symbol: string) => preview?.open(symbol, rowOf(symbol), setReturned)
  // 双击：事件落在行上，往上找；键盘：焦点在表格容器上，键盘所在的行由 aria-activedescendant 指着（同 RpsBoardView 的定位）。
  const previewFrom = (target: EventTarget, keyboard = false) => {
    const active = keyboard ? (target as Element).getAttribute?.('aria-activedescendant') : null
    const from = active ? document.getElementById(active) : (target as HTMLElement)
    // 刚从预览回来：标着选中的是最后看的那只，键盘开的也是它（键盘所在的行还停在打开前；一挪就清掉，见下面的 onCursorChange）。
    const symbol =
      (keyboard && stillListed(returned, all, symbolOf)) ||
      from?.closest<HTMLElement>('.k-grid-row[data-symbol]')?.dataset.symbol
    if (symbol) showPreview(symbol)
    return symbol !== undefined
  }
  const themeOf = (row: TableRow) => (focus ? plainText(row[focus.field]) : '')
  const focused = (row: TableRow) => focus !== null && sameTheme(themeOf(row), focus.name)
  const dimmed = all.some(focused)
  const open = focus
    ? (row: TableRow) => focus.pick(focused(row) ? '' : themeOf(row))
    : onRow
      ? (row: TableRow) => {
          touch()
          setReturned(null)
          onRow(row)
        }
      : undefined
  // 看板里「当前选中」只有一只：右栏那只。各表都跟它，不按自己最后点过的那行。
  const stock = useBoardStock()
  const marked = stock ?? current
  const isOpened = opened
    ? (item: Item) => opened(item.row)
    : marked !== null && symbolOf
      ? (item: Item) => symbolOf(item.row) === marked
      : undefined
  // 表的可用宽：量外面这层（各节的表与它同宽）；调用方给了 containerWidth（单测、服务端渲染）就用它。
  const [measured, setMeasured] = useState(0)
  useLayoutEffect(() => {
    const node = wrap.current
    if (!node) return
    const read = () => {
      setBars(getComputedStyle(node).getPropertyValue('--kc-an-bars').trim() !== 'none')
      if (containerWidth === undefined) setMeasured(node.clientWidth)
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(node)
    return () => observer.disconnect()
  }, [containerWidth])
  // 有两节以上带行时 DataGrid 不收列：后面的节没有表头（hideHeader），收不了列，只有第一节收会对不齐。按日分组的表格与分组列表都是这样；
  // 这种表由 fitColumns 收，各节收同样的列（没有「+N 列」胶囊，表上面写一行收了哪几列，放大格子就回来）。
  const collapseColumns = sections.filter((section) => section.rows.length > 0).length <= 1
  /* oxlint-disable react-hooks/exhaustive-deps -- key 就是 columns 的内容 */
  const natural = useMemo(() => {
    const items = all.map((row, index): Item => ({ index, row, muted: false }))
    return columnWidths(columns, grid, items, density, sortable, bars, chips)
  }, [key, grid, all, density, sortable, bars, chips.seats, chips.stocks])
  /* oxlint-enable react-hooks/exhaustive-deps */
  const fit = fitColumns(
    natural,
    columnPriorities(columns).map((rank) => rank.priority),
    new Set(columns.flatMap((column, i) => (column.pin ? [i] : []))),
    nameShrink(columns[0], density),
    containerWidth ?? measured,
    !collapseColumns,
  )
  // 分组的表收了列没有「+N 列」胶囊（DataGrid 不参与），在表上面写一行说收了哪几列；列多时截断显示、全量放悬停提示。
  const hiddenCount = fit.hidden.size
  const hiddenLabels = columns.flatMap((column, i) => (fit.hidden.has(i) ? [column.label] : []))
  const formatHiddenNote = (hiddenCount: number, hiddenNames: string) => t`+${hiddenCount} 列没显示：${hiddenNames}`
  const hiddenNoteTitle = hiddenCount > 0 ? formatHiddenNote(hiddenCount, hiddenLabels.join(' · ')) : null
  const hiddenNote = hiddenCount > 0 ? formatHiddenNote(hiddenCount, summarizeHiddenNames(hiddenLabels)) : null
  const layout: GridColumnLayout[] = columns.map((column, i) => ({
    id: column.key,
    label: column.label,
    width: fit.widths[i] ?? 100,
    visible: !fit.hidden.has(i),
    // 横向滚动时第一列粘在左边（分组列表的各节各是一张表，不固定）。
    fixed: i === 0 && className !== 'kc-an-grouped',
    align: column.format && column.format !== 'text' ? 'end' : 'start',
  }))
  if (columns.length === 0)
    return (
      <p className="kc-an-table-reason">
        <ReasonText reason={reason} />
      </p>
    )
  const rowProps = (item: Item): GridRowProps => ({
    ...(focus
      ? {
          'aria-label': t`整屏亮出「${themeOf(item.row)}」`,
          'aria-current': focused(item.row),
          'data-focused': focused(item.row) || undefined,
        }
      : onRow && rowLabel
        ? { 'aria-label': rowLabel(item.row) }
        : {}),
    ...related.mark(item.row),
    ...(symbolOf?.(item.row) ? { 'data-symbol': symbolOf(item.row) } : {}),
    ...(item.muted || (dimmed && !focused(item.row)) || (returned !== null && symbolOf?.(item.row) === returned)
      ? {
          className: [
            item.muted || (dimmed && !focused(item.row)) ? 'is-muted' : '',
            returned !== null && symbolOf?.(item.row) === returned ? 'is-selected' : '',
          ]
            .filter(Boolean)
            .join(' '),
        }
      : {}),
  })
  const { shown: visible, rest } = cutSections(ordered, budget)
  const empty0 = ordered.every((section) => section.rows.length === 0 && !section.title)
  return (
    <DataGridHostProvider value={gridHost}>
      <div
        ref={wrap}
        data-follow={(stock !== null && symbolOf !== undefined) || undefined}
        className={`kc-an-table-wrap ${className ?? ''}`}
        // fill：撑满父级的 flex 列，表在剩下的高里自己滚（DataGrid 不 fit 时撑满它的父级）。
        style={
          fill
            ? { display: 'flex', flex: '1 1 auto', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }
            : undefined
        }
        // 用键盘进到表里就全挂上：方向键、End 要走得到最后一行。
        onFocus={stacked ? (event) => event.target.matches(':focus-visible') && mountAll() : undefined}
        // 先用鼠标点了一行、再按键：焦点早就在表里，不会再报一次。赶在表自己处理这个键之前同步挂全，End 才到得了底。
        onKeyDownCapture={stacked && budget !== Number.POSITIVE_INFINITY ? () => flushSync(mountAll) : undefined}
        onDoubleClick={canPreview ? (event) => previewFrom(event.target) : undefined}
        onKeyDown={
          canPreview
            ? (event) => {
                if (preview?.isKey(event) && previewFrom(event.target, true)) event.preventDefault()
              }
            : undefined
        }
      >
        {stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />}
        {hiddenNote && (
          <p className="kc-an-table-reason kc-an-table-hidden" title={hiddenNoteTitle ?? hiddenNote}>
            {hiddenNote}
          </p>
        )}
        {(visible.length === 0 || empty0) && (
          <>
            <DataGrid<Item>
              columns={grid}
              layout={layout}
              rows={[]}
              rowId={(item) => String(item.index)}
              label={t`表格`}
              presorted
              stretch={stretch}
              fit
              density={density}
              interactive={false}
              collapseColumns={collapseColumns}
              containerWidth={containerWidth}
            />
            {!headOnly && (
              <p className={`kc-an-table-reason${reason ? ' is-unavailable' : ''}`}>
                {!reason && empty ? empty : <ReasonText reason={reason} />}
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
                  stretch={stretch}
                  fit={!fill}
                  density={density}
                  {...(fill
                    ? {}
                    : { maxHeight: only ? room : Math.max(120, rows.length * TABLE_ROW_PX[density] + 40) })}
                  hideHeader={visible.slice(0, s).some((before) => before.rows.length > 0)}
                  {...(onSortChange && !visible.slice(0, s).some((before) => before.rows.length > 0)
                    ? { sort: sort ?? null, onSortChange }
                    : {})}
                  collapseColumns={collapseColumns}
                  containerWidth={containerWidth}
                  interactive={open !== undefined}
                  onOpen={open ? (item) => open(item.row) : undefined}
                  rowState={{ isOpened: isOpened }}
                  rowProps={rowProps}
                  onCursorChange={() => setReturned(null)}
                  rowActions={
                    open
                      ? (item) => {
                          const symbol = symbolOf?.(item.row)
                          const add = actions?.addToWatchlist
                          const alert = actions?.newAlert
                          const menu = symbolMenu({
                            openChart: { label: t`联动到这一行`, onSelect: () => open(item.row) },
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
                          // 预览排第一：行尾悬停只出前三颗带图标的，预览是这张表的主操作（双击、空格同它）。
                          return symbol && canPreview
                            ? [
                                {
                                  key: 'preview',
                                  label: t`预览个股`,
                                  icon: <Eye size={14} aria-hidden />,
                                  shortcut: preview?.shortcut,
                                  onSelect: () => showPreview(symbol),
                                },
                                ...menu,
                              ]
                            : menu
                        }
                      : undefined
                  }
                  classNames={{ root: 'kc-an-grid' }}
                />
              )}
            </Fragment>
          )
        })}
        {rest > 0 && <div aria-hidden="true" style={{ height: rest * TABLE_ROW_PX[density] }} />}
      </div>
    </DataGridHostProvider>
  )
}

const collator = new Intl.Collator('zh-CN', { numeric: true })

/** 一节的行按一列排（DataTable 的 sort）：列的排序值，没有就按它写出来的字；没有值的排在最后。纯函数，不改原数组。 */
export function sortedRows(
  rows: readonly TableRow[],
  grid: readonly GridColumn<Item>[],
  sort: SortSpec,
): readonly TableRow[] {
  const column = grid.find((item) => item.id === sort.id)
  if (!column) return rows
  const keyOf = (row: TableRow, index: number): string | number | undefined => {
    const item: Item = { index, row, muted: false }
    const key = column.sort ? column.sort(item) : column.text?.(item)
    return key === '' || key === '—' ? undefined : key
  }
  const keyed = rows.map((row, index) => ({ row, key: keyOf(row, index), index }))
  const sign = sort.desc ? -1 : 1
  keyed.sort((a, b) => {
    if (a.key === undefined || b.key === undefined)
      return a.key === b.key ? a.index - b.index : a.key === undefined ? 1 : -1
    const order =
      typeof a.key === 'number' && typeof b.key === 'number'
        ? a.key - b.key
        : collator.compare(String(a.key), String(b.key))
    return order * sign || a.index - b.index
  })
  return keyed.map((item) => item.row)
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
