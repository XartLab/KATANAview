// SPDX-License-Identifier: AGPL-3.0-only
import { ChipGroup, Switch } from '@katana-ui/react'
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { BoardMark, type BoardKind } from '@katana-ui/react/cn'
import { auctionPhase, auctionSnapshotState, beijingClock, type ReturnNote } from '@katanaview/market/cn-auction'
import { useLingui } from '@lingui/react/macro'
import { StarIcon } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { Problem } from '../../i18n/problem'
import { Button } from '../../ui/Button'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import { useGridCountTexts } from '../../ui/grid-texts'
import {
  BOARD_PILLS,
  SIDE_PILLS,
  TIER_PILLS,
  filterItems,
  pillCounts,
  recapOf,
  sortItems,
  type AuctionFilters,
  type AuctionItem,
  type AuctionSort,
  type AuctionSortKey,
} from '../auction-model'
import { cnAmountText, formatValue, type Stale } from '../format'
import { AuctionRecapCard } from './AuctionRecapCard'
import { AuctionSpark, AuctionTrailChart } from './AuctionTrailChart'
import { useInBoardCell } from './board-cell'
import { cnLabelsFor } from './cn-labels'
import { TABLE_ROW_PX, useTableDensity } from './density'
import '../../styles/auction.css'

// 「竞价」件（AuctionDesk，#2666）：上面是竞价对照卡（风向标后来怎样），中间一排筛选药丸（层级、盘面、板块，药丸上的数就是家数）与自选置顶，
// 下面是竞价榜（KatanaUI DataGrid）：名称带板块标与自选星、层级、题材、09:15–09:25 走势（点开这一行看大图）、竞价涨幅与金额、09:20 后新增、
// 开盘到收盘、全天、次日；缺的数写「—」并写原因（停牌、存档没有、次日未收盘），不写 0。点一行联动品种。
// 照谁：TSP（MIT）frontend/src/custom/abnormal/Page.tsx 的竞价异动表（竞价 · 股票 + 板块标 + 概念标签 · 当日开收 · 次日，2fcd397）与
// 复盘吧 /t/jingjiashuju（fupanba.md Z91：连板层级筛、红盘 / 绿盘 / >3% / >5%、竞价走势台阶列、点行看大图、自选置顶），只照信息结构，代码自己写。

/** 看板格子宽过这个（放大了）才画完整的对照卡（四个大数、最好最差、名单分布）；依据：四个数一排各约 180px，2026-12-22 截图核对。 */
const CARD_FULL_PX = 760

/** 窄格的门槛（像素）：约 330px 的格子里题材、全天、09:20 后新增先收起，药丸横着滑。依据：2026-12-22 截图核对。 */
const NARROW_PX = 420

const BOARD_KIND: Readonly<Record<string, BoardKind>> = { main: 'main', chinext: 'gem', star: 'star', bse: 'bj' }
const boardKind = (item: AuctionItem): BoardKind | null =>
  /^\s*\*?ST/i.test(item.name) ? 'st' : item.board ? (BOARD_KIND[item.board] ?? null) : null

const percent = (value: number | null) => formatValue(value, 'percent', { signed: true })

export type AuctionDeskProps = {
  items: readonly AuctionItem[]
  /** 数据那一天（由表的 asOf 定）；表没到是 null。 */
  date: string | null
  /** 面板上选的交易日（空串是没选）。 */
  requested: string
  /** 表的行情时刻（最后一份快照）。 */
  asOf: number | null
  /** 此刻（北京时间的阶段按它算）。 */
  now: number
  reason: string | Problem | null
  stale: Stale | null
  filters: AuctionFilters
  onFilters: (next: AuctionFilters) => void
  pin: boolean
  onPin: (pin: boolean) => void
  onLink: (symbol: string) => void
}

export function AuctionDeskView(props: AuctionDeskProps) {
  const { t, i18n } = useLingui()
  const { items, filters, pin } = props
  const density = useTableDensity()
  const inBoard = useInBoardCell()
  const texts = useGridCountTexts()
  const labels = cnLabelsFor(i18n.locale)
  const [sort, setSort] = useState<AuctionSort>({ id: 'amount', desc: true })
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [width, setWidth] = useState<number | null>(null)
  const narrow = width !== null && width < NARROW_PX
  const counts = useMemo(() => pillCounts(items), [items])
  const shown = useMemo(() => sortItems(filterItems(items, filters), sort, pin), [items, filters, sort, pin])
  const recap = useMemo(() => recapOf(items), [items])
  const toggle = (symbol: string) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(symbol)) next.delete(symbol)
      else next.add(symbol)
      return next
    })

  const tierText = (item: AuctionItem) =>
    item.prevStreak === null
      ? '—'
      : item.prevStreak === 0
        ? ''
        : labels.streak.promotion(item.prevStreak, item.prevStreak + 1)
  const noteText = (note: ReturnNote | null, next: boolean) =>
    note === 'pending'
      ? next
        ? t`未收盘`
        : t`盘中`
      : note === 'preOpen'
        ? t`未开盘`
        : note === 'noOpen'
          ? t`缺开盘价`
          : note === 'suspended'
            ? t`停牌`
            : note === 'noData'
              ? t`没存档`
              : ''
  const noteTitle = (note: ReturnNote | null, next: boolean) =>
    note === 'preOpen'
      ? t`09:30 开盘以后才有，开盘后按现价算`
      : note === 'noOpen'
        ? t`本机服务没存到 09:25 的最终竞价，开盘价不知道，不拿更早的指示价顶；收盘定稿后按日线的开盘价补上`
        : note === 'pending'
          ? next
            ? t`次日还没收盘，收盘定稿后补上`
            : t`还没收盘`
          : note === 'suspended'
            ? t`那天停牌，没有成交`
            : note === 'noData'
              ? t`本机的全市场日线存档里没有那一天`
              : undefined

  /** 收益格：有数写带正负的百分数，没有写「—」与原因小字。 */
  const returnCell = (value: number | null, note: ReturnNote | null, next = false) => {
    if (value !== null) {
      const text = percent(value)
      return <span className={`kc-auc-num${text.tone ? ` is-${text.tone}` : ''}`}>{text.text}</span>
    }
    const why = noteText(note, next)
    return (
      <span className="kc-auc-na" title={noteTitle(note, next)}>
        —{why && <small>{why}</small>}
      </span>
    )
  }

  /* oxlint-disable react-hooks/exhaustive-deps -- 列随语言、窄格与展开变；t 跟着语言 */
  const columns = useMemo((): GridColumn<AuctionItem>[] => {
    const number = (
      id: AuctionSortKey,
      read: (item: AuctionItem) => number | null,
      priority: number,
      cell: (item: AuctionItem) => ReactNode,
      text: (item: AuctionItem) => string,
    ): GridColumn<AuctionItem> => ({
      id,
      type: 'custom',
      priority,
      sort: (item) => read(item) ?? undefined,
      text,
      cell,
    })
    return [
      {
        id: 'name',
        type: 'custom',
        priority: 1,
        compact: true,
        rowHeader: true,
        text: (item) => item.name,
        sort: (item) => item.name,
        cell: (item) => {
          const kind = boardKind(item)
          return (
            <span className="kc-auc-name" title={`${item.name} ${item.symbol}`}>
              {item.mine && <StarIcon className="kc-auc-star" aria-label={t`自选`} />}
              <span className="kc-auc-name-text">{item.name}</span>
              <span className="kc-auc-code">{item.symbol.split('.')[0]}</span>
              {/* 窄格里板块标都让给名字：ST 的风险已经写在简称里（*ST、ST），20cm、30cm、北交所在宽格里看。 */}
              {kind && kind !== 'main' && !narrow && <BoardMark kind={kind} labels={labels.board} />}
            </span>
          )
        },
      },
      {
        id: 'prevStreak',
        type: 'custom',
        priority: 6,
        text: tierText,
        sort: (item) => item.prevStreak ?? undefined,
        cell: (item) => {
          const text = tierText(item)
          return text && text !== '—' ? (
            <span className={`kc-auc-tier${(item.prevStreak ?? 0) >= 3 ? ' is-high' : ''}`}>{text}</span>
          ) : (
            <span className="kc-auc-muted">{text}</span>
          )
        },
      },
      {
        id: 'themes',
        type: 'custom',
        priority: 9,
        text: (item) => item.themes.join(' · '),
        cell: (item) =>
          item.themes.length === 0 ? (
            ''
          ) : (
            <span className="kc-auc-themes" title={item.themes.join(' · ')}>
              {item.themes.slice(0, narrow ? 1 : 2).map((theme) => (
                <span key={theme} className="kc-auc-theme">
                  {theme}
                </span>
              ))}
            </span>
          ),
      },
      {
        id: 'trail',
        type: 'custom',
        priority: 4,
        text: () => '',
        cell: (item) => (
          <AuctionSpark
            values={item.trail}
            label={t`${item.name} 竞价走势`}
            expanded={expanded.has(item.symbol)}
            onToggle={() => toggle(item.symbol)}
            width={narrow ? 60 : 88}
          />
        ),
      },
      number(
        'change',
        (item) => item.change,
        2,
        (item) => {
          const text = percent(item.change)
          return (
            <span className="kc-auc-change">
              {item.limit === 'up' && (
                <span className={`kc-auc-limit is-up${narrow ? ' is-dot' : ''}`} title={t`竞价涨停`}>
                  {narrow ? '' : t`涨停`}
                </span>
              )}
              {item.limit === 'down' && (
                <span className={`kc-auc-limit is-down${narrow ? ' is-dot' : ''}`} title={t`竞价跌停`}>
                  {narrow ? '' : t`跌停`}
                </span>
              )}
              <span className={`kc-auc-num${text.tone ? ` is-${text.tone}` : ''}`}>{text.text}</span>
            </span>
          )
        },
        (item) => percent(item.change).text,
      ),
      number(
        'amount',
        (item) => item.amount,
        5,
        (item) => <span className="kc-auc-num">{item.amount === null ? '—' : cnAmountText(item.amount)}</span>,
        (item) => (item.amount === null ? '—' : cnAmountText(item.amount)),
      ),
      number(
        'late',
        (item) => item.late,
        10,
        (item) =>
          item.late === null ? (
            <span
              className="kc-auc-num"
              title={t`09:20 的成交额拿不到（没存到那份快照，或还是 0：09:25 撮合前上游不给成交额），分不出之后新增多少`}
            >
              {t`判断不了`}
            </span>
          ) : (
            <span className="kc-auc-num">{cnAmountText(item.late)}</span>
          ),
        (item) => (item.late === null ? '—' : cnAmountText(item.late)),
      ),
      number(
        'fromOpen',
        (item) => item.fromOpen,
        3,
        (item) => returnCell(item.fromOpen, item.dayNote),
        (item) => percent(item.fromOpen).text,
      ),
      number(
        'dayChange',
        (item) => item.dayChange,
        8,
        (item) => returnCell(item.dayChange, item.dayNote),
        (item) => percent(item.dayChange).text,
      ),
      number(
        'nextChange',
        (item) => item.nextChange,
        7,
        (item) => returnCell(item.nextChange, item.nextNote, true),
        (item) => percent(item.nextChange).text,
      ),
    ]
  }, [i18n.locale, narrow, expanded])
  /* oxlint-enable react-hooks/exhaustive-deps */

  const head: Record<string, string> = {
    name: t`名称`,
    prevStreak: t`层级`,
    themes: t`题材`,
    trail: t`走势`,
    change: t`竞价涨幅`,
    amount: t`竞价金额`,
    late: t`09:20 后`,
    fromOpen: t`开盘→收盘`,
    dayChange: t`全天`,
    nextChange: t`次日`,
  }
  // 列宽（像素）：按数据字号下最长的读数量加内距取整（「+10.02%」带涨停标约 80px、「1.25亿」约 52px），小台阶线 88px；
  // 看板小格（约 400px，表头右边还要让出「+N 列」约 68px）里名称、竞价涨幅、走势、开盘到收盘四列放得下（96 + 76 + 68 + 72 = 312）。
  // 依据：推导（KatanaUI priority-columns.ts 的 COLUMNS_TOGGLE_RESERVE），2026-12-22 截图核对。
  const WIDTH: Record<string, number> = {
    name: narrow ? 96 : 168,
    prevStreak: 52,
    themes: 132,
    trail: narrow ? 68 : 96,
    change: narrow ? 76 : 104,
    amount: 64,
    late: 64,
    fromOpen: 72,
    dayChange: 64,
    nextChange: 72,
  }
  const layout: GridColumnLayout[] = columns.map((column, at) => ({
    id: column.id,
    label: head[column.id] ?? column.id,
    width: WIDTH[column.id] ?? 72,
    visible: true,
    fixed: at === 0,
    align: ['change', 'amount', 'late', 'fromOpen', 'dayChange', 'nextChange'].includes(column.id) ? 'end' : 'start',
  }))

  const tierLabels: Record<string, string> = {
    prevLimit: t`昨日涨停`,
    first: t`首板`,
    '1to2': labels.streak.promotion(1, 2),
    '2to3': labels.streak.promotion(2, 3),
    '3to4': labels.streak.promotion(3, 4),
    '4plus': t`四进五+`,
  }
  const sideLabels: Record<string, string> = {
    limitUp: t`竞价涨停`,
    red: t`红盘`,
    green: t`绿盘`,
    gt3: t`>3%`,
    gt5: t`>5%`,
  }
  const boardLabels: Record<string, string> = {
    main: t`主板`,
    chinext: t`创业板`,
    star: t`科创板`,
    bse: t`北交所`,
  }
  const pills = (
    group: 'tiers' | 'sides' | 'boards',
    ids: readonly string[],
    names: Record<string, string>,
    label: string,
  ) => (
    <ChipGroup
      className="kc-auc-pills"
      label={label}
      items={ids.map((id) => ({ value: id, label: names[id] ?? id, count: counts[id] ?? 0 }))}
      value={filters[group]}
      onValueChange={(next) => props.onFilters({ ...filters, [group]: next })}
    />
  )
  const filtered = filters.tiers.length + filters.sides.length + filters.boards.length > 0

  // 时段与回退写在最上面一行：还没到竞价、竞价进行中、盘中按现价、非交易日回退、次日未收盘。
  const today = beijingClock(props.now).date
  const nowPhase = auctionPhase(today, props.now)
  const phase = props.date ? auctionPhase(props.date, props.now) : null
  const snapshot =
    props.asOf === null
      ? null
      : auctionSnapshotState(
          props.asOf,
          props.now,
          props.items.some((item) => (item.amount ?? 0) > 0),
        )
  const asOfClock = snapshot?.clock ?? null
  const missedAt = snapshot?.state === 'missed' ? snapshot.clock : null
  const strip: string[] = []
  if (props.date && props.requested && props.requested !== props.date)
    strip.push(t`${props.requested} 不是交易日，下面是 ${props.date} 的`)
  if (props.date && props.date !== today && nowPhase === 'before' && !props.requested)
    strip.push(t`还没到今天的竞价时段（09:15 开始），下面是上一交易日 ${props.date.slice(5)} 的`)
  if (phase === 'live') strip.push(t`竞价进行中 · 已存到 ${asOfClock ?? '—'} · 09:25 出结果`)
  if (snapshot?.state === 'pending') strip.push(t`09:25 的撮合结果还没到，下面是撮合前的数`)
  if (missedAt) strip.push(t`没存到 09:25 的竞价结果（最后一份 ${missedAt}，那时委托没撮合）`)
  if (phase === 'intraday') strip.push(t`盘中：全天与开盘到收盘按现价，15:05 收盘定稿`)

  if (items.length === 0)
    return (
      <div className="kc-auc" data-phase={nowPhase}>
        {strip.length > 0 && <p className="kc-auc-strip">{strip.join(' · ')}</p>}
        <p className={`kc-an-table-reason${props.reason ? ' is-unavailable' : ''}`}>
          {props.reason ? <ReasonText reason={props.reason} /> : t`这一天的竞价快照里没有股票`}
        </p>
      </div>
    )

  return (
    <div
      className={`kc-auc${narrow ? ' is-narrow' : ''}`}
      ref={(element) => {
        if (!element || typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
        observer.observe(element)
        return () => observer.disconnect()
      }}
    >
      {props.stale && <StaleNote at={props.stale.at} reason={props.stale.reason} />}
      {strip.length > 0 && <p className="kc-auc-strip">{strip.join(' · ')}</p>}
      {props.date && phase && (
        <AuctionRecapCard
          vane={recap.vane}
          all={recap.all}
          date={props.date}
          phase={phase}
          missedAt={missedAt}
          onLink={props.onLink}
          compact={narrow || (inBoard && width !== null && width < CARD_FULL_PX)}
        />
      )}
      <div className="kc-auc-bar">
        <div className="kc-auc-filters">
          {pills('tiers', TIER_PILLS, tierLabels, t`层级`)}
          {pills('sides', SIDE_PILLS, sideLabels, t`盘面`)}
          {pills('boards', BOARD_PILLS, boardLabels, t`板块`)}
        </div>
        <label className="kc-auc-pin">
          <Switch checked={pin} onCheckedChange={(next) => props.onPin(next)} aria-label={t`自选置顶`} />
          <span>{t`自选置顶`}</span>
        </label>
      </div>
      <p className="kc-auc-count" role="status">
        {filtered ? t`筛出 ${shown.length} / ${items.length} 只` : t`共 ${items.length} 只`}
        {filtered && (
          <Button size="sm" variant="ghost" onClick={() => props.onFilters({ tiers: [], sides: [], boards: [] })}>
            {t`清除筛选`}
          </Button>
        )}
      </p>
      {shown.length === 0 ? (
        <p className="kc-an-table-reason">{t`筛选下没有票`}</p>
      ) : (
        <DataGridHostProvider value={{ texts }}>
          <DataGrid<AuctionItem>
            columns={columns}
            layout={layout}
            rows={shown}
            rowId={(item) => item.symbol}
            label={t`竞价榜`}
            sort={sort}
            onSortChange={(next) =>
              setSort(next ? { id: next.id as AuctionSortKey, desc: next.desc } : { id: 'amount', desc: true })
            }
            presorted
            onOpen={(item) => props.onLink(item.symbol)}
            rowClass={(item) => (item.mine && pin ? 'is-mine' : undefined)}
            renderSubRow={(item) =>
              item.trail.some((value) => value !== null) ? (
                <AuctionTrailChart values={item.trail} amounts={item.trailAmount} name={item.name} />
              ) : null
            }
            expanded={expanded}
            onExpandedChange={(id, open) => {
              if (open !== expanded.has(id)) toggle(id)
            }}
            density={density}
            fit
            stretch
            collapseColumns
            // 展开的大图约 190px 一张（图 154 + 标题与刻度），算进高里，免得一展开就要在表里滚。
            maxHeight={Math.max(160, Math.min(shown.length, 60) * TABLE_ROW_PX[density] + 48 + expanded.size * 190)}
            classNames={{ root: 'kc-an-grid kc-auc-grid' }}
          />
        </DataGridHostProvider>
      )}
    </div>
  )
}
