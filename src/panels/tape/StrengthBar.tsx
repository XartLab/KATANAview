// SPDX-License-Identifier: AGPL-3.0-only
// 买方强弱（ATAS 的 Buy/Sell Strength）：一条两色的短条，买的那一段用涨色、卖的用跌色，旁边写主动买占几成，
// 以及口径（按量、半衰期几秒；#1664）：数字是什么、统计多长，不用用户自己猜。
import { t } from '@lingui/core/macro'

export function StrengthBar({ buy, halfLifeSeconds }: { buy: number; halfLifeSeconds: number }) {
  const percent = Math.round(buy * 100)
  return (
    <span
      className="kc-strength"
      title={t({
        message: `买方强弱：主动买量 ÷（主动买量 + 主动卖量）= ${percent}%。按成交量算，不是笔数；方向不明的成交不算。统计窗口是半衰期 ${halfLifeSeconds} 秒的指数衰减，越新的成交权重越大，设置 › 速率与强弱里改`,
        context: 'tooltip',
      })}
    >
      <span className="kc-strength-bar" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </span>
      <span>{t`主动买 ${percent}%`}</span>
      <span className="kc-strength-basis">{t`按量 · 半衰期 ${halfLifeSeconds} 秒`}</span>
    </span>
  )
}
