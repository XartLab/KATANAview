// SPDX-License-Identifier: AGPL-3.0-only
import { Search } from 'lucide-react'
import { useState } from 'react'
import { describeServiceStatus, matchCards, SEARCH_FROM, type SourceCardView } from '../connections/connection-view'
import type { LocalServiceState } from '../connections/local-service'
import type { ServiceLinkState } from '../connections/service-link'
import { TextInput } from '../ui/TextInput'
import { ConnectionCard } from './ConnectionCard'

// 「行情数据源」一块：服务报的每个数据源一张卡，多了顶部出搜索。一个数据源都没有时说为什么（多半是本机服务没连上）。

export function DataSourcesPane({
  cards,
  service,
  link,
  onToggle,
}: {
  cards: readonly SourceCardView[]
  service: LocalServiceState
  link: ServiceLinkState
  onToggle: (id: string, on: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const shown = matchCards(cards, query)
  if (cards.length === 0) {
    const status = describeServiceStatus(service, link)
    return (
      <div className="kc-conn-empty" role="status">
        <b>还没有行情数据源</b>
        <p>
          {service.status === 'connected'
            ? '本机服务已经连上，但它现在没有提供任何数据源。'
            : (status.advice ?? status.hint)}
        </p>
      </div>
    )
  }
  return (
    <>
      {cards.length >= SEARCH_FROM && (
        <label className="kc-conn-search">
          <Search aria-hidden="true" />
          <TextInput
            aria-label="搜索数据源"
            placeholder="搜索数据源"
            value={query}
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      )}
      {shown.length === 0 ? (
        <p className="kc-conn-none" role="status">
          没有匹配「{query.trim()}」的数据源
        </p>
      ) : (
        <ul className="kc-conn-grid" aria-label="行情数据源">
          {shown.map((view) => (
            <ConnectionCard key={view.id} view={view} onToggle={() => onToggle(view.id, !view.on)} />
          ))}
        </ul>
      )}
    </>
  )
}
