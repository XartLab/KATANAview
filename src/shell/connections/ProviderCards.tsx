// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import { defaultName, needsSecrets, providerInfo } from '../../connections/connect/connection'
import { CUSTOM_PROVIDER, type ProviderChoice } from '../../connections/connect/connection-list'
import { Button } from '../../ui/Button'

// 添加连接的第一屏（#1671 决定 2）：一排提供方卡片，点哪个就是哪个，不用下拉。要密钥的（OKX）点开填三样；免密钥的（币安公开行情、模拟行情……）
// 点一下就连上，没有表单。卡片标题就是连上后列表里的那一行的名字（OKX 模拟盘），环境因此不用另外选。

export function ProviderCards({
  providers,
  custom,
  onPick,
  onBitGuide,
  onCancel,
}: {
  providers: readonly ProviderChoice[]
  /** 有本机服务时多一张「自定义 API…」。 */
  custom: boolean
  onPick: (provider: string) => void
  onBitGuide: () => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const cards = [
    ...providers.map((item) => ({
      id: item.id,
      title: defaultName(item.id, providerInfo(item.id).envs[0], item.name),
      hint: providerInfo(item.id).hint?.() ?? (needsSecrets(item.id) ? t`填 API 密钥` : t`点一下就连`),
    })),
    ...(custom ? [{ id: CUSTOM_PROVIDER, title: t`自定义 API…`, hint: t`按配置接` }] : []),
  ]
  return (
    <div className="kc-conn-pick" role="group" aria-label={t`选一个提供方`}>
      {cards.map((card) => (
        <button
          type="button"
          key={card.id}
          className="kc-conn-pick-card"
          aria-label={card.title}
          aria-describedby={`${id}-${card.id}`}
          onClick={() => onPick(card.id)}
        >
          <b>{card.title}</b>
          <small id={`${id}-${card.id}`}>{card.hint}</small>
        </button>
      ))}
      <button type="button" className="kc-conn-pick-card" onClick={onBitGuide}>
        <b>{t`BIT 美股`}</b>
        <small>{t`查看证券 API 开通指南`}</small>
      </button>
      <div className="kc-conn-pick-foot">
        <Button size="sm" onClick={onCancel}>
          {t`取消`}
        </Button>
      </div>
    </div>
  )
}
