// SPDX-License-Identifier: AGPL-3.0-only
import { Button, ChipGroup, Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { NewsFeed, type NewsFeedLabels, type NewsGroup, type NewsItem, type NewsTagTone } from '@katana-ui/react/blocks'
import { isDateOnly, REMINDER_LEVELS, type ReminderLevel, type ReminderType } from '@katanaview/market/cn-announcements'
import type { CnAnnouncementsCoverage } from '@katanaview/market/wire/cn/premarket'
import { useLingui } from '@lingui/react/macro'
import {
  ActivityIcon,
  CirclePauseIcon,
  CirclePlayIcon,
  GavelIcon,
  InfoIcon,
  OctagonAlertIcon,
  ShieldCheckIcon,
  StarIcon,
  TrendingUpDownIcon,
  UserRoundMinusIcon,
  UserRoundPlusIcon,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { renderProblem, type Problem } from '../../i18n/problem'
import { formatDate, formatDateTime, formatHourMinute, formatMonthDayMinute, sameDay } from '../../time/format'
import type { DisplayZone } from '../../time/zone-core'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { StaleNote } from '../../ui/StaleNote'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import type { Stale } from '../format'
import {
  filterReminders,
  groupReminders,
  isMine,
  isRisk,
  REMINDER_TYPES,
  type Reminder,
  type ReminderGroup,
  type ReminderParams,
} from '../reminder-model'
import { useRelated, useRelatedMarks } from './board-focus'
import '../../styles/reminders.css'

// 今日重要提醒件（#2745，复盘吧 Z98）：头一行先答「几件要当心、有没有我的票」，下面是读取时刻与范围，再下面搜索与类别，最后是 KatanaUI 的
// NewsFeed（bare：只要列表，筛与分组在 reminder-model.ts）。宽格一条一行；窄格用它的卡片排法、样式压成两行一条（reminders.css）。
// 层级靠图标、次序与琥珀色，不用涨跌色（红绿在这里会读成涨跌，且跟着用户的设置变）。行情类的面不加装饰动效。

/** 窄于这么多像素换两行一条：列表排法的时间与公司列固定 148px、代码约 80px，再加标题一行十来个字，低于它标题就挤没了。2026-12-22 在 330–900px 截图核对。 */
const NARROW_PX = 560
/** 简称最多写几个字，长的（基金联接）截断，照全名也搜得到：时间与公司一起在 148px 里，8 个汉字正好占满第二行。 */
const NAME_CHARS = 8

const ICONS: Readonly<Record<ReminderType, LucideIcon>> = {
  delisting: OctagonAlertIcon,
  regulatory: GavelIcon,
  severeAbnormal: TrendingUpDownIcon,
  decrease: UserRoundMinusIcon,
  abnormal: ActivityIcon,
  suspend: CirclePauseIcon,
  resume: CirclePlayIcon,
  cleared: ShieldCheckIcon,
  increase: UserRoundPlusIcon,
}
const TONES: Readonly<Record<ReminderLevel, NewsTagTone>> = { risk: 'warn', plain: 'neutral', relief: 'info' }
/** 药丸里「我的票」那一颗的值，跟类别的编号不重。 */
const MINE = 'mine'

export type ReminderListViewProps = {
  items: readonly Reminder[]
  /** 自选或持仓里有没有品种：都没有就不提「我的票」。 */
  hasMine: boolean
  coverage: CnAnnouncementsCoverage | null
  readAt: number | null
  /** 没取全是因为还在往前翻。 */
  paging: boolean
  params: ReminderParams
  onParams: (next: Partial<ReminderParams>) => void
  zone: DisplayZone
  /** 一条都没取到时的原因。 */
  reason: string | Problem | null
  /** 定时重取失败、表还是上一次的。 */
  stale: Stale | null
  onSymbol: (symbol: string) => void
}

export function ReminderListView({
  items,
  hasMine,
  coverage,
  readAt,
  paging,
  params,
  onParams,
  zone,
  reason,
  stale,
  onSymbol,
}: ReminderListViewProps) {
  const { t, i18n } = useLingui()
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => {
    const element = root.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const narrow = width !== null && width < NARROW_PX

  const labels: Readonly<Record<ReminderType, string>> = {
    delisting: t`退市风险`,
    regulatory: t`监管`,
    severeAbnormal: t`严重异动`,
    decrease: t`减持`,
    abnormal: t`异常波动`,
    suspend: t`停牌`,
    resume: t`复牌`,
    cleared: t`风险解除`,
    increase: t`增持与不减持`,
  }
  const now = readAt ?? items[0]?.time ?? 0
  // 件把将来的时刻当成现在；晚上披露的记到明天 00:00，所以给件的「现在」不早于最晚的一条。
  const feedNow = Math.max(now, ...items.map((item) => item.time))
  const incomplete = coverage !== null && !coverage.complete
  // 没查完时条数只会更多，写成「28+」。
  const count = (n: number) => (incomplete ? `${n}+` : String(n))
  const risks = items.filter(isRisk).length
  const mine = items.filter(isMine).length
  const shown = filterReminders(items, params)
  const filtered = params.types.length > 0 || params.mineOnly || params.q.trim() !== ''
  const groups = groupReminders(shown, params, (time) => formatDate(time, zone))
  const groupOf = new Map(groups.flatMap((group) => group.items.map((item) => [item.id, group] as const)))
  const byId = new Map(shown.map((item) => [item.id, item]))
  const related = useRelated()
  useRelatedMarks(root, '[data-news-id]', (row) => byId.get(row.dataset.newsId ?? '')?.symbol || undefined)

  /** 行首的时刻：当天写钟点，前一天写「昨」加钟点，再早的和只写了日子的写日子（当天的写「今天」）；完整时刻在悬停提示里。按天分组时日子在组头上，行里只写钟点。 */
  const rowTime = (time: number): string => {
    const today = sameDay(time, now, zone)
    if (isDateOnly(time)) return !params.grouped ? '—' : today ? t`今天` : formatDate(time, zone).slice(5)
    const clock = formatHourMinute(time, zone)
    if (!params.grouped || today) return clock
    return sameDay(time, now - 86_400_000, zone) ? t`昨 ${clock}` : formatDate(time, zone).slice(5)
  }
  const feed: NewsItem[] = groups.flatMap((group) =>
    related
      .first(group.items, (item) => item.symbol || {})
      .map((item) => ({
        id: item.id,
        time: item.time,
        channel: '',
        source: item.name.length > NAME_CHARS ? `${item.name.slice(0, NAME_CHARS)}…` : item.name || item.code,
        title: item.title || '—',
        href: item.url ?? undefined,
        // 组头已经写了类别与图标，行里不再重复；自己的票、按时间排的那两种没有，写在标签上。
        important: group.kind !== 'type' && isRisk(item),
        tags: [
          ...(group.kind === 'type' ? [] : [{ label: labels[item.type], tone: TONES[REMINDER_LEVELS[item.type]] }]),
          ...(item.held ? [{ label: t`持仓` }] : item.watched ? [{ label: t`自选` }] : []),
        ],
        symbols: item.symbol ? [{ code: item.code, name: item.name }] : undefined,
        sourcesCount: item.extra.length > 0 ? item.extra.length + 1 : undefined,
        alsoFrom: item.extra.length > 0 ? item.extra : undefined,
      })),
  )
  const heading = (group: ReminderGroup): NewsGroup => {
    const at = { count: group.items.length }
    if (group.kind === 'day') {
      const day = group.day.slice(5)
      return { key: group.day, label: group.day === formatDate(now, zone) ? t`今天 ${day}` : day, ...at }
    }
    const Icon = group.kind === 'mine' ? StarIcon : ICONS[group.type]
    return {
      key: group.kind === 'mine' ? MINE : group.type,
      label: (
        <span className="kc-rm-group" data-level={group.kind === 'mine' ? MINE : REMINDER_LEVELS[group.type]}>
          <Icon aria-hidden="true" />
          {group.kind === 'mine' ? t`我的个股` : labels[group.type]}
        </span>
      ),
      ...at,
    }
  }

  const from = coverage === null ? null : formatMonthDayMinute(coverage.from, zone)
  const reached = coverage === null ? null : formatMonthDayMinute(coverage.reached, zone)
  const empty =
    items.length === 0 ? (
      reason ? (
        <ReasonText reason={reason} />
      ) : incomplete ? (
        t`已查到的公告里还没有需要提醒的`
      ) : (
        t`这段时间没有要提醒的公告`
      )
    ) : (
      <span className="kc-rm-empty">
        {t`没有符合筛选的提醒`}
        <Button size="sm" variant="ghost" onClick={() => onParams({ types: [], mineOnly: false, q: '' })}>
          {t`清除筛选`}
        </Button>
      </span>
    )
  const texts: NewsFeedLabels = {
    all: t`全部`,
    feed: t`今日重要提醒`,
    channels: t`类别`,
    sources: t`公司`,
    clearSources: t`全部公司`,
    search: t`搜代码、简称、标题`,
    layout: t`排法`,
    layoutList: t`列表`,
    layoutCard: t`卡片`,
    pause: t`暂停`,
    resume: t`继续`,
    newItems: (n) => t`${n} 条新提醒`,
    // 件给的是距 feedNow 的整秒数，公告的时刻也是整秒：还原到秒就是原来的时刻。
    ago: (seconds) => rowTime(Math.floor((feedNow - seconds * 1000) / 1000) * 1000),
    absolute: (time) => (isDateOnly(time) ? formatDate(time, zone) : formatDateTime(time, zone)),
    important: t`需留意`,
    empty,
    sourceCount: (n) => t`共 ${n} 份`,
    alsoFrom: (names) => t`配套文件：${names.join(t`；`)}`,
  }

  /** 点一行联动图表：标题（原文链接）与代码钮各有自己的事，不抢。键盘走代码钮。 */
  const onRow = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element
    if (target.closest('a, button') || !window.getSelection()?.isCollapsed) return
    const item = byId.get(target.closest('[data-news-id]')?.getAttribute('data-news-id') ?? '')
    if (item) pick(item)
  }
  const pick = (item: Reminder) => {
    if (!item.symbol) return
    setPicked(item.id)
    onSymbol(item.symbol)
  }

  return (
    <div ref={root} className="kc-rm" data-narrow={narrow ? '' : undefined}>
      <div className="kc-rm-head">
        <p className="kc-rm-answer" aria-live="polite">
          {items.length > 0 && (
            <>
              <span data-stat="risk">
                <b data-level={risks > 0 ? 'risk' : undefined}>{count(risks)}</b>
                {t`条需留意`}
              </span>
              {hasMine && (
                <span data-stat="mine">
                  {t`我的个股`}
                  <b>{count(mine)}</b>
                  {t`条`}
                </span>
              )}
              <span data-stat="total">
                {t`共`}
                <b>{count(items.length)}</b>
                {t`条`}
              </span>
            </>
          )}
        </p>
        {readAt !== null && (
          <p className="kc-rm-meta">
            <span>{t`${formatHourMinute(readAt, zone)} 更新`}</span>
            {/* 选了交易日时是那一整天，从 00:00 起。 */}
            {coverage !== null && (
              <span>{isDateOnly(coverage.from) ? t`${from!.slice(0, 5)} 全天` : t`${from} 以来`}</span>
            )}
            {coverage !== null && <span>{t`共查 ${coverage.scanned.toLocaleString('en-US')} 条公告`}</span>}
            {stale && <StaleNote className="is-inline" at={stale.at} reason={renderProblem(stale.reason, i18n)} />}
          </p>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" aria-label={t`口径`}>
              <InfoIcon aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="kc-rm-rule">
            {t`收录上次收盘（15:00）以来的公告，按标题归类，难免有遗漏和误判；没有写明增减的权益变动不收录。「需留意」包括退市风险、监管、严重异动、减持。更新时刻是读取的时刻，不是公告的发布时刻。`}
          </PopoverContent>
        </Popover>
      </div>
      {incomplete && (
        <p className="kc-rm-warn" role="status">
          {paging
            ? t`还在往前查，一分钟更新一次：查到 ${reached}，更早的（到 ${from}）还不能确认有没有。`
            : t`没有查完：只查到 ${reached}，更早的（到 ${from}）还不能确认有没有。`}
        </p>
      )}
      {items.length === 0 ? (
        <div className="kc-rm-blank">{empty}</div>
      ) : (
        <>
          <div className="kc-rm-bar">
            <TextInput
              type="search"
              size="sm"
              className="kc-rm-search"
              value={params.q}
              placeholder={texts.search}
              aria-label={texts.search}
              onChange={(event) => onParams({ q: event.currentTarget.value })}
            />
            <Segmented
              size="sm"
              label={t`时间次序`}
              value={params.order}
              options={[
                ['desc', t`最新`],
                ['asc', t`最早`],
              ]}
              onValue={(value) => onParams({ order: value === 'asc' ? 'asc' : 'desc' })}
            />
            <label className="kc-rm-switch">
              <Toggle checked={params.grouped} onChange={(grouped) => onParams({ grouped })} label={t`按类别分组`} />
              <span aria-hidden="true">{t`分组`}</span>
            </label>
          </div>
          <ChipGroup
            items={[
              ...(hasMine ? [{ value: MINE, label: t`我的个股`, count: mine }] : []),
              ...REMINDER_TYPES.map((type) => ({
                value: type,
                label: labels[type],
                count: items.filter((item) => item.type === type).length,
              })).filter((chip) => chip.count > 0 || params.types.includes(chip.value)),
            ]}
            value={[...(params.mineOnly ? [MINE] : []), ...params.types]}
            onValueChange={(next) =>
              onParams({ mineOnly: next.includes(MINE), types: REMINDER_TYPES.filter((type) => next.includes(type)) })
            }
            label={t`类别`}
            labels={{ clear: t`清除筛选` }}
          />
          {filtered && <p className="kc-rm-found" role="status">{t`筛出 ${shown.length} / ${items.length} 条`}</p>}
          {/* 键盘的入口是每行的代码钮；整行可点只是给鼠标多一块地方。 */}
          {}
          <div className="kc-rm-list" onClick={onRow}>
            <NewsFeed
              key={narrow ? 'narrow' : 'wide'}
              chrome="bare"
              defaultLayout={narrow ? 'card' : 'list'}
              symbolStyle="chips"
              items={feed}
              channels={[]}
              sources={[]}
              filtering="external"
              filter={{
                channel: `${params.order}/${params.grouped}`,
                sources: params.types,
                categories: params.mineOnly ? [MINE] : [],
                query: params.q,
              }}
              groupBy={(item) => heading(groupOf.get(item.id)!)}
              selected={picked}
              now={feedNow}
              labels={texts}
              onSymbolSelect={(_, item) => pick(byId.get(item.id)!)}
            />
          </div>
        </>
      )}
    </div>
  )
}
