// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market/instruments'
import { BadgeGroup } from '@katana-ui/react'
import { useBadges } from './use-badge-names'

// 品种名后的板块与风险徽标：照 TradingView 品种名后的上标小字（延迟数据的「D」那一类，2026-10-15 在 cn.tradingview.com 看到，
// 字号、颜色与位置的具体数值待核对）。徽标列表只看 badgesOf，调用处不判断是不是 A 股；悬停写全称与涨跌幅，幅度取自交易规则表。
// 画在 @katana-ui/react 的 BadgeGroup（#1860）；哪些徽标、全称怎么写（按界面语言翻）在 use-badge-names.ts，是应用的事。

/** 品种名后的上标徽标；品种没有板块与标记（主板、加密货币）时什么都不画。 */
export function Badges({ instrument }: { instrument: Pick<Instrument, 'board' | 'flags'> | null | undefined }) {
  const badges = useBadges(instrument)
  return <BadgeGroup items={badges.map(({ badge, text, label }) => ({ id: badge.id, label, text }))} />
}
