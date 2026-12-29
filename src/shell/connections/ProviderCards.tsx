// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ChevronRight } from 'lucide-react'
import { useId } from 'react'
import {
  connectionEnvName,
  defaultName,
  hasAccount,
  needsSecrets,
  OKX_PUBLIC_ID,
  providerInfo,
  type ConnectionEnv,
} from '../../connections/connect/connection'
import { CUSTOM_PROVIDER, type ProviderChoice } from '../../connections/connect/connection-list'
import { PAPER, ProviderMark } from './ProviderMark'

// 添加连接的第一屏（#1671 决定 2）：点哪个就是哪个，不用下拉。要密钥的点开填表；免密钥的点一下就连上，没有表单。
// 标题就是连上后表里那一行的名字。按人要办的事分四组：练手、看行情、接自己的账户、其他；模拟盘在前，
// 碰真钱要人自己点那张写着「实盘」的。先选提供方再填，照 ATAS X 的 Add connection。

type Card = { key: string; id: string; env?: ConnectionEnv; title: string; hint: string; added?: boolean }

export function ProviderCards({
  providers,
  custom,
  paper = false,
  added = [],
  onPick,
}: {
  providers: readonly ProviderChoice[]
  /** 有本机服务时多一张「自定义 API…」。 */
  custom: boolean
  /** 能开模拟盘账户（列表里的添加才有）。 */
  paper?: boolean
  /** 已经在表里的免密钥提供方：标出来，免得以为没连上。 */
  added?: readonly string[]
  onPick: (provider: string, env?: ConnectionEnv) => void
}) {
  const { t } = useLingui()
  const id = useId()
  const cards = providers.flatMap((item): (Card & { group: 'practice' | 'market' | 'account' | 'more' })[] => {
    const { envs, hint, envRequired, process } = providerInfo(item.id)
    const secret = needsSecrets(item.id)
    const base = hint?.() ?? (secret ? t`填 API 密钥` : t`不用密钥，点一下就连`)
    if (process) return [{ key: item.id, id: item.id, title: item.name, hint: base, group: 'more' }]
    if (!hasAccount(item.id) || envs.length < 2)
      return [
        {
          key: item.id,
          id: item.id,
          title: defaultName(item.id, envs[0]!, item.name),
          hint: base,
          added: added.includes(item.id),
          group: 'market',
        },
      ]
    return envs.map((env) => ({
      key: `${item.id}-${env}`,
      id: item.id,
      env,
      title: defaultName(item.id, env, item.name),
      // 环境只是个标签、改不了实际登录账户的（QMT），不能写「不用真钱」，也不放进「练手」。
      hint: env === 'live' ? base : envRequired ? t`登着实盘却选模拟盘，会下真单` : t`不用真钱 · ${base}`,
      group: env === 'demo' && !envRequired ? 'practice' : 'account',
    }))
  })
  const of = (group: (typeof cards)[number]['group']): Card[] => cards.filter((card) => card.group === group)
  const groups: { title: string; cards: Card[] }[] = [
    {
      title: t`练手，不用真钱`,
      cards: [
        ...(paper ? [{ key: PAPER, id: PAPER, title: t`模拟盘账户`, hint: t`不用密钥，A 股和加密都行` }] : []),
        ...of('practice'),
      ],
    },
    {
      title: t`看行情`,
      cards: [
        {
          key: OKX_PUBLIC_ID,
          id: OKX_PUBLIC_ID,
          title: t`OKX 公开行情`,
          hint: t`不用密钥，点一下就连`,
          added: added.includes(OKX_PUBLIC_ID),
        },
        ...of('market'),
      ],
    },
    { title: t`接自己的交易账户`, cards: of('account') },
    {
      title: t`其他`,
      cards: [
        ...of('more'),
        ...(custom ? [{ key: CUSTOM_PROVIDER, id: CUSTOM_PROVIDER, title: t`自定义 API…`, hint: t`按配置接` }] : []),
      ],
    },
  ]
  return (
    <div className="kc-conn-pick" role="group" aria-label={t`选一个提供方`}>
      {groups
        .filter((group) => group.cards.length > 0)
        .map((group) => (
          <section key={group.title} aria-label={group.title}>
            <h4>{group.title}</h4>
            <div className="kc-conn-pick-cards">
              {group.cards.map((card) => (
                <button
                  type="button"
                  key={card.key}
                  className="kc-conn-pick-card"
                  aria-label={card.title}
                  aria-describedby={`${id}-${card.key}`}
                  onClick={() => onPick(card.id, card.env)}
                >
                  <ProviderMark provider={card.id === OKX_PUBLIC_ID ? 'okx' : card.id} name={card.title} />
                  <span>
                    <b>{card.title}</b>
                    <small id={`${id}-${card.key}`}>{card.hint}</small>
                  </span>
                  {card.env === 'live' ? (
                    <span className="kc-conn-env" data-env="live">
                      {connectionEnvName(card.id, card.env)}
                    </span>
                  ) : card.added ? (
                    <small className="kc-conn-added">{t`已添加`}</small>
                  ) : (
                    <ChevronRight aria-hidden="true" />
                  )}
                </button>
              ))}
            </div>
          </section>
        ))}
    </div>
  )
}
