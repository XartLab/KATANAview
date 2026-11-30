// SPDX-License-Identifier: AGPL-3.0-only
import { ThemeCards, type ThemeCardData } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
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
  reason,
}: {
  themes: readonly ThemeCardData[]
  cards: ReadonlyMap<string, HoverInfo>
  onSelect?: (code: string) => void
  /** 点卡脚：这张卡的题材 key（就是题材名）。 */
  onOpen?: (key: string) => void
  reason?: string | Problem | null
}) {
  const { i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale).themeCard
  if (themes.length === 0)
    return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : labels.noMembers}</p>
  return (
    <HoverLayer cards={cards}>
      <ThemeCards
        themes={themes}
        labels={labels}
        onOpen={onOpen}
        onSelectMember={onSelect ? (member) => onSelect(member.code) : undefined}
      />
    </HoverLayer>
  )
}
