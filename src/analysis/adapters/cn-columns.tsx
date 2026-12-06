// SPDX-License-Identifier: AGPL-3.0-only
import type { GridColumn } from '@katana-ui/react/blocks'
import {
  BOARD_LIMIT_PERCENT,
  BoardMark,
  LIMIT_STATUS_ORDER,
  LimitStatus,
  StreakBadge,
  streakSortKey,
  streakText,
  type CnLabels,
  type LimitStatusKey,
} from '@katana-ui/react/cn'
import type { ReactNode } from 'react'
import { parseSeatChips, type SeatChip } from '@katanaview/market/cn-dragon-tiger-derived'
import { cnAmountText, plainText } from '../format'
import { boardOf, streakOf } from '../cn-pieces'
import type { TableColumn, TableRow } from '../table-rows'

// 目录表格的 A 股列（#2194）：连板（streak）、涨停状态（limitStatus）、板块标（board）；龙虎榜的一排席位（seats，#2463）。
// 钉住的 KatanaUI（2bd1bc2）的 DataGrid 有 streak 与 limitStatus 两种列类型，没有 board 与 cnAmount（KatanaUI#151，在 v0.4.0 里）；
// 这三种这里统一画成 custom 列：值认不出时（人气榜的标签「持续上榜」不是连板、梯队的状态「没涨停」不是涨停状态）照原文写、不写「—」，原生列类型做不到这一点。
// 升到 KatanaUI v0.4.0 后 board 换成原生 board 列、金额换成原生 cnAmount 列（#2352）：改这个文件与 analysis/format.ts 的 cnAmountText 两处。

type Item = { row: TableRow }

/** 一个席位在屏幕上写什么：营业部写简称（没有就写全名），机构、北向按类别写（文字由列的 map 给）。 */
export const seatChipLabel = (chip: SeatChip, map?: Readonly<Record<string, string>>): string =>
  chip.kind === 'branch' ? chip.short || chip.seat : (map?.[chip.kind] ?? chip.kind)
const seatChipAmount = (chip: SeatChip): string => (chip.net === null ? '—' : cnAmountText(chip.net, true))
/**
 * 一行里画几个席位：复盘吧龙虎榜的个股行最多列 4 个（84x.cn/t/white?view=lhb，2026-11-29 读，57 行里没有超过 4 个的）。
 * 多出来的不悄悄丢：后面跟一个「+N」，悬停写出是哪几个；复制与导出仍是全部。
 */
export const SEATS_SHOWN = 4
/** 「+N」那一块上的字。 */
export const seatMoreText = (hidden: number): string => `+${hidden}`
/** 小块上的整段字（简称加净额）：画的时候用，量列宽也用，两处对得上。 */
export const seatChipText = (chip: SeatChip, map?: Readonly<Record<string, string>>): string =>
  `${seatChipLabel(chip, map)} ${seatChipAmount(chip)}`

const isLimitStatus = (value: string): value is LimitStatusKey =>
  (LIMIT_STATUS_ORDER as readonly string[]).includes(value)

/** A 股的几种列（连板、涨停状态、板块标、席位、逐日小格）的 DataGrid 列；不是这几种返回 null（由 DataTable 照原样画）。linked 是联动按钮的包装（点这一格写联动通道）。 */
export function cnItemColumn<R extends Item>(
  column: TableColumn,
  labels: CnLabels,
  linked: (content: ReactNode, text: string) => ReactNode,
): GridColumn<R> | null {
  const read = (item: R): unknown => item.row[column.key]
  if (column.item === 'streak') {
    return {
      id: column.key,
      type: 'custom',
      text: (item) => {
        const streak = streakOf(read(item))
        return streak === null ? plainText(read(item)) : streakText(streak, labels.streak)
      },
      sort: (item) => streakSortKey(streakOf(read(item))),
      cell: (item) => {
        const streak = streakOf(read(item))
        const text = plainText(read(item))
        if (streak !== null) return linked(<StreakBadge streak={streak} labels={labels.streak} />, text)
        return text || '—'
      },
    }
  }
  if (column.item === 'limitStatus') {
    const written = (item: R) => {
      const value = plainText(read(item))
      return column.map?.[value] ?? value
    }
    return {
      id: column.key,
      type: 'custom',
      text: (item) => {
        const value = plainText(read(item))
        return isLimitStatus(value) ? labels.limitStatus.status[value] : written(item)
      },
      sort: (item) => {
        const value = plainText(read(item))
        return isLimitStatus(value) ? LIMIT_STATUS_ORDER.indexOf(value) : undefined
      },
      cell: (item) => {
        const value = plainText(read(item))
        if (isLimitStatus(value)) return linked(<LimitStatus status={value} labels={labels.limitStatus} />, value)
        // 不是涨停状态的（梯队里昨天的票今天没接上：没涨停）写成淡字，不画胶囊。
        return written(item) ? <span className="kc-an-cell-muted">{written(item)}</span> : '—'
      },
    }
  }
  if (column.item === 'board') {
    const kind = (item: R) => boardOf(read(item), column.nameKey ? item.row[column.nameKey] : undefined)
    return {
      id: column.key,
      type: 'custom',
      // 复制与导出写板块名（主板也写），屏幕上主板不画标（BoardMark 的默认）。
      text: (item) => {
        const value = kind(item)
        return value === null ? '' : labels.board.kind[value]
      },
      sort: (item) => {
        const value = kind(item)
        return value === null ? undefined : BOARD_LIMIT_PERCENT[value]
      },
      cell: (item) => <BoardMark kind={kind(item)} labels={labels.board} />,
    }
  }
  if (column.item === 'seats') {
    // 龙虎榜的一排席位（#2463）：值是席位数组的 JSON 文字（cn.dragonTigerStocks 的 seats 列）。一个席位一个小块：机构、北向按类别写（文字由 map 给），
    // 营业部写简称；后面是净额，净买涨色、净卖跌色。照复盘吧龙虎榜个股行的席位一排（2026-11-29 读），它的游资外号我们没有。
    // 复制、导出与读屏拿到的是写全的文字（席位全名与净额），不因为屏幕上写简称就少。
    const chips = (item: R) => parseSeatChips(read(item))
    const labelOf = (chip: SeatChip) => seatChipLabel(chip, column.map)
    const amount = seatChipAmount
    return {
      id: column.key,
      type: 'custom',
      text: (item) =>
        chips(item)
          .map((chip) => `${chip.kind === 'branch' ? chip.seat : labelOf(chip)} ${amount(chip)}`)
          .join('; '),
      sort: (item) => chips(item).length,
      cell: (item) => {
        const all = chips(item)
        if (all.length === 0) return '—'
        const list = all.slice(0, SEATS_SHOWN)
        const rest = all.slice(SEATS_SHOWN)
        return (
          <span className="kc-an-seats">
            {list.map((chip, at) => (
              <span
                // 同一只票里席位可以重名（几家机构专用），所以键带上位置。
                key={`${chip.seat}:${at}`}
                className={`kc-an-badge is-${chip.net === null || chip.net === 0 ? 'neutral' : chip.net > 0 ? 'up' : 'down'}`}
                title={chip.seat}
              >
                {labelOf(chip)} <span className="kc-an-seat-net">{amount(chip)}</span>
              </span>
            ))}
            {rest.length > 0 ? (
              <span
                className="kc-an-badge is-neutral"
                title={rest.map((chip) => `${chip.seat} ${amount(chip)}`).join('\n')}
              >
                {seatMoreText(rest.length)}
              </span>
            ) : null}
          </span>
        )
      },
    }
  }
  if (column.item === 'signals') {
    // 盘中异动的信号（#2689，TSP A03）：值是按优先级逗号连起来的编号（limitUp,newHigh,volumeSurge），一种一个胶囊并排。
    // 胶囊是 KatanaUI A 股件包的（用户 2026-12-06：分析视图用组件库搭）：涨停、炸板、跌停直接用 LimitStatus（封板一族涨色、炸板警示、跌停跌色）；
    // 另外四种件包里没有现成的件，用同一套胶囊皮（.k-cn-chip，按 data-tone 着色：翘板、新高涨色，新低跌色，放量中性），这里不写样式。
    // 名字由列的 map 给、色调由 tones 给。排序按最高信号的优先级（编号在 map 里的次序）。
    const ids = (item: R) =>
      plainText(read(item))
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id !== '')
    const order = Object.keys(column.map ?? {})
    const nameOf = (id: string) => column.map?.[id] ?? id
    const limitKey: Readonly<Record<string, LimitStatusKey>> = {
      limitUp: 'sealed',
      broken: 'broken',
      limitDown: 'limitDown',
    }
    // 涨停、跌停写信号的名字（「涨停」不写件默认的「封板」：这一列说的是此刻的价，不是封没封住）。
    const limitLabels = {
      ...labels.limitStatus,
      status: {
        ...labels.limitStatus.status,
        sealed: nameOf('limitUp'),
        broken: nameOf('broken'),
        limitDown: nameOf('limitDown'),
      },
    }
    return {
      id: column.key,
      type: 'custom',
      text: (item) => ids(item).map(nameOf).join(' '),
      sort: (item) => {
        const first = ids(item)[0]
        return first === undefined ? undefined : order.indexOf(first)
      },
      cell: (item) => {
        const all = ids(item)
        if (all.length === 0) return '—'
        return (
          // 并排不换行（行高固定）：用席位列那一排的排布（.kc-an-seats）。
          <span className="kc-an-seats">
            {all.map((id) => {
              const status = limitKey[id]
              if (status) return <LimitStatus key={id} status={status} labels={limitLabels} />
              const tone = column.tones?.[id]
              return (
                <span key={id} className="k-cn-chip k-cn-limit" data-tone={tone === 'neutral' ? undefined : tone}>
                  {nameOf(id)}
                </span>
              )
            })}
          </span>
        )
      },
    }
  }
  if (column.item === 'dayStrip') {
    // 逐日的一排小格（#2674，RPS 强度的池回溯；复盘吧 Z96「池回溯 30 个交易日」）：值是一串字，一天一个，从早到晚——
    // 1 实格（在池，涨色，跟涨跌配色走）、0 淡格（不在）、- 虚线框（那天判不了：存档缺、没行情），不画成「不在」。
    // 三种的名字由列的 map 给（{ "1": "在池", "0": "不在池", "-": "缺数" }），读屏念每种几天；复制与导出写那串字本身。
    const marks = (item: R) =>
      Array.from(plainText(read(item))).filter((mark) => mark === '1' || mark === '0' || mark === '-')
    return {
      id: column.key,
      type: 'custom',
      text: (item) => marks(item).join(''),
      sort: (item) => marks(item).filter((mark) => mark === '1').length,
      cell: (item) => {
        const all = marks(item)
        if (all.length === 0) return '—'
        const count = (mark: string) => all.filter((value) => value === mark).length
        const said = (['1', '0', '-'] as const)
          .filter((mark) => count(mark) > 0)
          .map((mark) => `${column.map?.[mark] ?? mark} ${count(mark)}`)
          .join(' · ')
        return (
          <span className="kc-an-daystrip" role="img" aria-label={said} title={said}>
            {all.map((mark, at) => (
              <span
                key={at}
                className={`kc-an-daystrip-day ${mark === '1' ? 'is-in' : mark === '0' ? 'is-out' : 'is-missing'}`}
              />
            ))}
          </span>
        )
      },
    }
  }
  return null
}

/** dayStrip 列每天占多宽（像素）：格 4 加间隔 2，对得上 analysis.css 的 .kc-an-daystrip。30 天 180px，窄格里由列优先级收。 */
export const DAY_STRIP_STEP = 6
