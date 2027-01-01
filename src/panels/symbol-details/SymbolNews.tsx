// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Alert, AlertTitle, AlertDescription } from '@katana-ui/react'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { safeNewsUrl } from '../kit/news/news-data'
import type { PanelContext } from '../kit/types'
import { useSymbolNews } from './use-symbol-news'

// 品种详情的「新闻」一节（#2189 第 8 节）：只展示最新一条，写时间、来源、标题（有原文链接的点标题打开）；
// 底部「更多」在旁边开新闻面板，筛选这个标的。没装新闻包时写原因与怎么开（同图表事件栏的说法，NewsRail.tsx），不画假数据；
// 不写「未实装」：功能做好了，缺的是数据源（PR #2433 第 96 轮评审）。

export function SymbolNews({ ctx, symbol, query }: { ctx: PanelContext; symbol: string; query?: string }) {
  const { t } = useLingui()
  useDisplayZone()
  const host = usePanelHost()
  const news = useSymbolNews(symbol, query)
  // 详情里的头条不带分类，面板也不带默认的「财经」分类，不然点「更多」看到的反而比详情里少。
  const more = () =>
    host.placePanel(ctx.instance.id, 'news', { symbols: query ? [] : [symbol], query: query ?? '', categories: [] })
  if (news.status === 'ready' && news.rows.length) {
    const row = news.rows[0]
    const link = safeNewsUrl(row.url)
    return (
      <Alert role="note" className="kc-sd-headline" aria-label={t`新闻`} data-testid="sd-news">
        <AlertTitle>
          {query ? t`${query} 相关新闻` : t`新闻`} · {formatMonthDayMinute(row.time)} · {row.source}
        </AlertTitle>
        <AlertDescription>
          {link ? (
            <a href={link} target="_blank" rel="noopener noreferrer">
              {row.title}
            </a>
          ) : (
            row.title
          )}
          <Button size="sm" variant="link" onClick={more}>{t`更多`}</Button>
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <section className="kc-sd-section is-inline" aria-label={t`新闻`} data-testid="sd-news">
      <h4>{t`新闻`}</h4>
      {news.status === 'no-market' ? (
        <p className="kc-sd-empty">{t`这个市场的品种没有新闻`}</p>
      ) : news.status === 'no-provider' ? (
        <p className="kc-sd-empty">{t`没有新闻数据源：装新闻包并起新闻服务`}</p>
      ) : news.status === 'loading' ? (
        <p className="kc-sd-empty">{t`正在取新闻…`}</p>
      ) : news.status === 'error' ? (
        <p className="kc-sd-empty is-warn" role="alert">
          {news.reason}
        </p>
      ) : (
        <>
          <p className="kc-sd-empty">{t`这个品种还没有新闻`}</p>
          <Button size="sm" onClick={more}>
            {t`更多`}
          </Button>
        </>
      )}
    </section>
  )
}
