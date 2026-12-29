// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Check, Search } from 'lucide-react'
import { useState } from 'react'
import { CUSTOM_PROVIDER, type ProviderChoice } from '../../connections/connect/connection-list'
import { TextInput } from '../../ui/TextInput'
import { PAPER, ProviderMark } from './ProviderMark'

// 「添加连接」这一页：一格一家，大图标在上、名字在下，不写副标题；按市场分组，常用的在前，带搜索。一家只出现一次，点了直接往下走。

const CRYPTO: readonly string[] = ['okx', 'binance']
const ASHARE: readonly string[] = ['qmt', 'ashare', 'tdx-local']
const US: readonly string[] = ['bit', 'alpaca']

export function ProviderPicker({
  providers,
  custom,
  added = [],
  onPick,
}: {
  providers: readonly ProviderChoice[]
  /** 有本机服务时多一格「自定义 API」。 */
  custom: boolean
  /** 已经在列表里、不能再加一条的。 */
  added?: readonly string[]
  onPick: (provider: string) => void
}) {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const all: ProviderChoice[] = [
    { id: PAPER, name: t`本机模拟` },
    ...providers,
    ...(custom ? [{ id: CUSTOM_PROVIDER, name: t`自定义 API` }] : []),
  ]
  const word = query.trim().toLowerCase()
  const found = all.filter((item) => item.name.toLowerCase().includes(word) || item.id.includes(word))
  const of = (ids: readonly string[]) => ids.flatMap((id) => found.find((item) => item.id === id) ?? [])
  const groups = [
    { title: t`加密`, items: of(CRYPTO) },
    { title: t`A 股`, items: of(ASHARE) },
    { title: t`美股`, items: of(US) },
    { title: t`其他`, items: found.filter((item) => ![...CRYPTO, ...ASHARE, ...US].includes(item.id)) },
  ].filter((group) => group.items.length > 0)
  return (
    <div className="kc-conn-pick" role="group" aria-label={t`选一个提供方`}>
      <span className="kc-conn-search">
        <Search aria-hidden="true" />
        <TextInput
          value={query}
          placeholder={t`搜索`}
          aria-label={t`搜索交易所或数据源`}
          onChange={(event) => setQuery(event.target.value)}
        />
      </span>
      {groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          <div className="kc-conn-tiles">
            {group.items.map((item) => (
              <button type="button" className="kc-conn-tile" key={item.id} onClick={() => onPick(item.id)}>
                <ProviderMark provider={item.id} size={44} />
                <span>{item.name}</span>
                {added.includes(item.id) && <Check className="kc-conn-tile-on" role="img" aria-label={t`已添加`} />}
              </button>
            ))}
          </div>
        </section>
      ))}
      {groups.length === 0 && <p className="kc-conn-none">{t`没有找到`}</p>}
    </div>
  )
}
