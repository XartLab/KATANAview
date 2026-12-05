// SPDX-License-Identifier: AGPL-3.0-only
import type { KeyReason, NewsEvent } from '@katanaview/market/cn-key-news'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { renderProblem, type Problem } from '../../i18n/problem'
import { formatHourMinute } from '../../time/format'
import type { DisplayZone } from '../../time/zone-core'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { MultiSelect } from '../../ui/MultiSelect'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import { TextInput } from '../../ui/TextInput'
import '../../styles/key-news.css'

// 重点资讯件的画法（#2712，复盘吧 Z33）：上面一行筛选（来源多选、只看重点、只看自选相关、关键字），下面首屏六张卡、再下面「更多」列表。
// 卡片：时间、来源徽标、重点原因标签、标题（两行）、正文（两行）、涉及品种（名字加今日涨跌，点了联动）、合了几条几家来源。
// 「更多」一行一条，点开看正文。分层、归并、筛选的算法在市场包 cn-key-news.ts，这里只画。
// 行情类的面：卡片与行不加进出场动效（AGENTS.md 界面技能表的取舍），筛选即时生效。
// 布局按件自己的宽度走（key-news.css 的容器查询）：宽格卡片三列、中格两列、窄格一列且「更多」的行折成两行。

export type NewsSource = { id: string; label: string }
export type SymbolFact = { name?: string; change?: number | null }
export type KeyNewsFilters = { sources: string[]; keyOnly: boolean; mineOnly: boolean }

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
  reason,
  partial,
  stale,
  onSymbol,
}: {
  top: readonly NewsEvent[]
  more: readonly NewsEvent[]
  /** 筛选之前一共几件事、其中几件重点（工具条上写）。 */
  total: number
  keyTotal: number
  sources: readonly NewsSource[]
  filters: KeyNewsFilters
  onFilters: (next: KeyNewsFilters) => void
  text: string
  onText: (text: string) => void
  facts: ReadonlyMap<string, SymbolFact>
  zone: DisplayZone
  /** 快讯一条都没取到时的原因。 */
  reason?: string | Problem | null
  /** 一路没取到（另一路还在）：哪一路、为什么，写在工具条下面，不挡着已有的。 */
  partial?: { missing: 'news' | 'announcements'; reason: string | Problem } | null
  /**
   * 两路各自的停更（定时重取失败、表还是上一次的，#2717 评审）：快讯、公告分开写停在几点、为什么，照 StaleNote 的写法（#2707）。
   * 停住的那一路行照旧列着，不清掉。
   */
  stale?: { news?: Stale | null; announcements?: Stale | null }
  onSymbol: (symbol: string) => void
}) {
  const { t, i18n } = useLingui()
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const sourceName = (id: string) => sources.find((source) => source.id === id)?.label ?? id
  const reasonLabel: Record<KeyReason, string> = {
    flagged: t`来源重点`,
    regulation: t`监管`,
    policy: t`政策`,
    watchlist: t`自选`,
    holding: t`持仓`,
  }
  const filtered = filters.sources.length > 0 || filters.keyOnly || filters.mineOnly || text.trim() !== ''
  const shown = top.length + more.length

  const tags = (event: NewsEvent) =>
    event.reasons.length > 0 && (
      <span className="kc-kn-tags">
        {event.reasons.map((item) => (
          <span
            key={item}
            className={`kc-kn-tag is-${item}`}
            title={
              (item === 'regulation' || item === 'policy') && event.keywords.length > 0
                ? t`标题含：${event.keywords.join(t`、`)}`
                : undefined
            }
          >
            {reasonLabel[item]}
          </span>
        ))}
      </span>
    )

  const symbols = (event: NewsEvent, limit: number) => {
    if (event.symbols.length === 0) return null
    const rest = event.symbols.length - limit
    return (
      <span className="kc-kn-symbols">
        {event.symbols.slice(0, limit).map((symbol) => {
          const fact = facts.get(symbol)
          const name = fact?.name || symbol.split('.')[0]
          const change = fact?.change
          const tone = typeof change === 'number' ? (change > 0 ? 'up' : change < 0 ? 'down' : 'flat') : null
          return (
            <button
              key={symbol}
              type="button"
              className="kc-kn-symbol"
              title={symbol}
              aria-label={t`联动 ${name}`}
              onClick={(clicked) => {
                clicked.stopPropagation()
                onSymbol(symbol)
              }}
            >
              <span className="kc-kn-symbol-name">{name}</span>
              {typeof change === 'number' && (
                <span className={`kc-kn-symbol-change is-${tone}`}>
                  {`${change > 0 ? '+' : ''}${change.toFixed(2)}%`}
                </span>
              )}
            </button>
          )
        })}
        {rest > 0 && (
          <span
            className="kc-kn-symbol-more"
            title={event.symbols
              .slice(limit)
              .map((symbol) => facts.get(symbol)?.name || symbol)
              .join(t`、`)}
          >
            {t`+${rest}`}
          </span>
        )}
      </span>
    )
  }

  const merged = (event: NewsEvent) =>
    event.count > 1 && (
      <span
        className="kc-kn-merged"
        title={
          event.firstTime < event.time
            ? t`首发 ${formatHourMinute(event.firstTime, zone)}，来源：${event.sources.map(sourceName).join(t`、`)}`
            : t`来源：${event.sources.map(sourceName).join(t`、`)}`
        }
      >
        {event.sources.length > 1
          ? t`合并 ${event.count} 条 · ${event.sources.length} 家来源`
          : t`合并 ${event.count} 条`}
      </span>
    )

  const badges = (event: NewsEvent) => (
    <span className="kc-kn-sources">
      {event.sources.map((source) => (
        <span key={source} className="kc-kn-source">
          {sourceName(source)}
        </span>
      ))}
    </span>
  )

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className="kc-kn">
      <div className="kc-kn-bar" role="toolbar" aria-label={t`筛选资讯`}>
        <MultiSelect
          label={t`来源`}
          values={filters.sources}
          options={sources.map((source) => [source.id, source.label] as const)}
          onValues={(values) => onFilters({ ...filters, sources: values })}
          empty={t`全部来源`}
        />
        <Checkbox checked={filters.keyOnly} onChange={(keyOnly) => onFilters({ ...filters, keyOnly })}>
          {t`只看重点`}
        </Checkbox>
        <Checkbox checked={filters.mineOnly} onChange={(mineOnly) => onFilters({ ...filters, mineOnly })}>
          {t`只看自选相关`}
        </Checkbox>
        <TextInput
          size="sm"
          className="kc-kn-search"
          type="search"
          value={text}
          placeholder={t`搜索标题、正文、品种`}
          aria-label={t`搜索资讯`}
          onChange={(changed) => onText(changed.target.value)}
        />
        <span className="kc-kn-count" aria-live="polite">
          {filtered ? t`${shown} / ${total} 条` : t`重点 ${keyTotal} · 共 ${total} 条`}
        </span>
      </div>
      {stale?.news && (
        <StaleNote
          className="is-inline kc-kn-stale"
          at={stale.news.at}
          reason={t`快讯：${renderProblem(stale.news.reason, i18n)}`}
        />
      )}
      {stale?.announcements && (
        <StaleNote
          className="is-inline kc-kn-stale"
          at={stale.announcements.at}
          reason={t`公告：${renderProblem(stale.announcements.reason, i18n)}`}
        />
      )}
      {partial && (
        <p className="kc-kn-partial">
          {partial.missing === 'announcements' ? t`公告没取到，只列了快讯：` : t`快讯没取到，只列了公告：`}
          <ReasonText reason={partial.reason} />
        </p>
      )}
      {total === 0 ? (
        <p className="kc-kn-empty">{reason ? <ReasonText reason={reason} /> : t`还没有资讯`}</p>
      ) : shown === 0 ? (
        <div className="kc-kn-empty">
          <p>{t`没有符合筛选的资讯`}</p>
          <Button
            size="sm"
            onClick={() => {
              onFilters({ sources: [], keyOnly: false, mineOnly: false })
              onText('')
            }}
          >
            {t`清除筛选`}
          </Button>
        </div>
      ) : (
        <>
          {top.length > 0 && (
            <section className="kc-kn-top" aria-label={t`重点`}>
              <ol className="kc-kn-cards">
                {top.map((event) => (
                  <li key={`${event.sources[0]}:${event.id}`} className="kc-kn-card">
                    <div className="kc-kn-card-head">
                      <time className="kc-kn-time">{formatHourMinute(event.time, zone)}</time>
                      {badges(event)}
                      {tags(event)}
                    </div>
                    <h3 className="kc-kn-title" title={event.title}>
                      {event.title || '—'}
                    </h3>
                    {event.summary && (
                      <p className="kc-kn-summary" title={event.summary}>
                        {event.summary}
                      </p>
                    )}
                    {(event.symbols.length > 0 || event.count > 1) && (
                      <div className="kc-kn-card-foot">
                        {symbols(event, 3)}
                        {merged(event)}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {more.length > 0 && (
            <section className="kc-kn-more" aria-label={t`更多`}>
              <h3 className="kc-kn-more-head">
                {top.length > 0 ? t`更多 · ${more.length}` : t`资讯 · ${more.length}`}
              </h3>
              <ol className="kc-kn-list">
                {more.map((event) => {
                  const key = `${event.sources[0]}:${event.id}`
                  const expanded = open.has(key)
                  return (
                    <li key={key} className={`kc-kn-row${event.key ? ' is-key' : ''}${expanded ? ' is-open' : ''}`}>
                      <button
                        type="button"
                        className="kc-kn-row-main"
                        aria-expanded={event.summary ? expanded : undefined}
                        disabled={!event.summary}
                        onClick={() => toggle(key)}
                      >
                        <time className="kc-kn-time">{formatHourMinute(event.time, zone)}</time>
                        <span className="kc-kn-row-title" title={event.title}>
                          {event.title || '—'}
                        </span>
                      </button>
                      <span className="kc-kn-row-meta">
                        {tags(event)}
                        {symbols(event, 2)}
                        {merged(event)}
                        {badges(event)}
                      </span>
                      {expanded && event.summary && <p className="kc-kn-row-summary">{event.summary}</p>}
                    </li>
                  )
                })}
              </ol>
            </section>
          )}
        </>
      )}
    </div>
  )
}
