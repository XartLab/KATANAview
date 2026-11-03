// SPDX-License-Identifier: AGPL-3.0-only
// 买方强弱（ATAS 的 Buy/Sell Strength）：一条两色的短条，买的那一段用涨色、卖的用跌色，旁边写买占几成。
import { t } from '@lingui/core/macro'

export function StrengthBar({ buy }: { buy: number }) {
  const percent = Math.round(buy * 100)
  return (
    <span
      className="kc-strength"
      title={t({ message: `买方强弱：主动买占 ${percent}%（按设置里的半衰期衰减）`, context: 'tooltip' })}
    >
      <span className="kc-strength-bar" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </span>
      <span>{t`买 ${percent}%`}</span>
    </span>
  )
}
