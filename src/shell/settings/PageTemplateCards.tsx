// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PageTemplate } from '../../analysis/user-page-rows'

export function PageTemplateCards({ onPick }: { onPick: (template: PageTemplate) => void }) {
  const { t } = useLingui()
  const cards: readonly { id: PageTemplate; name: string; text: string }[] = [
    { id: 'dimension', name: t`维度热度榜`, text: t`按类别分组（板块、题材），数每组几只，再算平均、最大、最小。` },
    { id: 'ranking', name: t`指标排名榜`, text: t`按数值排名（涨跌幅、成交额），点一行联动品种。` },
    { id: 'table', name: t`明细表`, text: t`挑几列列出来，能筛、能排。` },
    { id: 'embed', name: t`URL 嵌入页`, text: t`按名字和网址嵌一个 https 网页，只做参考。` },
  ]
  return (
    <ul className="kc-upage-cards" aria-label={t`模板`}>
      {cards.map((card) => (
        <li key={card.id}>
          <button type="button" className="kc-upage-card" onClick={() => onPick(card.id)}>
            <b>{card.name}</b>
            <span>{card.text}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
