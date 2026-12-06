// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import {
  NewsFeed,
  type NewsFeedLabels,
  type NewsFilter,
  type NewsItem as FeedItem,
  type NewsTagTone,
} from '@katana-ui/react/blocks'
import type { KeyReason, NewsEvent } from '@katanaview/market/cn-key-news'
import { useLingui } from '@lingui/react/macro'
import { InfoIcon } from 'lucide-react'
import { renderProblem, type Problem } from '../../i18n/problem'
import { formatDateTime, formatHourMinute, formatMonthDayMinute, sameDay } from '../../time/format'
import type { DisplayZone } from '../../time/zone-core'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import '../../styles/key-news.css'

// 重点资讯件的画法（#2712，复盘吧 Z33）：整件是 KatanaUI 的 NewsFeed（blocks/news-feed，用户 2026-12-06 定：分析视图用组件库搭，不手写）。
// 我们只把市场包 cn-key-news.ts 算好的事（归并、分层、Top6、筛选）换成 NewsFeed 的条目：
// - 分组小标题「重点 · 6」「更多 · n」（groupBy，件保持我们给的顺序）；默认卡片排法（首屏是重点那几张卡），工具条上可换成列表；
// - 重点原因写成标题后的标签（tags：来源标红、监管是 warn，政策是 info，自选、持仓是 neutral；件没有涨跌两档，标签不会读成价格判断）；
// - 合了几条写在来源数（sourcesCount），另外几家来源在它的悬停说明里（alsoFrom）；
// - 「只看重点」是频道（全部 / 重点），「只看自选相关」是类别芯片，来源是来源芯片，搜索是件的搜索框；件只报筛选（filtering='external'），筛与排由我们做，
//   这样 Top6 是筛完以后的前 6 条重点（#2712 的实现决定）。
// 时间写当天的钟点（不写「3 分钟前」）：A 股快讯看的是几点出的消息。口径收进右上角 ⓘ（KatanaUI 模式页「A 股分析格子」：格里只写数）。
// 悬停、按下、展开、键盘焦点都是件自己的；这里不加样式（key-news.css 只有顶上那一行）。

export type NewsSource = { id: string; label: string }
export type SymbolFact = { name?: string }
export type KeyNewsFilters = { sources: string[]; keyOnly: boolean; mineOnly: boolean }

const KEY_CHANNEL = 'key'
const MINE_CATEGORY = 'mine'
const TONE: Record<KeyReason, NewsTagTone> = {
  flagged: 'warn',
  regulation: 'warn',
  policy: 'info',
  watchlist: 'neutral',
  holding: 'neutral',
}

/** 条目编号：同一件事的编号在不同来源里可能重，前面带上第一个来源。 */
const itemId = (event: NewsEvent) => `${event.sources[0]}:${event.id}`
/** 品种在件里写代码（600519），点了按代码找回品种编号（600519.XSHG）。 */
const codeOf = (symbol: string) => symbol.split('.')[0]!

export function KeyNewsView({
  top,
  more,
  total,
  keyTotal,
  sources,
  filters,
  onFilters,
  text,
  onText,
  facts,
  zone,
  now,
  reason,
  partial,
  stale,
  onSymbol,
}: {
  top: readonly NewsEvent[]
  more: readonly NewsEvent[]
  /** 筛选之前一共几件事、其中几件重点（顶上那一行写）。 */
  total: number
  keyTotal: number
  sources: readonly NewsSource[]
  filters: KeyNewsFilters
  onFilters: (next: KeyNewsFilters) => void
  text: string
  onText: (text: string) => void
  facts: ReadonlyMap<string, SymbolFact>
  zone: DisplayZone
  /** 取表的时刻：钟点跨天时多写日期按它比。 */
  now: number
  /** 快讯一条都没取到时的原因。 */
  reason?: string | Problem | null
  /** 一路没取到（另一路还在）：哪一路、为什么，写在顶上，不挡着已有的。 */
  partial?: { missing: 'news' | 'announcements'; reason: string | Problem } | null
  /**
   * 两路各自的停更（定时重取失败、表还是上一次的，#2717 评审）：快讯、公告分开写停在几点、为什么，照 StaleNote 的写法（#2707）。
   * 停住的那一路行照旧列着，不清掉。
   */
  stale?: { news?: Stale | null; announcements?: Stale | null }
  onSymbol: (symbol: string) => void
}) {
  const { t, i18n } = useLingui()
  const sourceName = (id: string) => sources.find((source) => source.id === id)?.label ?? id
  const reasonLabel: Record<KeyReason, string> = {
    flagged: t`来源重点`,
    regulation: t`监管`,
    policy: t`政策`,
    watchlist: t`自选`,
    holding: t`持仓`,
  }
  const clock = (time: number) =>
    sameDay(time, now, zone) ? formatHourMinute(time, zone) : formatMonthDayMinute(time, zone)
  const topIds = new Set(top.map(itemId))
  const events = new Map([...top, ...more].map((event) => [itemId(event), event]))
  const items: FeedItem[] = [...top, ...more].map((event) => ({
    id: itemId(event),
    time: event.time,
    channel: event.key ? KEY_CHANNEL : '',
    source: event.sources[0]!,
    title: event.title || '—',
    summary: event.summary || undefined,
    important: event.key,
    category: event.reasons.includes('watchlist') || event.reasons.includes('holding') ? MINE_CATEGORY : undefined,
    symbols: event.symbols.map((symbol) => ({ code: codeOf(symbol), name: facts.get(symbol)?.name })),
    tags: event.reasons.map((item) => ({ label: reasonLabel[item], tone: TONE[item] })),
    sourcesCount: event.count > 1 ? event.count : undefined,
    alsoFrom: event.sources.length > 1 ? event.sources.slice(1).map(sourceName) : undefined,
  }))
  const filter: NewsFilter = {
    channel: filters.keyOnly ? KEY_CHANNEL : '',
    sources: filters.sources,
    categories: filters.mineOnly ? [MINE_CATEGORY] : [],
    query: text,
  }
  const labels: NewsFeedLabels = {
    all: t`全部`,
    feed: t`重点资讯`,
    channels: t`分层`,
    sources: t`来源`,
    clearSources: t`全部来源`,
    categories: t`自选相关`,
    clearCategories: t`不限自选`,
    search: t`搜索标题、正文、品种`,
    layout: t`排法`,
    layoutList: t`列表`,
    layoutCard: t`卡片`,
    pause: t`暂停`,
    resume: t`继续`,
    newItems: (n) => t`${n} 条新消息`,
    // 件按秒数问相对时间；我们写钟点（取表时刻减去秒数就是发布时刻，同一秒内）。
    ago: (seconds) => clock(now - seconds * 1000),
    absolute: (time) => formatDateTime(time, zone),
    important: t`重点`,
    empty:
      total === 0 ? (
        reason ? (
          <ReasonText reason={reason} />
        ) : (
          t`还没有资讯`
        )
      ) : (
        <span className="kc-kn-empty">
          {t`没有符合筛选的资讯`}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onFilters({ sources: [], keyOnly: false, mineOnly: false })
              onText('')
            }}
          >
            {t`清除筛选`}
          </Button>
        </span>
      ),
    sourceCount: (n) => t`合并 ${n} 条`,
    alsoFrom: (names) => t`另见：${names.join(t`、`)}`,
  }
  const shown = top.length + more.length
  const filtered = filters.sources.length > 0 || filters.keyOnly || filters.mineOnly || text.trim() !== ''
  return (
    <div className="kc-kn">
      <div className="kc-kn-head">
        <span className="kc-kn-asof">{t`${clock(now)} 更新`}</span>
        <span className="kc-kn-count" aria-live="polite">
          {filtered ? t`${shown} / ${total} 条` : t`重点 ${keyTotal} · 共 ${total} 条`}
        </span>
        {stale?.news && (
          <StaleNote
            className="is-inline"
            at={stale.news.at}
            reason={t`快讯：${renderProblem(stale.news.reason, i18n)}`}
          />
        )}
        {stale?.announcements && (
          <StaleNote
            className="is-inline"
            at={stale.announcements.at}
            reason={t`公告：${renderProblem(stale.announcements.reason, i18n)}`}
          />
        )}
        {partial && (
          <span className="kc-kn-partial">
            {partial.missing === 'announcements' ? t`公告没取到，只列了快讯：` : t`快讯没取到，只列了公告：`}
            <ReasonText reason={partial.reason} />
          </span>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button size="icon" variant="ghost" className="kc-kn-info" aria-label={t`口径`}>
              <InfoIcon aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="kc-kn-rule">
            {t`重点按规则判，不用模型：来源标红的、标题含监管或政策关键字的（证监会、交易所、央行、国务院、降准降息等）、涉及自选或持仓的。同一事件多条合成一条：标题去掉标点后相同，或字面相似且数字一致。首屏是最新的 6 条重点。标题与正文是上游原文。`}
          </PopoverContent>
        </Popover>
      </div>
      <NewsFeed
        items={items}
        channels={[{ value: KEY_CHANNEL, label: t`重点` }]}
        sources={sources.map((source) => ({ value: source.id, label: source.label }))}
        categories={[{ value: MINE_CATEGORY, label: t`自选相关` }]}
        filtering="external"
        filter={filter}
        onFilterChange={(next) => {
          if (next.query !== text) onText(next.query)
          const picked: KeyNewsFilters = {
            sources: [...next.sources],
            keyOnly: next.channel === KEY_CHANNEL,
            mineOnly: (next.categories ?? []).includes(MINE_CATEGORY),
          }
          if (
            picked.keyOnly !== filters.keyOnly ||
            picked.mineOnly !== filters.mineOnly ||
            picked.sources.join('\n') !== filters.sources.join('\n')
          )
            onFilters(picked)
        }}
        groupBy={(item) =>
          topIds.has(item.id)
            ? { key: 'top', label: t`重点`, count: top.length }
            : { key: 'more', label: top.length > 0 ? t`更多` : t`资讯`, count: more.length }
        }
        defaultLayout="card"
        symbolStyle="chips"
        now={now}
        labels={labels}
        onSymbolSelect={(symbol, item) => {
          const ref = events.get(item.id)?.symbols.find((candidate) => codeOf(candidate) === symbol.code)
          if (ref) onSymbol(ref)
        }}
      />
    </div>
  )
}
