// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import { defaultName, needsSecrets, providerInfo } from '../connections/connection'
import { CUSTOM_PROVIDER, type ProviderChoice } from '../connections/connection-list'
import { Button } from '../ui/Button'

// 添加连接的第一屏（#1671 决定 2）：一排提供方卡片，点哪个就是哪个，不用下拉。要密钥的（OKX）点开填三样；免密钥的（币安公开行情、模拟行情……）
// 点一下就连上，没有表单。卡片标题就是连上后列表里的那一行的名字（OKX 模拟盘），环境因此不用另外选。

export function ProviderCards({
  providers,
  custom,
  onPick,
  onCancel,
}: {
  providers: readonly ProviderChoice[]
  /** 有本机服务时多一张「自定义 API…」。 */
  custom: boolean
  onPick: (provider: string) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const cards = [
    ...providers.map((item) => ({
      id: item.id,
      title: defaultName(item.id, providerInfo(item.id).envs[0], item.name),
      hint: needsSecrets(item.id)
        ? t`填 API 密钥`
        : providerInfo(item.id).localPath
          ? t`填 vipdoc 路径`
          : t`点一下就连`,
    })),
    ...(custom ? [{ id: CUSTOM_PROVIDER, title: t`自定义 API…`, hint: t`按配置接` }] : []),
  ]
  return (
    <div className="kc-conn-pick" role="group" aria-label={t`选一个提供方`}>
      {cards.map((card) => (
        // 按钮只装名字，提示放在按钮外当描述：名字要含按钮里看得见的全部字（WCAG 2.5.3，axe 4.14 的
        // label-content-name-mismatch），提示进了按钮名字就变长。按钮的 ::after 铺满卡片，整张卡照样能点。
        <div key={card.id} className="kc-conn-pick-card">
          <button
            type="button"
            className="kc-conn-pick-hit"
            aria-describedby={`${id}-${card.id}`}
            onClick={() => onPick(card.id)}
          >
            {card.title}
          </button>
          <small id={`${id}-${card.id}`}>{card.hint}</small>
        </div>
      ))}
      <div className="kc-conn-pick-foot">
        <Button size="sm" onClick={onCancel}>
          {t`取消`}
        </Button>
      </div>
    </div>
  )
}
