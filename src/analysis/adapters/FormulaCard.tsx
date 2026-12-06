// SPDX-License-Identifier: AGPL-3.0-only
import { Sparkline } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Eye, EyeOff, SlidersHorizontal } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'
import type { FormulaCard as Card } from '../formula-model'
import { formulaTexts, groupName } from '../formula-texts'

// 一张公式卡片（#2733，照 tick-stock-panel 的 StrategyCard：名称、命中数、监控开关；我们多了比上一交易日、近 20 日走势、阈值设置）。
// 卡片一行高（名字、今日命中、比上一交易日、近 20 日走势），十八张在半屏宽的格子里约五行，把高度留给合并表。
// 卡片主体是一颗按钮：点了把合并表筛成这一条（再点回到全部）；右端两颗图标按钮是「盯着」与阈值设置，不嵌在主按钮里，平时收着、
// 悬停或键盘落到卡片上才出；盯着的公式名字后面一直有一只琥珀色的眼睛。命中数的增减不是涨跌：中性色写「+3」「−2」，不按红涨绿跌上色；走势是中性色的线，没存档的日子断开。

export function FormulaCard({
  card,
  focused,
  onFocus,
  onWatch,
  onSettings,
}: {
  card: Card
  focused: boolean
  onFocus: () => void
  onWatch: (watched: boolean) => void
  onSettings: () => void
}) {
  const { t } = useLingui()
  const texts = formulaTexts(card.id)
  const delta =
    card.delta === null ? '—' : card.delta > 0 ? `+${card.delta}` : card.delta < 0 ? `−${-card.delta}` : '±0'
  const last = card.history.length > 0 ? card.dates[card.dates.length - 1] : ''
  return (
    <div
      className="kc-fs-card"
      data-formula={card.id}
      data-focused={focused || undefined}
      data-watched={card.watched || undefined}
    >
      <button
        type="button"
        className="kc-fs-card-main"
        aria-pressed={focused}
        title={texts.basis}
        aria-label={t`${texts.name}（${groupName(card.group)}）：今天命中 ${card.hits ?? '—'} 只，比上一交易日 ${delta}；点了只看这一条`}
        onClick={onFocus}
      >
        <span className="kc-fs-card-name">
          <span className="kc-fs-card-label">{texts.name}</span>
          {card.watched && <Eye className="kc-fs-card-watched" aria-hidden="true" />}
          {card.tuned && <span className="kc-fs-card-tuned" title={t`阈值改过（只在本机）`} />}
          <span className="kc-fs-card-group" data-group={card.group}>
            {groupName(card.group)}
          </span>
        </span>
        <span className="kc-fs-card-count" data-slot="formula-count">
          {card.hits ?? '—'}
        </span>
        <span className="kc-fs-card-delta" data-slot="formula-delta" title={t`比上一个交易日`}>
          {delta}
        </span>
        <span className="kc-fs-card-spark">
          <Sparkline
            values={card.history}
            variant="line"
            tone="flat"
            showLast={false}
            label={t`近 ${card.history.length} 个交易日每天的命中只数，到 ${last}；没存档的日子空着`}
          />
        </span>
      </button>
      <span className="kc-fs-card-tools">
        <IconButton
          label={card.watched ? t`不再盯着「${texts.name}」` : t`盯着「${texts.name}」：新命中在表里标出`}
          aria-pressed={card.watched}
          className="kc-fs-watch"
          onClick={() => onWatch(!card.watched)}
        >
          {card.watched ? <Eye /> : <EyeOff />}
        </IconButton>
        <IconButton label={t`「${texts.name}」的口径与阈值`} onClick={onSettings}>
          <SlidersHorizontal />
        </IconButton>
      </span>
    </div>
  )
}
