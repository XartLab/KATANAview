// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Check, Search } from 'lucide-react'
import { useState } from 'react'
import { isTradingProvider, providerName, PUBLIC_PICKS } from '../../connections/connect/connection'
import { CUSTOM_PROVIDER, type ProviderChoice } from '../../connections/connect/connection-list'
import type { Detected } from '../../connections/sources/detected'
import { TextInput } from '../../ui/TextInput'
import { PAPER, ProviderMark } from './ProviderMark'

// 「添加」这一页：交易账户和行情数据各有一页，只列这一块能用的（2026-12-30 用户定）。一格一家，大图标在上、名字在下，不写副标题。
// 最上面是「在这台电脑上找到了」（QMT），点一下就带着路径往下走；没找到就没有这一组。A 股数据默认就在列表里，不在这儿加。「其他」平时收着，搜索时照样找得到。

/** 添加的是哪一块。 */
export type PickKind = 'account' | 'market'

const ACCOUNT = ['okx', 'binance', 'qmt', PAPER] as const
const MARKET = {
  crypto: Object.keys(PUBLIC_PICKS),
  us: ['alpaca', 'bit'],
}

// 都归「A 股数据」那一行管。
const ASHARE = new Set(['ashare', 'tdx-local'])

export function ProviderPicker({
  kind,
  providers,
  custom,
  found,
  added = [],
  onPick,
  onFound,
}: {
  kind: PickKind
  providers: readonly ProviderChoice[]
  /** 有本机服务时多一格「自定义 API」。 */
  custom: boolean
  /** 服务在这台电脑上找到、还没配的（两块的都传进来，这里按 kind 挑）。 */
  found: readonly Detected[]
  /** 已经在列表里、不能再加一条的。 */
  added?: readonly string[]
  onPick: (provider: string) => void
  onFound: (item: Detected) => void
}) {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const account = kind === 'account'
  // 交易所在行情这一块是它自带的行情，不是账户：各有一格（PUBLIC_PICKS）。
  const known = providers.filter((item) => isTradingProvider(item.id) === account && !ASHARE.has(item.id))
  const all: ProviderChoice[] = account
    ? [...known, { id: PAPER, name: t`本机模拟` }]
    : [
        ...Object.entries(PUBLIC_PICKS).map(([id, provider]) => ({ id, name: providerName(provider) })),
        ...known,
        ...(custom ? [{ id: CUSTOM_PROVIDER, name: t`自定义 API` }] : []),
      ]
  const word = query.trim().toLowerCase()
  const shown = all.filter((item) => item.name.toLowerCase().includes(word) || item.id.includes(word))
  const of = (ids: readonly string[]) => ids.flatMap((id) => shown.find((item) => item.id === id) ?? [])
  const groups = (
    account
      ? // 现在只有四家，不分组；多了再按市场分。
        [{ title: null, items: of(ACCOUNT) }]
      : [
          { title: t`加密`, items: of(MARKET.crypto) },
          { title: t`美股`, items: of(MARKET.us) },
        ]
  ).filter((group) => group.items.length > 0)
  const listed = new Set<string>(account ? ACCOUNT : Object.values(MARKET).flat())
  const rest = shown.filter((item) => !listed.has(item.id))
  const here = account ? found.filter((item) => isTradingProvider(item.provider)) : []
  // 摆在最前面的只有能选的那几家（QMT）；别的（策略引擎）跟它自己那一格一样收在「其他」里。
  const ahead = here.filter((item) => listed.has(item.provider))
  const tucked = here.filter((item) => !listed.has(item.provider))
  const nameOf = (id: string) => providers.find((item) => item.id === id)?.name ?? id
  const tiles = (items: readonly ProviderChoice[]) => (
    <div className="kc-conn-tiles">
      {items.map((item) => (
        <button type="button" className="kc-conn-tile" key={item.id} onClick={() => onPick(item.id)}>
          <ProviderMark provider={PUBLIC_PICKS[item.id] ?? item.id} size={44} />
          <span>{item.name}</span>
          {added.includes(item.id) && <Check className="kc-conn-tile-on" role="img" aria-label={t`已添加`} />}
        </button>
      ))}
    </div>
  )
  const foundList = (items: readonly Detected[]) =>
    items.length > 0 && (
      <section>
        <h3>{t`在这台电脑上找到了`}</h3>
        <div className="kc-conn-found">
          {items.map((item) => (
            <button type="button" className="kc-conn-found-item" key={item.provider} onClick={() => onFound(item)}>
              <ProviderMark provider={item.provider} size={32} />
              <span>
                <b>{nameOf(item.provider)}</b>
                <small title={item.summary}>{item.summary}</small>
              </span>
              <span className="kc-conn-found-go">{t({ message: '连接', context: 'verb' })}</span>
            </button>
          ))}
        </div>
      </section>
    )
  return (
    <div className="kc-conn-pick" role="group" aria-label={t`选一个提供方`}>
      {foundList(ahead)}
      {!account && (
        <span className="kc-conn-search">
          <Search aria-hidden="true" />
          <TextInput
            value={query}
            placeholder={t`搜索`}
            aria-label={t`搜索交易所或数据源`}
            onChange={(event) => setQuery(event.target.value)}
          />
        </span>
      )}
      {groups.map((group) => (
        <section key={group.title ?? 'all'}>
          {group.title !== null && <h3>{group.title}</h3>}
          {tiles(group.items)}
        </section>
      ))}
      {rest.length > 0 &&
        (word === '' ? (
          <details className="kc-conn-extra kc-conn-rest">
            <summary>{t`其他`}</summary>
            {foundList(tucked)}
            {tiles(rest)}
          </details>
        ) : (
          <section>
            <h3>{t`其他`}</h3>
            {tiles(rest)}
          </section>
        ))}
      {groups.length === 0 && rest.length === 0 && <p className="kc-conn-none">{t`没有找到`}</p>}
    </div>
  )
}
