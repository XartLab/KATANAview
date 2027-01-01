// SPDX-License-Identifier: AGPL-3.0-only
import { ChipGroup } from '@katana-ui/react'
import { CN_EVENT_CATEGORIES, type CnEventCategory, type CnEventKind } from '@katanaview/market/wire/cn/events'
import { useLingui } from '@lingui/react/macro'
import { CirclePause, FileClock, HandCoins, LockOpen, type LucideIcon, Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import { Segmented } from '../../ui/Segmented'
import {
  categoryCounts,
  dayGroups,
  dayWord,
  pickKinds,
  readoutsOf,
  weekGrid,
  type CnEvent,
  type DayCell,
  type DayGroup,
} from '../cn-events-model'
import { cnAmountText, type Stale } from '../format'
import { useRelated } from './board-focus'
import { ReadoutCard } from './ReadoutCard'
import { StockMark } from './ThemeIcon'
import '../../styles/cn-events.css'

// A 股事件日历件（#2699）的画法：上面三个读数与视图切换，下面类别药丸，再下面周视图（两周 × 交易日，格里按类别计数，点格看当天明细）
// 或列表视图（按日分组、自选置顶、点一行联动品种）。看板一格只看一天时（focus）不出读数与切换，只出那一天的列表。
// 照复盘吧 Z44 / Z68 的信息（解禁、新股、分红、业绩预约、停复牌），比它多的：按交易日对齐、顺延写明、解禁分档与市值、自选置顶。
// 行情类的面不加装饰动效（AGENTS.md 界面技能表的取舍）：切视图、选格、筛药丸都是即时的。

const CATEGORY_ICONS: Record<CnEventCategory, LucideIcon> = {
  unlock: LockOpen,
  ipo: Sparkles,
  dividend: HandCoins,
  earnings: FileClock,
  suspension: CirclePause,
}

function CategoryMark({ category }: { category: CnEventCategory }) {
  const Icon = CATEGORY_ICONS[category]
  return <Icon className="kc-ev-mark" size={13} strokeWidth={1.6} aria-hidden="true" />
}

export type CnEventsViewProps = {
  rows: readonly CnEvent[]
  anchor: string
  /** 真正的今天（北京日期）：「今天」「明天」对着它说，不对着选的那天。 */
  today: string
  watchlist: readonly string[]
  view: 'week' | 'list'
  kinds: readonly string[]
  focus: 'today' | 'next' | null
  focusDay: string | null
  reason: string | Problem | null
  /** 刷新失败、留着上一次的表（决策记录 0037）：停在什么时候、为什么，写在最上面。 */
  stale: Stale | null
  /** 某一类没取到（数据集的 source.incomplete）：写在药丸下面，不让人以为那一类没有事件。 */
  incomplete: string | null
  onView?: (view: 'week' | 'list') => void
  onKinds?: (kinds: string[]) => void
  onLink: (symbol: string) => void
}

export function CnEventsView(props: CnEventsViewProps) {
  const { t } = useLingui()
  const { rows, anchor, kinds, focus } = props
  const picked = pickKinds(rows, kinds)
  // 药丸上的条数跟着看的范围走：看板一格只看一天时数那一天的，不然数两周的。
  const counts = categoryCounts(
    focus !== null && props.focusDay !== null ? rows.filter((event) => event.tradeDate === props.focusDay) : rows,
  )
  const labels = useCategoryLabels()
  const readouts = readoutsOf(rows, anchor)
  const pills = (
    <ChipGroup
      className="kc-ev-pills"
      label={t`事件类别`}
      items={CN_EVENT_CATEGORIES.map((category) => ({
        value: category,
        label: labels[category],
        count: counts[category],
      }))}
      value={kinds}
      onValueChange={(next) => props.onKinds?.(next)}
      labels={{ clear: t`清除类别筛选` }}
    />
  )
  if (props.reason !== null && rows.length === 0)
    return (
      <p className="kc-an-table-reason">
        <ReasonText reason={props.reason} />
      </p>
    )
  // 停更说明放在不完整提示前面：照「停在 14:32 · 原因」的统一写法（ui/StaleNote），不让人把没刷新成的日程当最新安排。
  const staleNote = props.stale ? <StaleNote at={props.stale.at} reason={props.stale.reason} /> : null
  const notice = props.incomplete ? (
    <p className="kc-ev-notice" role="status">
      {t`有几类没取到，下面不全：${props.incomplete}`}
    </p>
  ) : null
  if (focus !== null && props.focusDay !== null) {
    const groups = dayGroups(picked, anchor, props.watchlist, props.focusDay)
    return (
      <div className="kc-ev is-focus">
        {staleNote}
        {pills}
        {notice}
        <EventList
          groups={groups}
          today={props.today}
          onLink={props.onLink}
          empty={kinds.length === 0 ? t`这一天没有事件` : t`这一天没有选中类别的事件`}
        />
      </div>
    )
  }
  const day = short(readouts.nextDay)
  const word = dayWord(readouts.nextDay, props.today)
  const nextLabel =
    word === 'tomorrow' ? t`明日 ${day} 事件` : word === 'nextTrading' ? t`下个交易日 ${day} 事件` : t`${day} 事件`
  return (
    <div className="kc-ev">
      {staleNote}
      <div className="kc-ev-stats">
        <ReadoutCard label={nextLabel} value={{ text: t`${readouts.next} 件` }} />
        <ReadoutCard
          label={t`本周解禁市值`}
          value={{ text: readouts.weekUnlock === null ? '—' : cnAmountText(readouts.weekUnlock) }}
        />
        <ReadoutCard label={t`本周新股申购`} value={{ text: t`${readouts.weekIpo} 只` }} />
      </div>
      <div className="kc-ev-bar">
        {pills}
        <Segmented
          size="sm"
          label={t`视图`}
          value={props.view}
          options={[
            ['week', t`周`],
            ['list', t`列表`],
          ]}
          onValue={(value) => props.onView?.(value === 'list' ? 'list' : 'week')}
        />
      </div>
      {notice}
      {props.view === 'week' ? (
        <WeekView
          picked={picked}
          anchor={anchor}
          today={props.today}
          watchlist={props.watchlist}
          onLink={props.onLink}
        />
      ) : (
        <EventList
          groups={dayGroups(picked, anchor, props.watchlist)}
          today={props.today}
          onLink={props.onLink}
          empty={kinds.length === 0 ? t`这两周没有事件` : t`这两周没有选中类别的事件`}
        />
      )}
    </div>
  )
}

const short = (date: string) => date.slice(5)

function useCategoryLabels(): Record<CnEventCategory, string> {
  const { t } = useLingui()
  return { unlock: t`解禁`, ipo: t`新股`, dividend: t`分红送转`, earnings: t`业绩预约`, suspension: t`停复牌` }
}

function useWeekday(): (date: string) => string {
  const { t } = useLingui()
  const names = [t`周日`, t`周一`, t`周二`, t`周三`, t`周四`, t`周五`, t`周六`]
  return (date) => names[new Date(`${date}T00:00:00Z`).getUTCDay()]
}

function useDayWord(today: string): (date: string) => string | null {
  const { t } = useLingui()
  const words = { today: t`今天`, tomorrow: t`明天`, nextTrading: t`下个交易日` }
  return (date) => {
    const word = dayWord(date, today)
    return word && words[word]
  }
}

/** 周视图：两行（本周、下周），每行一列一个交易日；点格在下面列出那一天的明细，再点一下收起。 */
function WeekView({
  picked,
  anchor,
  today,
  watchlist,
  onLink,
}: {
  picked: readonly CnEvent[]
  anchor: string
  today: string
  watchlist: readonly string[]
  onLink: (symbol: string) => void
}) {
  const { t } = useLingui()
  const grid = weekGrid(picked, anchor)
  const all = [...grid.thisWeek, ...grid.nextWeek]
  // 默认选锚定日，它不开市就选下一个交易日：一打开就看到最近要发生的事。
  const initial = all.find((cell) => cell.group === 'today') ?? all.find((cell) => cell.group === 'next') ?? null
  const [chosen, setChosen] = useState<string | null>(initial?.date ?? null)
  const selected = all.find((cell) => cell.date === chosen) ?? null
  return (
    <div className="kc-ev-week">
      <WeekRow label={t`本周`} cells={grid.thisWeek} today={today} selected={chosen} onPick={setChosen} />
      <WeekRow label={t`下周`} cells={grid.nextWeek} today={today} selected={chosen} onPick={setChosen} />
      {selected && (
        <EventList
          groups={dayGroups(picked, anchor, watchlist, selected.date)}
          today={today}
          onLink={onLink}
          empty={t`这一天没有事件`}
        />
      )}
    </div>
  )
}

function WeekRow({
  label,
  cells,
  today,
  selected,
  onPick,
}: {
  label: string
  cells: readonly DayCell[]
  today: string
  selected: string | null
  onPick: (date: string | null) => void
}) {
  const { t } = useLingui()
  const weekday = useWeekday()
  const word = useDayWord(today)
  const labels = useCategoryLabels()
  return (
    <div className="kc-ev-week-row" role="group" aria-label={label}>
      <span className="kc-ev-week-label">{label}</span>
      {cells.map((cell) => {
        const tag = word(cell.date)
        const shown = CN_EVENT_CATEGORIES.filter((category) => cell.counts[category] > 0)
        return (
          <button
            key={cell.date}
            type="button"
            className={`kc-ev-cell${cell.date === selected ? ' is-selected' : ''}${cell.date === today ? ' is-today' : ''}${cell.total === 0 ? ' is-empty' : ''}`}
            aria-pressed={cell.date === selected}
            aria-label={t`${cell.date} ${weekday(cell.date)}，${cell.total} 件`}
            onClick={() => onPick(cell.date === selected ? null : cell.date)}
          >
            <span className="kc-ev-cell-head">
              <span className="kc-ev-cell-date">
                <span className="kc-ev-cell-month">{cell.date.slice(5, 8)}</span>
                {cell.date.slice(8)}
              </span>
              <span className="kc-ev-cell-day">{tag ?? weekday(cell.date)}</span>
              <span className="kc-ev-cell-total">{cell.total === 0 ? '—' : cell.total}</span>
            </span>
            {shown.map((category) => (
              <span key={category} className={`kc-ev-cell-line is-${category}`}>
                <CategoryMark category={category} />
                <span className="kc-ev-cell-name">{labels[category]}</span>
                <span className="kc-ev-num">{cell.counts[category]}</span>
              </span>
            ))}
            {cell.unlockValue !== null && (
              <span className="kc-ev-cell-foot">{t`解禁 ${cnAmountText(cell.unlockValue)}`}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/** 列表：按日分组，组头写今天 / 明天 / 下个交易日（都不是就不写）、日期、星期与条数；一行一个事件，点一行联动品种。 */
function EventList({
  groups,
  today,
  onLink,
  empty,
}: {
  groups: readonly DayGroup[]
  today: string
  onLink: (symbol: string) => void
  empty: string
}) {
  const { t } = useLingui()
  const weekday = useWeekday()
  const word = useDayWord(today)
  const related = useRelated()
  if (groups.length === 0) return <p className="kc-ev-empty">{empty}</p>
  return (
    <div className="kc-ev-list">
      {groups.map((group) => {
        const tag = word(group.date)
        return (
          <section key={group.date} className="kc-ev-day" aria-label={group.date}>
            <h4 className="kc-ev-day-head">
              {tag && <span className="kc-ev-day-tag">{tag}</span>}
              <span className="kc-ev-day-date">
                {short(group.date)} {weekday(group.date)}
              </span>
              <span className="kc-ev-day-count">{t`${group.events.length} 件`}</span>
            </h4>
            <ul className="kc-ev-rows">
              {related
                .first(group.events, (event) => event.symbol)
                .map((event) => (
                  <EventRow key={event.id} event={event} onLink={onLink} />
                ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function useKindLabel(): (kind: CnEventKind) => string {
  const { t } = useLingui()
  const names: Record<CnEventKind, string> = {
    unlock: t`解禁`,
    ipoApply: t`申购`,
    ipoBallot: t`中签公布`,
    ipoListing: t`上市`,
    dividendRecord: t`股权登记`,
    dividendEx: t`除权除息`,
    earnings: t`业绩披露`,
    suspend: t`停牌`,
    resume: t`复牌`,
  }
  return (kind) => names[kind]
}

/** 报告期 → 「2026 年报」这类写法；认不出的照原样。 */
function usePeriodLabel(): (period: string) => string {
  const { t } = useLingui()
  return (period) => {
    const year = period.slice(0, 4)
    const tail = period.slice(5)
    if (tail === '12-31') return t`${year} 年报`
    if (tail === '06-30') return t`${year} 中报`
    if (tail === '03-31') return t`${year} 一季报`
    if (tail === '09-30') return t`${year} 三季报`
    return period
  }
}

function EventRow({ event, onLink }: { event: CnEvent & { watched: boolean }; onLink: (symbol: string) => void }) {
  const { t } = useLingui()
  const kindLabel = useKindLabel()
  const periodLabel = usePeriodLabel()
  const weekday = useWeekday()
  const code = event.symbol.split('.')[0]
  const { mark } = useRelated()
  const tierLabel = {
    small: t({ message: '小', context: 'unlock tier' }),
    medium: t({ message: '中', context: 'unlock tier' }),
    large: t({ message: '大', context: 'unlock tier' }),
  }
  const detail = event.category === 'earnings' && event.period ? periodLabel(event.period) : (event.detail ?? null)
  // 右边两行数：主数（金额、价格、派现）与副数（比例、送转），单位统一（万 / 亿、元），等宽右对齐。
  let main: string | null = null
  let sub: string | null = null
  if (event.category === 'unlock') {
    main = event.value === null ? '—' : cnAmountText(event.value)
    sub = event.ratio === null ? t`占流通 —` : t`占流通 ${(event.ratio * 100).toFixed(1)}%`
  } else if (event.category === 'ipo') {
    main = event.value === null ? t`未定价` : t`${event.value.toFixed(2)} 元`
  } else if (event.category === 'dividend') {
    main = event.value === null ? null : t`10 派 ${event.value.toFixed(event.value < 1 ? 4 : 2)}`
    sub = event.bonus === null ? null : t`10 送转 ${event.bonus}`
    if (main === null && sub !== null) [main, sub] = [sub, null]
  }
  return (
    <li {...mark(event.symbol)}>
      <button
        type="button"
        className={`kc-ev-row is-${event.category}${event.watched ? ' is-watched' : ''}`}
        onClick={() => onLink(event.symbol)}
        title={t`联动到 ${event.name}`}
      >
        <span className="kc-ev-kind">
          <CategoryMark category={event.category} />
          {kindLabel(event.kind)}
        </span>
        <span className="kc-ev-who">
          {event.watched && (
            <span className="kc-ev-star" title={t`自选`} aria-label={t`自选`}>
              ★
            </span>
          )}
          <StockMark symbol={event.symbol} size={15} />
          <span className="kc-ev-name">{event.name}</span>
          <span className="kc-ev-code">{code}</span>
        </span>
        <span className="kc-ev-detail">
          {event.shifted && (
            <span className="kc-ev-shifted" title={t`事件日不是交易日，归到下一个交易日`}>
              {t`顺延自 ${short(event.date)} ${weekday(event.date)}`}
            </span>
          )}
          {detail && <span className="kc-ev-detail-text">{detail}</span>}
        </span>
        <span className="kc-ev-sub">
          {sub}
          {event.tier !== null && <span className={`kc-ev-tier is-${event.tier}`}>{tierLabel[event.tier]}</span>}
        </span>
        <span className="kc-ev-value kc-ev-num">{main}</span>
      </button>
    </li>
  )
}
