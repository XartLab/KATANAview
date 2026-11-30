// SPDX-License-Identifier: AGPL-3.0-only
import { ThemeCards, type ThemeCardData } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { cnLabelsFor } from './cn-labels'
import { HoverLayer, type HoverInfo } from './HoverLayer'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（ThemeCards）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。

/** 题材卡：每张卡一个题材（名称、涨停家数、最高板、催化、成员）；点成员联动到这只票。 */
export function ThemeCardsView({
  themes,
  cards,
  onSelect,
  onOpen,
  selected,
  reason,
}: {
  themes: readonly ThemeCardData[]
  cards: ReadonlyMap<string, HoverInfo>
  onSelect?: (code: string) => void
  /** 点卡脚：这张卡的题材 key（就是题材名）。 */
  onOpen?: (key: string) => void
  /** 当前选中的题材 key：这张卡描边高亮（KatanaUI 的 ThemeCards 没有选中态，应用层按 data-key 标）。 */
  selected?: string
  reason?: string | Problem | null
}) {
  const { i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale).themeCard
  const root = useRef<HTMLDivElement>(null)
  // 选中态标在卡上：件自己没有这个属性，卡的 data-key 就是题材 key。样式在 analysis.css（.kc-an-theme-cards），描边是 CSS 过渡。
  useEffect(() => {
    root.current?.querySelectorAll<HTMLElement>('[data-slot="theme-card"]').forEach((card) => {
      if (selected !== undefined && card.dataset.key === selected) {
        card.dataset.selected = ''
        card.setAttribute('aria-current', 'true')
      } else {
        delete card.dataset.selected
        card.removeAttribute('aria-current')
      }
    })
  }, [selected, themes])
  if (themes.length === 0)
    return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : labels.noMembers}</p>
  return (
    <HoverLayer cards={cards}>
      <div ref={root} className="kc-an-theme-cards">
        <ThemeCards
          themes={themes}
          labels={labels}
          onOpen={onOpen}
          onSelectMember={onSelect ? (member) => onSelect(member.code) : undefined}
        />
      </div>
    </HoverLayer>
  )
}
