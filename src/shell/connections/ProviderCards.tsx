// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import {
  defaultName,
  needsSecrets,
  OKX_PUBLIC_ID,
  providerInfo,
  type ConnectionEnv,
} from '../../connections/connect/connection'
import { CUSTOM_PROVIDER, type ProviderChoice } from '../../connections/connect/connection-list'
import { Button } from '../../ui/Button'

// 添加连接的第一屏（#1671 决定 2）：一排提供方卡片，点哪个就是哪个，不用下拉。要密钥的（OKX）点开填三样；免密钥的（币安公开行情、模拟行情……）
// 点一下就连上，没有表单。卡片标题就是连上后列表里的那一行的名字（OKX 模拟盘）。要密钥又分模拟盘和实盘的，一个环境一张卡，
// 模拟盘在前：碰真钱要人自己点那张写着「实盘」的。

export function ProviderCards({
  providers,
  custom,
  onPick,
  onCancel,
}: {
  providers: readonly ProviderChoice[]
  /** 有本机服务时多一张「自定义 API…」。 */
  custom: boolean
  onPick: (provider: string, env?: ConnectionEnv) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const cards: { key: string; id: string; env?: ConnectionEnv; title: string; hint: string }[] = [
    // 第一张：不填任何东西就能看 OKX 的真行情（BTC 永续等），要下单再回头加下面带密钥的 OKX。
    { key: OKX_PUBLIC_ID, id: OKX_PUBLIC_ID, title: t`OKX 公开行情`, hint: t`不用密钥，点一下就连` },
    ...providers.flatMap((item) => {
      const { envs, hint, envRequired } = providerInfo(item.id)
      const base = hint?.() ?? (needsSecrets(item.id) ? t`填 API 密钥` : t`点一下就连`)
      if (!needsSecrets(item.id) || envs.length < 2)
        return [{ key: item.id, id: item.id, title: defaultName(item.id, envs[0]!, item.name), hint: base }]
      return envs.map((env) => ({
        key: `${item.id}-${env}`,
        id: item.id,
        env,
        title: defaultName(item.id, env, item.name),
        hint:
          env === 'live'
            ? t`真钱账户 · ${base}`
            : // 环境只是个标签、改不了实际登录账户的（QMT），不能写「不用真钱」。
              envRequired
              ? t`按 QMT 里实际登录的账户选。这个选项改不了 QMT 实际登录的账户：登着实盘却选模拟盘，会下真单。· ${base}`
              : t`不用真钱 · ${base}`,
      }))
    }),
    ...(custom ? [{ key: CUSTOM_PROVIDER, id: CUSTOM_PROVIDER, title: t`自定义 API…`, hint: t`按配置接` }] : []),
  ]
  return (
    <div className="kc-conn-pick" role="group" aria-label={t`选一个提供方`}>
      {cards.map((card) => (
        <button
          type="button"
          key={card.key}
          className="kc-conn-pick-card"
          aria-label={card.title}
          aria-describedby={`${id}-${card.key}`}
          onClick={() => onPick(card.id, card.env)}
        >
          <b>{card.title}</b>
          <small id={`${id}-${card.key}`}>{card.hint}</small>
        </button>
      ))}
      <div className="kc-conn-pick-foot">
        <Button size="sm" onClick={onCancel}>
          {t`取消`}
        </Button>
      </div>
    </div>
  )
}
