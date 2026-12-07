// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PageTemplate } from '../analysis/user-page-rows'

// 新建自建页面时挑模板（#2783）：三种能用的各一张卡（名字加一句它画什么），第四种 URL 嵌入页等 #2753（网页格）合了再做，
// 先放一张灰着的卡写「即将提供」，不假装能点。应搬到 KatanaUI（通用的「几张选项卡挑一个」）。
export function PageTemplateCards({ onPick }: { onPick: (template: PageTemplate) => void }) {
  const { t } = useLingui()
  const cards: readonly { id: PageTemplate; name: string; text: string }[] = [
    { id: 'dimension', name: t`维度热度榜`, text: t`按一个类别分组（板块、题材），数每组几只，再算平均、最大、最小。` },
    { id: 'ranking', name: t`指标排名榜`, text: t`按一个数值排名（涨跌幅、成交额），前面标名次，点一行联动品种。` },
    { id: 'table', name: t`明细表`, text: t`挑几列照原样列出，能筛、能排。` },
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
      <li>
        <button type="button" className="kc-upage-card" disabled aria-describedby="kc-upage-embed-soon">
          <b>{t`URL 嵌入页`}</b>
          <span id="kc-upage-embed-soon">{t`即将提供：嵌入网页要跟网页格用同一套安全限制，网页格做好后开放。`}</span>
        </button>
      </li>
    </ul>
  )
}
