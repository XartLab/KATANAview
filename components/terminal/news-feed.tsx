'use client'

import type { NewsItem } from '@/lib/market-data'

export function NewsFeed({ news }: { news: NewsItem[] }) {
  return (
    <section id="panel-news" className="panel panel-news" aria-label="财经资讯">
      <header className="panel-header">
        <md-icon aria-hidden="true">newspaper</md-icon>
        <h2 className="md-typescale-label-large">资讯 NEWS</h2>
        <span className="panel-header-hint md-typescale-label-small">滚动更新</span>
      </header>
      <div className="news-scroll">
        <md-list class="news-list" aria-label="新闻列表">
          {news.map((item, i) => (
            <div key={item.id}>
              {i > 0 && <md-divider />}
              <md-list-item type="button" class="news-item">
                <div slot="headline" className="news-headline">
                  {item.headline}
                </div>
                <div slot="supporting-text" className="news-meta">
                  <span className="news-tag">{item.tag}</span>
                  <span>{item.source}</span>
                  <span>·</span>
                  <span>{item.time}</span>
                </div>
              </md-list-item>
            </div>
          ))}
        </md-list>
      </div>
    </section>
  )
}
