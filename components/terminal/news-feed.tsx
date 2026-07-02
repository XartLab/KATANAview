'use client'

import type { NewsItem } from '@/lib/market-data'
import { newsSentiment, SENTIMENT_LABEL } from '@/lib/terminal-data'
import { PanelShell } from './panel-shell'

export function NewsFeed({
  news,
  onClose,
}: {
  news: NewsItem[]
  onClose?: () => void
}) {
  return (
    <PanelShell
      icon="newspaper"
      title="资讯 NEWS"
      hint="AI 情绪 · 滚动更新"
      onClose={onClose}
      bodyClassName="news-scroll"
    >
      <md-list class="news-list" aria-label="新闻列表">
        {news.map((item, i) => {
          const s = newsSentiment(item.headline)
          return (
            <div key={item.id}>
              {i > 0 && <md-divider />}
              <md-list-item type="button" class="news-item">
                <div slot="headline" className="news-headline">
                  {item.headline}
                </div>
                <div slot="supporting-text" className="news-meta">
                  <span className={`news-sentiment sentiment-${s}`}>
                    {SENTIMENT_LABEL[s]}
                  </span>
                  <span className="news-tag">{item.tag}</span>
                  <span>{item.source}</span>
                  <span>·</span>
                  <span>{item.time}</span>
                </div>
              </md-list-item>
            </div>
          )
        })}
      </md-list>
    </PanelShell>
  )
}
