// SPDX-License-Identifier: AGPL-3.0-only
import { ThemeCard, themeCardFigures, type ThemeCardLabels } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { windowSortKey } from '@katanaview/market/cn-limit-window'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import type { PoolThemeCard } from '../cn-pieces'
import { cnLabelsFor } from './cn-labels'
import { HoverLayer, type HoverInfo } from './HoverLayer'
import { StockMark } from './ThemeIcon'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（ThemeCard）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。
// 选中态、成交额条、成员分时都是件本体画的（KatanaUI #278，#2470 升上来）：应用层不再自己给卡描边。
// 最高几天几板（#3004）：件的卡头只有「几涨停」「最高几板」两枚胶囊，没有放几天几板的地方。这里不用 ThemeCards 整排，逐张画 ThemeCard
// （外面那层照 ThemeCards：k-theme-cards 一排、k-theme-cell 一格，成交额条按这一排最大的定满格），每张卡给自己的文案，
// 「最高几板」那枚胶囊写这张卡最强的一轮（几天几板强过最高连板时写「10天9板」）。应搬到 KatanaUI：ThemeCardData 加一项「最强几天几板」，卡头自己画一枚胶囊。

/**
 * 卡头「最高几板」胶囊的字：这张卡最强的一轮。最高连板（天数等于板数）与最强的断过板的几天几板比排序值（板数多的强，同板数天数少的强），
 * 连板强写「4板」，几天几板强写「10天9板」；只写一个。两样都不到两板是 null（不画胶囊，件的规矩：两板以下不画）。
 * 试过两个都写（「4板 · 10天9板」）：220px 的卡里胶囊把题材名挤成「消.」（2026-12-23 在浏览器里看到），所以只写强的那个。
 */
export function highestText(
  highestBoard: (boards: number) => string,
  daysBoards: (days: number, boards: number) => string,
  maxStreak: number | null | undefined,
  best: { days: number; boards: number } | null | undefined,
): string | null {
  const streak = maxStreak !== null && maxStreak !== undefined && maxStreak >= 2 ? maxStreak : null
  const window = best && best.days > best.boards && best.boards >= 2 ? best : null
  if (window && (streak === null || windowSortKey(window)! > windowSortKey({ days: streak, boards: streak })!))
    return daysBoards(window.days, window.boards)
  return streak === null ? null : highestBoard(streak)
}

/** 题材卡：每张卡一个题材（名称、涨停家数、最高板、成交额、催化、成员）；点成员联动到这只票，点卡头或卡脚选这个题材。 */
export function ThemeCardsView({
  themes,
  cards,
  onSelect,
  onPick,
  selected,
  dimmed,
  reason,
}: {
  themes: readonly PoolThemeCard[]
  cards: ReadonlyMap<string, HoverInfo>
  onSelect?: (code: string) => void
  /** 点卡头或卡脚：这张卡的题材 key（就是题材名）。 */
  onPick?: (key: string) => void
  /** 当前选中的题材 key。 */
  selected?: string
  /** 看板选中了这一排里的一个题材：别的卡变暗。 */
  dimmed?: boolean
  reason?: string | Problem | null
}) {
  const { i18n } = useLingui()
  const pack = cnLabelsFor(i18n.locale)
  const labels = pack.themeCard
  if (themes.length === 0)
    return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : labels.noMembers}</p>
  const largest = Math.max(0, ...themes.map((theme) => (typeof theme.amount === 'number' ? theme.amount : 0)))
  return (
    <HoverLayer cards={cards}>
      <div className="k-theme-cards" data-slot="theme-cards" role="list" aria-label={labels.row}>
        {themes.map(({ bestWindow, ...theme }, position) => {
          // 最高连板：题材表给了照用，没给照件的算法取成员里最高的（themeCardFigures）。
          const maxStreak = themeCardFigures(theme).highest
          const text = highestText(labels.highestBoard, pack.streak.daysBoards, maxStreak, bestWindow?.window)
          // 胶囊的字整句由这张卡自己的文案给；板数只用来让件画出胶囊（两板以上才画），所以有字时给一个不小于 2 的数。
          const own: ThemeCardLabels = { ...labels, highestBoard: () => text ?? '' }
          return (
            <div
              role="listitem"
              key={theme.key}
              className={`k-theme-cell${dimmed && selected !== theme.key ? ' is-dimmed' : ''}`}
              data-focused={dimmed && selected === theme.key ? '' : undefined}
            >
              <ThemeCard
                theme={{
                  ...theme,
                  highestBoard: text === null ? null : Math.max(2, maxStreak ?? 0),
                  members: theme.members.map((member) => ({
                    ...member,
                    mark: (
                      <span className="kc-mark-slot">
                        <StockMark symbol={member.code} theme={theme.name} />
                      </span>
                    ),
                  })),
                }}
                index={position + 1}
                selected={selected === theme.key}
                onSelect={onPick}
                amountShare={largest > 0 && typeof theme.amount === 'number' ? theme.amount / largest : undefined}
                onOpen={onPick}
                onSelectMember={onSelect ? (member) => onSelect(member.code) : undefined}
                labels={own}
              />
            </div>
          )
        })}
      </div>
    </HoverLayer>
  )
}
