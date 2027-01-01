// SPDX-License-Identifier: AGPL-3.0-only
import type { GridColumn } from '@katana-ui/react/blocks'
import {
  BOARD_LIMIT_PERCENT,
  BoardMark,
  LIMIT_STATUS_ORDER,
  LimitStatus,
  limitStatusText,
  StreakBadge,
  streakSortKey,
  streakText,
  type CnLabels,
  type LimitStatusKey,
} from '@katana-ui/react/cn'
import type { ReactNode } from 'react'
import { t } from '@lingui/core/macro'
import { parseSeatChips, type SeatChip } from '@katanaview/market/cn-dragon-tiger-derived'
import { windowSortKey, type LimitWindow } from '@katanaview/market/cn-limit-window'
import { themesOfReasons } from '@katanaview/market/cn-themes'
import { cnAmountText, plainText } from '../format'
import { boardOf, streakOf } from '../cn-pieces'
import type { CellPick, TableColumn, TableRow, TagPick } from '../table-rows'
import { STOCKS_SHOWN, stockTouches } from './dragon-tiger-cells'
import { SeatsCell } from './SeatsCell'
import { StockChipsCell } from './StockChipsCell'

// 目录表格的 A 股列（#2194）：连板（streak）、涨停状态（limitStatus）、板块标（board）；龙虎榜的一排席位（seats，#2463，#2663 点开看买卖前五）
// 与营业部碰过的票（stocks，#2663）。
// 钉住的 KatanaUI（2bd1bc2）的 DataGrid 有 streak 与 limitStatus 两种列类型，没有 board 与 cnAmount（KatanaUI#151，在 v0.4.0 里）；
// 这三种这里统一画成 custom 列：值认不出时（人气榜的标签「持续上榜」不是连板、梯队的状态「没涨停」不是涨停状态）照原文写、不写「—」，原生列类型做不到这一点。
// 升到 KatanaUI v0.4.0 后 board 换成原生 board 列、金额换成原生 cnAmount 列（#2352）：改这个文件与 analysis/format.ts 的 cnAmountText 两处。

type Item = { row: TableRow }

/** 涨跌停这一族的信号带底色；新高新低与放量只着字色，一行里不抢。 */
const LIMIT_SIGNALS: ReadonlySet<string> = new Set(['limitUp', 'broken', 'recovery', 'limitDown'])

/** 一个席位在屏幕上写什么：营业部写简称（没有就写全名），机构、北向按类别写（文字由列的 map 给）。 */
export const seatChipLabel = (chip: SeatChip, map?: Readonly<Record<string, string>>): string =>
  chip.kind === 'branch' ? chip.short || chip.seat : (map?.[chip.kind] ?? chip.kind)
const seatChipAmount = (chip: SeatChip): string => (chip.net === null ? '—' : cnAmountText(chip.net, true))
/**
 * 一行里画几个席位：复盘吧龙虎榜的个股行最多列 4 个（84x.cn/t/white?view=lhb，2026-11-29 读，57 行里没有超过 4 个的）。
 * 小块只写名字（#2663）才放得下四个：2026-12-05 在 1600×900 的浏览器里量，模板里上榜个股那一格约 720px，名称与净买入之后剩约 440px，
 * 一块只写名字约 90px；带净额一块约 150px，三块就把整列撑出格子、被收进「+N 列」。
 * 这里画 3 个：第四个会把连板或净买入挤出表格（#3124，960 宽、七列时量的）。 多出来的不悄悄丢：后面跟一个「+N」，悬停写出是哪几个，点开是全部买卖前五；复制与导出仍是全部。
 */
export const SEATS_SHOWN = 3
/**
 * 小块上的名字最多占几个字宽：6 个（kc-an-seat-label 的 max-width: 6em），多的省略、悬停看全名。依据：真实营业部简称多是 4 到 6 个字
 * （「杭州文一西路」「上海溧阳路」，2026-12-05 东方财富 12-04 全日席位），个别很长（「深圳益田路荣超商务中心」）或认不出公司全称的整名，
 * 不截就把整列撑出格子、被收进「+N 列」（2026-12-05 浏览器里看到的）。量列宽时按同样的上限量。
 */
export const SEAT_LABEL_EM = 6
/**
 * 营业部名那一列（seatName，#2663）最多占几个字宽：8 个，多的省略、悬停看全名。依据：真实营业部简称多是 4 到 6 个字，长的「深圳益田路荣超商务中心」11 个
 * （2026-12-05 东方财富 12-04 全日席位）；认不出公司全称的整名会到 20 多个字，按文字列的上限（260px）一放，Top5 表里「涉及」那一列（下钻的入口）
 * 就被收进「+N 列」（2026-12-05 在 1600×900 的浏览器里看到的）。量列宽时按同样的上限量。
 */
export const SEAT_NAME_EM = 8
/**
 * 一排小块这一次画几个（#2663 浏览器走查）：格子窄时少画几个，让这一列（下钻的入口）跟名称、主数一起留在屏上，
 * 不被列优先级收进「+N 列」。1280×800 下模板里上榜个股那一格约 570px，四块席位加名称与净买入放不下，整列被收走、点不开买卖前五。
 * 多出来的照样进「+N」与弹层，复制与导出仍是全部。DataTable 的 fitChips 按容器宽度算。
 */
export type ChipFit = { seats: number; stocks: number }
export const FULL_CHIPS: ChipFit = { seats: SEATS_SHOWN, stocks: STOCKS_SHOWN }
/** 「+N」那一块上的字。 */
export const seatMoreText = (hidden: number): string => `+${hidden}`

const isLimitStatus = (value: string): value is LimitStatusKey =>
  (LIMIT_STATUS_ORDER as readonly string[]).includes(value)

/**
 * A 股几种列（连板、涨停状态、板块标、席位、营业部名、票名小块、逐日小格）的 DataGrid 列；不是这几种返回 null（由 DataTable 照原样画）。
 * linked 是联动按钮的包装（点这一格写联动通道）；pick 给营业部 Top5 那一格的票名小块用（点一只票换联动组的品种）。
 */
export function cnItemColumn<R extends Item>(
  column: TableColumn,
  labels: CnLabels,
  linked: (content: ReactNode, text: string) => ReactNode,
  pick?: CellPick,
  fit: ChipFit = FULL_CHIPS,
  tags?: TagPick,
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
        return isLimitStatus(value) ? limitStatusText(value, labels.limitStatus) : written(item)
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
    // 营业部写简称；净买涨色、净卖跌色。小块上不写净额（#2663）：带净额一块约 150px，三块就把整列撑出 720px 的格子、被收进「+N 列」，
    // 点开买卖前五的入口跟着没了；金额在悬停与弹层（买入前五、卖出前五）里。照复盘吧龙虎榜个股行的席位一排（2026-11-29 读），它的游资外号我们没有。
    // 复制、导出与读屏拿到的是写全的文字（席位全名与净额），不因为屏幕上写简称就少。
    const chips = (item: R) => parseSeatChips(read(item))
    const labelOf = (chip: SeatChip) => seatChipLabel(chip, column.map)
    const amount = seatChipAmount
    const toneOf = (chip: SeatChip) => (chip.net === null || chip.net === 0 ? 'neutral' : chip.net > 0 ? 'up' : 'down')
    // 悬停写全：全名、类别、净买还是净卖与金额（#2663 设计评审：红绿是买卖方向要写清）。
    const chipTitle = (chip: SeatChip) => {
      const side = chip.net === null || chip.net === 0 ? t`净额` : chip.net > 0 ? t`净买` : t`净卖`
      const kind = chip.kind === 'branch' ? t`营业部` : labelOf(chip)
      return t`${chip.seat}（${kind}）· ${side} ${amount(chip)}`
    }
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
        const list = all.slice(0, fit.seats)
        const rest = all.slice(fit.seats)
        // 整排是一个按钮（#2663）：点开是这只票的买入前五、卖出前五；弹层头上写票名与上榜原因。
        const name = plainText(item.row[column.nameKey ?? 'name'])
        const reason = plainText(item.row.reason)
        return (
          <SeatsCell
            chips={all}
            title={reason ? `${name} · ${reason}` : name}
            kinds={column.map ?? {}}
            labels={labels.seatTable}
          >
            {list.map((chip, at) => (
              <span
                // 同一只票里席位可以重名（几家机构专用），所以键带上位置。
                key={`${chip.seat}:${at}`}
                // 机构、北向是带框的圆角小块（is-kind，跟弹层里的类别标签同一个形状），营业部是方角实底（#2663 设计评审：原来一个样，类别分不开）。
                className={`kc-an-badge is-${toneOf(chip)}${chip.kind === 'branch' ? '' : ' is-kind'}`}
                title={chipTitle(chip)}
              >
                <span className="kc-an-seat-label">{labelOf(chip)}</span>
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
          </SeatsCell>
        )
      },
    }
  }
  if (column.item === 'seatName') {
    // 营业部名（#2663）：封顶 SEAT_NAME_EM 个字宽，多的省略，悬停与复制写全（这一行有 seat 全名时用全名）。
    // 简称是空的（机构专用、沪深股通专用没有简称）写全名。
    const short = (item: R) => plainText(read(item)) || plainText(item.row.seat)
    const full = (item: R) => plainText(item.row.seat) || short(item)
    return {
      id: column.key,
      type: 'custom',
      text: full,
      sort: short,
      cell: (item) =>
        short(item) ? (
          <span className="kc-an-seat-name" title={full(item)}>
            {short(item)}
          </span>
        ) : (
          '—'
        ),
    }
  }
  if (column.item === 'stocks') {
    // 营业部 Top5 那一格（#2663）：值是这个营业部这一天碰过的票（transform 的 aggregate values 给的原行）。
    // 屏幕上是「N 只」按钮加最多三个票名小块（只写名字，净额在悬停与弹层里）；复制与导出写全部票的名字与净额。
    const touches = (item: R) => stockTouches(read(item))
    return {
      id: column.key,
      type: 'custom',
      text: (item) =>
        touches(item)
          .map((touch) => `${touch.name} ${touch.net === null ? '—' : cnAmountText(touch.net, true)}`)
          .join('; '),
      sort: (item) => touches(item).length,
      cell: (item) => (
        <StockChipsCell
          touches={touches(item)}
          shown={fit.stocks}
          seat={plainText(item.row[column.nameKey ?? 'seat'])}
          onPick={pick ? (symbol) => pick.onPick('symbol', symbol) : undefined}
        />
      ),
    }
  }
  if (column.item === 'signals') {
    // 盘中异动的一排信号徽标：值是按优先级逗号连起来的编号（limitUp,newHigh），名字由 map 给、色调由 tones 给；
    // 表头排序按最高信号的优先级（map 里的次序）。
    const ids = (item: R) =>
      plainText(read(item))
        .split(',')
        .filter((id) => id !== '')
    const order = Object.keys(column.map ?? {})
    const nameOf = (id: string) => column.map?.[id] ?? id
    return {
      id: column.key,
      type: 'custom',
      text: (item) => ids(item).map(nameOf).join(' '),
      sort: (item) => {
        const first = ids(item)[0]
        return first === undefined ? undefined : order.indexOf(first)
      },
      cell: (item) => (
        <span className="kc-an-seats">
          {ids(item).map((id) => {
            const look = `kc-an-badge is-${column.tones?.[id] ?? 'neutral'}${LIMIT_SIGNALS.has(id) ? '' : ' is-quiet'}`
            return tags ? (
              // 样子跟不能点的一样，指上去亮一档；点它不算点这一行。
              <button /* motion-ok: 行里的徽标当筛选用，只换亮度、不下沉 */
                key={id}
                type="button"
                className={`${look} cursor-pointer border-0 hover:brightness-150`}
                aria-pressed={tags.pressed === id}
                onClick={(event) => {
                  event.stopPropagation()
                  tags.press(id)
                }}
                onKeyDown={(event) => event.stopPropagation()}
              >
                {nameOf(id)}
              </button>
            ) : (
              <span key={id} className={look}>
                {nameOf(id)}
              </span>
            )
          })}
        </span>
      ),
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

/** window 列的值（「天数/板数」文字，如 3/2）→ 读数；不是这个写法、或不是正整数是 null。 */
export function windowOfCell(value: unknown): LimitWindow | null {
  const match = /^(\d+)\/(\d+)$/.exec(plainText(value).trim())
  if (!match) return null
  const days = Number(match[1])
  const boards = Number(match[2])
  return days >= 1 && boards >= 1 && boards <= days ? { days, boards } : null
}

/**
 * 几天几板的写法（#3004）：一天一板写首板，天数等于板数写「N 连板」，其余写「N 天 M 板」。字由列的 map 给（界面语言），
 * 键是 first、run、window，{d} 换天数、{b} 换板数；没给的键照中文默认（数据写法，不是界面文案）。
 */
export function windowText(window: LimitWindow | null, map?: Readonly<Record<string, string>>): string {
  if (window === null) return ''
  const fill = (template: string) =>
    template.replaceAll('{d}', String(window.days)).replaceAll('{b}', String(window.boards))
  // oxlint-disable katana-i18n/no-cjk-literal -- 缺省写法，界面上的字由列的 map 按界面语言给
  if (window.days === 1) return map?.first ?? '首板'
  if (window.days === window.boards) return fill(map?.run ?? '{b}连板')
  return fill(map?.window ?? '{d}天{b}板')
  // oxlint-enable katana-i18n/no-cjk-literal
}

/** 一行最多画几个题材药丸：池子明细的涨停原因多数是一到三个题材（模拟源两个、同花顺的原因很少超过四段），多的收成「+N」，悬停看全。待定：没有实测。 */
export const THEMES_SHOWN = 3

/** 只给内置工具用的两种格子（POOL_CELL_ITEMS）：几天几板、一排题材药丸；不是这两种返回 null。 */
export function poolItemColumn<R extends Item>(column: TableColumn): GridColumn<R> | null {
  const read = (item: R): unknown => item.row[column.key]
  if (column.item === 'window') {
    return {
      id: column.key,
      type: 'custom',
      text: (item) => windowText(windowOfCell(read(item)), column.map),
      sort: (item) => windowSortKey(windowOfCell(read(item))),
      cell: (item) => {
        const window = windowOfCell(read(item))
        if (window === null) return '—'
        // 跟连板列写的一样（连板的票：天数等于板数、板数就是这一行的连板数）就留空，不重复画一枚药丸（#3004 评审：满屏「首板 / 首板」）；
        // 悬停写出读数，复制与排序照旧。留空而不写「—」：「—」在别的列是「取不到」，这里是「同连板」。
        const boards = column.sameAs ? item.row[column.sameAs] : undefined
        if (window.days === window.boards && typeof boards === 'number' && boards === window.boards)
          return <span className="kc-an-window-same" title={windowText(window, column.map)} />
        // 跟连板徽标同一套样子（KatanaUI 的 k-cn-streak，醒目程度按板数升档），只是字是几天几板；断过板的（天数多于板数）低一档的暗一点。
        return (
          <span
            className="k-cn-chip k-cn-streak kc-an-window"
            data-level={Math.min(4, window.boards)}
            data-broken={window.days > window.boards ? '' : undefined}
          >
            {windowText(window, column.map)}
          </span>
        )
      },
    }
  }
  if (column.item === 'themes') {
    const themes = (item: R) => themesOfReasons(plainText(read(item)))
    return {
      id: column.key,
      type: 'custom',
      text: (item) => themes(item).join('+'),
      sort: (item) => themes(item)[0],
      cell: (item) => {
        const all = themes(item)
        if (all.length === 0) return '—'
        const rest = all.slice(THEMES_SHOWN)
        return (
          <span className="kc-an-themes">
            {all.slice(0, THEMES_SHOWN).map((theme, at) => (
              // 第一个是主题材（按它归组），其余的淡一档。
              <span key={theme} className={`kc-an-theme${at === 0 ? ' is-main' : ''}`} title={theme}>
                {theme}
              </span>
            ))}
            {rest.length > 0 ? (
              <span className="kc-an-theme" title={rest.join('\n')}>
                +{rest.length}
              </span>
            ) : null}
          </span>
        )
      },
    }
  }
  return null
}

/** dayStrip 列每天占多宽（像素）：格 4 加间隔 2，对得上 analysis.css 的 .kc-an-daystrip。30 天 180px，窄格里由列优先级收。 */
export const DAY_STRIP_STEP = 6
