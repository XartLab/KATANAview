'use client'

import { useKdSubscription } from '@/lib/kd-feed/provider'
import { newsSentiment, SENTIMENT_LABEL } from '@/lib/terminal-data'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'

export function NewsFeedPanel(_props: PanelComponentProps) {
  const news = useKdSubscription({ channel: 'news' })
  const items = news?.items ?? []

  return (
    <div className="dk-body dk-scroll news-feed">
      <ul className="news-list">
        {items.map((n) => {
          const s = newsSentiment(n.headline)
          return (
            <li key={n.id} className="news-item">
              <div className="news-meta">
                <span className="news-time mono">{n.time}</span>
                <span className="dk-chip sm">{n.tag}</span>
                <span className={`news-sent sent-${s}`}>{SENTIMENT_LABEL[s]}</span>
              </div>
              <p className="news-headline">{n.headline}</p>
              <span className="news-source">{n.source}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
