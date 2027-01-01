// SPDX-License-Identifier: AGPL-3.0-only
import { SearchField, Sparkline, Button } from '@katana-ui/react'
import type { CnFormulaGroup } from '@katanaview/market/cn-formulas'
import { useLingui } from '@lingui/react/macro'
import { Eye } from 'lucide-react'
import { useId, useState } from 'react'
import type { FormulaCard } from '../formula-model'
import { formulaTexts, groupName } from '../formula-texts'

// 选股公式的左栏（#2733）：照复盘吧公式选股的左栏（可搜索、按分组的竖列表，84x.cn/xg 2026-12-06 看），每一行多带我们的今日命中、比上一交易日与近 20 日走势
// （复盘吧左栏没有命中数；tick-stock-panel 的策略卡片有命中数、没有走势）。最上面一行是「全部」（合并结果）。
// 搜名字与口径；一行是一颗按钮（aria-pressed 是当前选的那条），点了右边换成这一条。增减不是涨跌：中性色。

const GROUPS: readonly CnFormulaGroup[] = ['trend', 'swing', 'range']

const deltaText = (delta: number | null) =>
  delta === null ? '' : delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : '±0'

export function FormulaRail({
  cards,
  total,
  focus,
  onFocus,
}: {
  cards: readonly FormulaCard[]
  /** 合并结果里几只。 */
  total: number
  focus: string | null
  onFocus: (id: string) => void
}) {
  const { t } = useLingui()
  const [search, setSearch] = useState('')
  const listId = useId()
  const needle = search.trim().toLowerCase()
  const shown = needle
    ? cards.filter((card) => {
        const texts = formulaTexts(card.id)
        return `${texts.name} ${texts.basis} ${card.id}`.toLowerCase().includes(needle)
      })
    : cards
  return (
    <nav className="kc-fs-rail" aria-label={t`选股公式`}>
      <SearchField
        size="sm"
        className="kc-fs-rail-search"
        label={t`搜公式名 / 口径`}
        labels={{ clear: t`清空搜索` }}
        aria-controls={listId}
        value={search}
        onValueChange={setSearch}
      />
      <Button
        variant="ghost"
        className="kc-fs-rail-item is-all"
        aria-pressed={focus === null}
        onClick={() => onFocus('')}
      >
        <span className="kc-fs-rail-name">{t`全部公式`}</span>
        <span className="kc-fs-rail-count">{total}</span>
      </Button>
      <div id={listId} className="kc-fs-rail-list">
        {GROUPS.map((group) => {
          const items = shown.filter((card) => card.group === group)
          if (items.length === 0) return null
          return (
            <section key={group} className="kc-fs-rail-group" aria-label={groupName(group)}>
              <h4 className="kc-fs-rail-title">
                {groupName(group)} <span>{items.length}</span>
              </h4>
              {items.map((card) => {
                const texts = formulaTexts(card.id)
                return (
                  <Button
                    variant="ghost"
                    key={card.id}
                    className="kc-fs-rail-item"
                    data-formula={card.id}
                    aria-pressed={focus === card.id}
                    title={texts.basis}
                    aria-label={t`${texts.name}：命中 ${card.hits ?? '—'} 只，较上一交易日 ${deltaText(card.delta) || '—'}`}
                    onClick={() => onFocus(card.id)}
                  >
                    <span className="kc-fs-rail-name">
                      <span className="kc-fs-rail-label">{texts.name}</span>
                      {card.watched && <Eye className="kc-fs-rail-watched" aria-hidden="true" />}
                      {card.tuned && <span className="kc-fs-rail-tuned" aria-hidden="true" />}
                    </span>
                    <span className="kc-fs-rail-spark" aria-hidden="true">
                      <Sparkline
                        values={card.history}
                        variant="line"
                        tone="flat"
                        showLast={false}
                        label={t`近 ${card.history.length} 个交易日每天的命中只数`}
                      />
                    </span>
                    <span
                      className="kc-fs-rail-count"
                      data-slot="formula-count"
                      data-zero={card.hits === 0 ? '' : undefined}
                    >
                      {card.hits ?? '—'}
                    </span>
                    <span className="kc-fs-rail-delta" data-slot="formula-delta">
                      {deltaText(card.delta)}
                    </span>
                  </Button>
                )
              })}
            </section>
          )
        })}
        {shown.length === 0 && <p className="kc-fs-empty">{t`没有对得上的公式`}</p>}
      </div>
    </nav>
  )
}
