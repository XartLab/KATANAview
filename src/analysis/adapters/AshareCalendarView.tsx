// SPDX-License-Identifier: AGPL-3.0-only
import { ChipGroup } from '@katana-ui/react'
import {
  CALENDAR_CATEGORIES,
  categoryCounts,
  groupByTradingDay,
  LARGE_UNLOCK_PERCENT,
  nextDayOf,
  pickCategories,
  priorityOf,
  tradingDayOf,
  weekOf,
  weeksIn,
  type CalendarCategory,
  type CalendarEvent,
} from '@katanaview/market/cn-calendar'
import { isTradingDay } from '@katanaview/market/rules'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type CSSProperties } from 'react'
import type { Problem } from '../../i18n/problem'
import { IconButton } from '../../ui/IconButton'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { StaleNote } from '../../ui/StaleNote'
import { cnAmountText } from '../format'
import type { Stale } from '../format'
import { calendarShown, DAY_ROWS, WEEK_CHIPS } from '../calendar-model'
import '../../styles/ashare-calendar.css'

// A 股日历的一格（#2711，复盘吧 Z44、Z68）：按交易日分组的列表，或周一到周五的周视图；类别药丸多选带条数，「只看自选」单独一颗。
// 同一天里自选的事件排最前（标「自选」和原因，如「解禁占流通 18%」），大比例解禁其次（标出来），再按类别；一件事一屏只出现一次（不另开自选区重复列）。
// 点一行联动品种。next 模式（盘后「晚间公告与次日事件」）只看次日那一天，不给周视图。
// 归一、分组、PIT 在市场包 cn-calendar.ts；这里只画。手写：KatanaUI 的 EventCalendar 是 TradingView 式的经济 / 财报 / 分红 / 新股四类，
// 没有解禁、股东大会、停复牌与「次日」（应搬到 KatanaUI，见 PR 正文）。颜色只用 token，类别色避开涨跌色（红绿互换时不跟着变，也不会被读成涨跌）。

export type CalendarView = 'list' | 'week'

type Props = {
  events: readonly CalendarEvent[]
  reason?: string | Problem | null
  stale?: Stale | null
  /** 没取到的类别（服务写在表来源的 incomplete 里）：药丸标「取数失败」、不写条数，空态写哪几类没取到；已取到的照出。 */
  missing?: readonly CalendarCategory[]
  /** 站在哪天看（YYYY-MM-DD）：所选交易日，没选是取数那天。 */
  asOf: string
  /** 往日回放（所选交易日早于今天）：只出那天已经公告过的，件上写明。 */
  replay: boolean
  watched: ReadonlySet<string>
  mode: 'full' | 'next'
  view: CalendarView
  onView?: (view: CalendarView) => void
  kinds: readonly string[]
  onKinds?: (kinds: string[]) => void
  only: readonly string[]
  onOnly?: (only: string[]) => void
  onLink: (symbol: string) => void
}

export function AshareCalendarView(props: Props) {
  const { t } = useLingui()
  const { events, asOf, watched, mode, onLink } = props
  const next = nextDayOf(asOf)
  const scoped = useMemo(
    () => (mode === 'next' ? events.filter((event) => tradingDayOf(event.eventDate) === next) : events),
    [events, mode, next],
  )
  const counts = useMemo(() => categoryCounts(scoped), [scoped])
  const watchedCount = useMemo(() => scoped.filter((event) => watched.has(event.symbol)).length, [scoped, watched])
  const onlyWatched = props.only.includes('watched')
  const picked = useMemo(() => {
    const byKind = pickCategories(scoped, props.kinds)
    return onlyWatched ? byKind.filter((event) => watched.has(event.symbol)) : byKind
  }, [scoped, props.kinds, onlyWatched, watched])
  const groups = useMemo(() => groupByTradingDay(picked, watched), [picked, watched])
  const view: CalendarView = mode === 'next' ? 'list' : props.view
  const missing = props.missing ?? []

  const categoryLabel: Record<CalendarCategory, string> = {
    unlock: t`限售解禁`,
    ipoSubscribe: t`新股申购`,
    ipoListing: t`新股上市`,
    earnings: t`财报披露`,
    dividend: t`分红送转`,
    meeting: t`股东大会`,
    suspension: t`停复牌`,
  }
  const missingText =
    missing.length === 0
      ? null
      : missing.length === 1
        ? t`${categoryLabel[missing[0]!]}没取到`
        : t`${categoryLabel[missing[0]!]}等 ${missing.length} 类没取到`
  const weekday = [t`周日`, t`周一`, t`周二`, t`周三`, t`周四`, t`周五`, t`周六`]
  const dayText = (day: string) => `${day.slice(5)} ${weekday[new Date(`${day}T00:00:00Z`).getUTCDay()]}`
  // 回放时「站的那天」叫「当天」，不叫「今天」。
  const dayTag = (day: string): DayTag | null =>
    day === asOf
      ? { text: props.replay ? t`当天` : t`今天`, next: false }
      : day === next
        ? { text: t`次日`, next: true }
        : null

  const header = (
    <div className="kc-acal-bar">
      <p className="kc-acal-sum">
        {mode === 'next' ? t`次日` : t`截至`} <b>{dayText(mode === 'next' ? next : asOf)}</b>
        {mode === 'next' ? ` · ${t`${scoped.length} 件`}` : ` · ${t`次日 ${dayText(next)}`}`}
        {props.replay ? <span className="kc-acal-replay">{t`回放 · 只列 ${asOf.slice(5)} 已公告的`}</span> : null}
      </p>
      {mode === 'full' && props.onView ? (
        <Segmented
          size="sm"
          label={t`视图`}
          value={view}
          onValue={(value) => props.onView?.(value === 'week' ? 'week' : 'list')}
          options={[
            ['list', t`列表`],
            ['week', t`周`],
          ]}
        />
      ) : null}
    </div>
  )

  const filters = (
    <div className="kc-acal-filters">
      <ChipGroup
        label={t`类别`}
        // 次日模式只摆有事件的类别（一天里多半只有两三类，零条的药丸一排排开只占地方）；选中的照样留着，能点掉。
        items={CALENDAR_CATEGORIES.filter(
          (category) =>
            mode === 'full' || counts[category] > 0 || props.kinds.includes(category) || missing.includes(category),
        ).map((category) =>
          // 没取到的类别不写条数（不是 0 件），名字后面写「取数失败」。
          missing.includes(category)
            ? { value: category, label: t`${categoryLabel[category]} · 取数失败` }
            : { value: category, label: categoryLabel[category], count: counts[category] },
        )}
        value={props.kinds}
        onValueChange={(value) => props.onKinds?.(value)}
        labels={{ clear: t`全部` }}
      />
      <ChipGroup
        label={t`自选`}
        items={[{ value: 'watched', label: t`只看自选`, count: watchedCount }]}
        value={props.only}
        onValueChange={(value) => props.onOnly?.(value)}
      />
    </div>
  )

  const missingNote = missingText ? (
    <p className="kc-acal-missing" role="status">
      {t`${missingText}，下面没有这几类；别的类别照常列出`}
    </p>
  ) : null

  const problem =
    props.reason && events.length === 0 ? (
      <p className="kc-acal-empty" role="status">
        <ReasonText reason={props.reason} />
      </p>
    ) : null

  return (
    <div className={`kc-acal is-${view}`}>
      {props.stale ? <StaleNote at={props.stale.at} reason={props.stale.reason} /> : null}
      {header}
      {filters}
      {missingNote}
      {problem ??
        (view === 'week' ? (
          <WeekView
            key={asOf}
            asOf={asOf}
            groups={groups}
            watched={watched}
            categoryLabel={categoryLabel}
            dayText={dayText}
            dayTag={dayTag}
            onLink={onLink}
            onDay={() => props.onView?.('list')}
          />
        ) : (
          <ListView
            key={`${asOf}|${mode}`}
            groups={groups}
            watched={watched}
            categoryLabel={categoryLabel}
            dayText={dayText}
            dayTag={dayTag}
            onLink={onLink}
            single={mode === 'next'}
            empty={
              scoped.length === 0
                ? missingText
                  ? mode === 'next'
                    ? t`${missingText}；已取到的类别次日 ${dayText(next)} 没有事件`
                    : t`${missingText}；已取到的类别这段时间没有事件`
                  : mode === 'next'
                    ? t`次日 ${dayText(next)} 没有事件`
                    : t`这段时间没有事件`
                : onlyWatched
                  ? t`自选里的品种在这段时间没有事件`
                  : t`选中的类别没有事件`
            }
          />
        ))}
    </div>
  )
}

type DayTag = { text: string; next: boolean }

type Shared = {
  watched: ReadonlySet<string>
  categoryLabel: Record<CalendarCategory, string>
  dayText: (day: string) => string
  dayTag: (day: string) => DayTag | null
  onLink: (symbol: string) => void
}

/** 一件事的种类字（行首的类别标）。 */
function useKindText() {
  const { t } = useLingui()
  return {
    ipoSubscribe: t`申购`,
    ipoListing: t`上市`,
    unlock: t`解禁`,
    earnings: t`披露`,
    dividendRecord: t`登记`,
    exDividend: t`除权`,
    meeting: t`股东会`,
    suspend: t`停牌`,
    resume: t`复牌`,
  } as const
}

/** 占比的写法：10% 以上取整，1% 以上一位小数，再小两位，不到 0.01% 写「<0.01%」（真实源有 0.11%、也有 109%：追加承诺的限售股比解禁前流通股还多，2026-12-06 实测）。 */
const percent = (value: number) =>
  value >= 10
    ? `${value.toFixed(0)}%`
    : value >= 1
      ? `${value.toFixed(1)}%`
      : value >= 0.01
        ? `${value.toFixed(2)}%`
        : value > 0
          ? '<0.01%'
          : '0%'

/** 一件事右边的两列数：解禁写占流通比与市值，新股写发行价（没定写「价未定」）与募资额，别的不写数。 */
function useMetric() {
  const { t } = useLingui()
  return (event: CalendarEvent): { main: string | null; sub: string | null } => {
    if (event.kind === 'unlock')
      return {
        main: event.floatRatio === null ? '—' : t`占流通 ${percent(event.floatRatio)}`,
        sub: event.amount === null ? null : cnAmountText(event.amount),
      }
    if (event.kind === 'ipoSubscribe' || event.kind === 'ipoListing')
      return {
        main: event.price === null ? t`价未定` : t`发行价 ${event.price.toFixed(2)}`,
        sub: event.amount === null ? null : cnAmountText(event.amount),
      }
    return { main: null, sub: null }
  }
}

/** 一件事的说明：申购写申购代码，别的是上游原文（方案、限售股类型、会议名、报告期、停牌原因）。 */
function useDetail() {
  const { t } = useLingui()
  return (event: CalendarEvent): string | null =>
    event.kind === 'ipoSubscribe' && event.detail ? t`申购代码 ${event.detail}` : event.detail
}

/**
 * 置顶的原因：自选写「自选」旗标（悬停写原因，解禁接占比）；大比例解禁不加字（一天几十条时满屏旗标反而看不出谁要紧），
 * 占比那一格换提醒色，悬停写「大比例解禁」与线在哪。
 */
function usePriority(watched: ReadonlySet<string>) {
  const { t } = useLingui()
  return (event: CalendarEvent): { tone: 'watched' | 'large'; text: string; title: string } | null => {
    const priority = priorityOf(event, watched)
    if (priority === 'watched')
      return {
        tone: 'watched',
        text: t`自选`,
        title: event.floatRatio !== null ? t`自选品种：解禁占流通 ${percent(event.floatRatio)}` : t`自选品种有这件事`,
      }
    if (priority === 'large' && event.floatRatio !== null)
      return {
        tone: 'large',
        text: '',
        title: t`大比例解禁：占流通 ${percent(event.floatRatio)}，线是 ${LARGE_UNLOCK_PERCENT}%（待定）`,
      }
    return null
  }
}

/** 一天里各种类几件（组头的一行小字）：「解禁 40 · 登记 1 · 股东会 2」，按 compareEvents 排出来的次序。 */
function useBreakdown() {
  const kindText = useKindText()
  return (events: readonly CalendarEvent[]): string => {
    const counts = new Map<string, number>()
    for (const event of events) counts.set(kindText[event.kind], (counts.get(kindText[event.kind]) ?? 0) + 1)
    return [...counts].map(([kind, n]) => `${kind} ${n}`).join(' · ')
  }
}

function ListView({
  groups,
  empty,
  single,
  ...shared
}: Shared & { groups: ReturnType<typeof groupByTradingDay>; empty: string; single: boolean }) {
  const breakdown = useBreakdown()
  const { t } = useLingui()
  const [more, setMore] = useState<Record<string, number>>({})
  if (groups.length === 0)
    return (
      <p className="kc-acal-empty" role="status">
        {empty}
      </p>
    )
  return (
    <div className="kc-acal-list">
      {groups.map((group) => {
        const shown = calendarShown(group.events.length, more[group.day] ?? 0)
        const rest = group.events.length - shown
        const tag = shared.dayTag(group.day)
        return (
          <section key={group.day} className="kc-acal-day" aria-label={shared.dayText(group.day)}>
            {/* 次日模式只有一天：日子与件数顶上写了、各类几件药丸上写了（同一个数一屏只出现一次），不画组头。 */}
            {single ? null : (
              <h4 className="kc-acal-day-head">
                <span className="kc-acal-day-date">{shared.dayText(group.day)}</span>
                {tag ? <span className={`kc-acal-tag${tag.next ? ' is-next' : ''}`}>{tag.text}</span> : null}
                <span className="kc-acal-breakdown">{breakdown(group.events)}</span>
                <span className="kc-acal-day-count">{t`${group.events.length} 件`}</span>
              </h4>
            )}
            <ul className="kc-acal-rows">
              {group.events.slice(0, shown).map((event) => (
                <EventRow key={event.id} event={event} {...shared} />
              ))}
            </ul>
            {rest > 0 ? (
              <button
                type="button"
                className="kc-acal-more"
                onClick={() => setMore((current) => ({ ...current, [group.day]: (current[group.day] ?? 0) + 1 }))}
              >
                {t`另有 ${rest} 件，再显示 ${Math.min(rest, DAY_ROWS.more)} 件`}
              </button>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}

function EventRow({ event, ...shared }: Shared & { event: CalendarEvent }) {
  const kindText = useKindText()
  const metric = useMetric()(event)
  const detail = useDetail()(event)
  const priority = usePriority(shared.watched)(event)
  const { t } = useLingui()
  const shownDay = tradingDayOf(event.eventDate)
  return (
    <li className={`kc-acal-row${priority ? ` is-${priority.tone}` : ''}`}>
      <button
        type="button"
        className="kc-acal-hit"
        onClick={() => shared.onLink(event.symbol)}
        title={t`${event.name}（${event.symbol}）· 点一下联动品种`}
      >
        <span className={`kc-acal-kind is-${event.category}`}>{kindText[event.kind]}</span>
        <span className="kc-acal-name">
          <span className="kc-acal-name-text">{event.name}</span>
          <span className="kc-acal-code">{event.symbol.slice(0, 6)}</span>
        </span>
        <span className="kc-acal-detail" title={detail ?? undefined}>
          {priority?.tone === 'watched' ? (
            <span className="kc-acal-flag is-watched" title={priority.title}>
              {priority.text}
            </span>
          ) : null}
          {shownDay !== event.eventDate ? (
            <span className="kc-acal-moved">{t`${shared.dayText(event.eventDate)}（休市）`}</span>
          ) : null}
          <span className="kc-acal-detail-text">{detail ?? ''}</span>
        </span>
        <span
          className={`kc-acal-metric-main${(event.floatRatio ?? -1) >= LARGE_UNLOCK_PERCENT ? ' is-large' : ''}`}
          title={priority?.tone === 'large' ? priority.title : undefined}
        >
          {metric.main ?? ''}
        </span>
        <span className="kc-acal-metric-sub">{metric.sub ?? ''}</span>
      </button>
    </li>
  )
}

function WeekView({
  asOf,
  groups,
  onDay,
  ...shared
}: Shared & { asOf: string; groups: ReturnType<typeof groupByTradingDay>; onDay: (day: string) => void }) {
  const { t } = useLingui()
  const kindText = useKindText()
  const metric = useMetric()
  const chipTitle = (event: CalendarEvent) => {
    const head = t`${shared.categoryLabel[event.category]} · ${event.name}（${event.symbol}）`
    return event.detail ? `${head} · ${event.detail}` : head
  }
  const last = groups.at(-1)?.day ?? asOf
  const mondays = weeksIn(asOf, last > asOf ? last : asOf)
  // 默认看次日所在的那一周（盘后打开看的是下周一的话就直接翻到下周）。
  const nextMonday = weekOf(nextDayOf(asOf))[0]!
  const [page, setPage] = useState(() => Math.max(0, mondays.indexOf(nextMonday)))
  const at = Math.min(page, mondays.length - 1)
  const days = weekOf(mondays[at]!)
  const byDay = new Map(groups.map((group) => [group.day, group.events]))
  const breakdown = useBreakdown()
  // 休市的那天收窄（只写日子与「休市」），宽留给开市的日子。依据：推导——「10-05 周一」约 6em（等宽数字 5 个加两个汉字），「休市」一行在下面。
  const columns = days.map((day) => (isTradingDay(day, 'cn') ? 'minmax(0, 1fr)' : 'minmax(0, 6.5em)')).join(' ')
  return (
    <div className="kc-acal-week">
      <div className="kc-acal-week-nav">
        <IconButton label={t`上一周`} disabled={at <= 0} onClick={() => setPage(Math.max(0, at - 1))}>
          <span aria-hidden="true">‹</span>
        </IconButton>
        <span className="kc-acal-week-range">
          {days[0]!.slice(5)} – {days[4]!.slice(5)}
        </span>
        <IconButton
          label={t`下一周`}
          disabled={at >= mondays.length - 1}
          onClick={() => setPage(Math.min(mondays.length - 1, at + 1))}
        >
          <span aria-hidden="true">›</span>
        </IconButton>
      </div>
      <div className="kc-acal-week-grid" style={{ '--kc-acal-cols': columns } as CSSProperties}>
        {days.map((day) => {
          const list = byDay.get(day) ?? []
          const open = isTradingDay(day, 'cn')
          const tag = shared.dayTag(day)
          const shown = list.slice(0, WEEK_CHIPS)
          return (
            <section
              key={day}
              className={`kc-acal-col${open ? '' : ' is-closed'}${tag ? ' is-marked' : ''}`}
              aria-label={shared.dayText(day)}
            >
              <h4 className="kc-acal-col-head">
                <span className="kc-acal-day-date">{shared.dayText(day)}</span>
                {tag ? <span className={`kc-acal-tag${tag.next ? ' is-next' : ''}`}>{tag.text}</span> : null}
                <span className="kc-acal-day-count">{open ? t`${list.length} 件` : t`休市`}</span>
              </h4>
              {open && list.length === 0 ? <p className="kc-acal-col-empty">—</p> : null}
              {list.length > 0 ? <p className="kc-acal-breakdown is-col">{breakdown(list)}</p> : null}
              <ul className="kc-acal-chips">
                {shown.map((event) => {
                  const value = metric(event).main
                  const flagged = priorityOf(event, shared.watched)
                  return (
                    <li key={event.id}>
                      <button
                        type="button"
                        className={`kc-acal-chip${flagged ? ` is-${flagged}` : ''}`}
                        onClick={() => shared.onLink(event.symbol)}
                        title={chipTitle(event)}
                      >
                        <span className={`kc-acal-dot is-${event.category}`} aria-hidden="true" />
                        <span className="kc-acal-chip-kind">{kindText[event.kind]}</span>
                        <span className="kc-acal-chip-name">{event.name}</span>
                        {value && event.kind === 'unlock' ? (
                          <span
                            className={`kc-acal-chip-value${(event.floatRatio ?? -1) >= LARGE_UNLOCK_PERCENT ? ' is-large' : ''}`}
                          >
                            {value}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  )
                })}
              </ul>
              {list.length > shown.length ? (
                <button type="button" className="kc-acal-more" onClick={() => onDay(day)}>
                  {t`另有 ${list.length - shown.length} 件 · 看列表`}
                </button>
              ) : null}
            </section>
          )
        })}
      </div>
    </div>
  )
}
