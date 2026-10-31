// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from '@katanaview/market'
import { useBadges } from './use-badge-names'

// 品种名后面的板块与风险徽标：照 TradingView 品种名后的上标小字（延迟数据的「D」那一类，2026-10-15 在 cn.tradingview.com 看到，
// 字号、颜色与位置的具体数值待核对）。徽标列表只看 badgesOf，调用处不判断是不是 A 股；悬停写全称与涨跌幅，幅度取自交易规则表。
// 一个徽标是一个 role=img，名字是全称，读屏读「科创板：涨跌幅 20%」而不是单字「科」。

/** 品种名后的上标徽标；品种没有板块与标记（主板、加密货币）时什么都不画。 */
export function Badges({ instrument }: { instrument: Pick<Instrument, 'board' | 'flags'> | null | undefined }) {
  const badges = useBadges(instrument)
  if (badges.length === 0) return null
  return (
    <span className="k-badges">
      {badges.map(({ badge, text, label }) => (
        <sup key={badge.id} className="k-badge" role="img" aria-label={text} title={text}>
          {label}
        </sup>
      ))}
    </span>
  )
}
