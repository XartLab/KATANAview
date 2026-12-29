// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { EmphasisProvider } from '@katana-ui/react'
import { NewsFeed } from '@katana-ui/react/blocks'
import { useNewsLabels } from './NewsBody'
import type { PanelContext } from '../kit/types'
import { formatTime } from '../../time/format'
import { priceReaction } from '../ledger-tables/today-model'
import { TodayEmpty } from '../ledger-tables/TodayEmpty'
import { useToday } from '../ledger-tables/use-today'
import { itemOf } from './news-model'

export function TodayNews({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { stories, symbols, fills, feed, host, selected, story, selectStory, style, now } = useToday(ctx)
  const labels = useNewsLabels()
  const open = () => host.showPanel('news')
  const reason =
    feed.status === 'loading'
      ? t`正在读取消息`
      : feed.status === 'no-provider'
        ? t`还没有连接消息源`
        : feed.status === 'error'
          ? feed.reason
          : (feed.incomplete ?? (selected ? t`今天没有与所选范围相关的消息` : t`今天还没有收到消息`))
  if (!stories.length)
    return (
      <div className="kc-today" style={style}>
        <TodayEmpty reason={reason} label={t`查看新闻源`} action={open} />
      </div>
    )
  const items = stories.map((row) => {
    const ref = row.symbols.find((s) => symbols.has(s)) ?? row.symbols[0]
    const change =
      row.reactionPercent ??
      (ref
        ? priceReaction(
            fills.filter((f) => f.instrument === ref),
            row.time,
          )
        : null)
    const item = itemOf(row)
    const reaction = change === null ? '' : `${change > 0 ? '+' : ''}${change.toFixed(2)} %`
    return {
      ...item,
      title: [row.title, item.symbols?.find((_, i) => row.symbols[i] === ref)?.code, reaction]
        .filter(Boolean)
        .join(' · '),
    }
  })
  const current = items.find((item) => item.id === story)
  return (
    <div className="kc-news-panel kc-today-news" style={style}>
      {feed.status === 'ready' && feed.incomplete && <span>{feed.incomplete}</span>}
      <EmphasisProvider value="compact">
        <NewsFeed
          items={items}
          channels={[]}
          sources={[]}
          now={now}
          selected={story}
          onSelect={(item) => selectStory(item.id === story ? null : item.id)}
          labels={{ ...labels, ago: (seconds) => formatTime(now - seconds * 1000) }}
        />
      </EmphasisProvider>
      {current?.href && <a href={current.href} target="_blank" rel="noreferrer">{t`原文`}</a>}
    </div>
  )
}
