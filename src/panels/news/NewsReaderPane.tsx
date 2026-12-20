// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef } from '@katanaview/market/catalog'
import { NewsReader } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { openSourceIds } from '../../connections/connect/connection'
import { useLiveQuotes } from '../../connections/sources/data-sources'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { usePanelHost } from '../kit/host'
import { safeNewsUrl, sessionLabel, type NewsRow } from '../kit/news/news-data'
import { LIVE_SYMBOLS } from './news-model'

// 阅读窗（#2189 第 4 节）：标题；元信息「时间 · 来源 · 盘中（时段，有 market 时才写）」；要点只放一条 gist（没有就不画这一节，不写假要点）；
// 题材；「另见：memberSources」；原文链接。gist、themes 是模型转述的外部文字，一律按纯文本画。涨跌是实时行情（取不到就不写）。

export function NewsReaderPane({
  row,
  onClose,
  onSymbol,
}: {
  row: NewsRow
  onClose: () => void
  onSymbol: (ref: string) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const zone = useDisplayZone()
  const refs = row.symbols.slice(0, LIVE_SYMBOLS)
  const quotes = useLiveQuotes(refs, connections)
  const link = safeNewsUrl(row.url)
  const meta = [
    formatDateTime(row.time, zone),
    row.source,
    row.market && row.session ? sessionLabel(row.session) : null,
  ]
    .filter((part): part is string => part !== null && part !== '')
    .join(' · ')
  return (
    <NewsReader
      title={row.title}
      source={row.source}
      meta={meta}
      symbols={refs.map((ref) => {
        const change = quotes.get(ref)?.changePercent
        return { code: parseSymbolRef(ref).code, ...(change === undefined ? {} : { change }) }
      })}
      keyPoints={row.gist === null ? undefined : [row.gist]}
      labels={{
        reader: t`新闻阅读`,
        keyPoints: t`要点`,
        close: t`关闭阅读`,
        report: t`举报`,
        copyLink: t`复制链接`,
      }}
      onClose={onClose}
      onCopyLink={link === null ? undefined : () => void navigator.clipboard?.writeText(link)}
      onSymbolSelect={(symbol) => {
        const ref = refs.find((item) => parseSymbolRef(item).code === symbol.code)
        if (ref) onSymbol(ref)
      }}
    >
      {row.themes !== null && row.themes.length > 0 && (
        <ul className="kc-news-themes" aria-label={t`题材`}>
          {row.themes.map((theme) => (
            <li key={theme}>{theme}</li>
          ))}
        </ul>
      )}
      {row.memberSources.length > 0 && <p>{t`另见：${row.memberSources.join(', ')}`}</p>}
      {link !== null && (
        <p>
          <a href={link} target="_blank" rel="noopener noreferrer">
            {t`打开原文`}
          </a>
        </p>
      )}
    </NewsReader>
  )
}
