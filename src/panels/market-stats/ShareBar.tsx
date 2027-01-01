// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { formatCompact as compact } from '@katana-ui/react/quant'
import { share } from './market-stats-model'

// 市场统计的比例条（OpenMarket 的 Depth Gauge / Flow Gauge，2026-10-08 读自其截图）：左边买（绿）、右边卖（红）的读数，
// 中间一条灰轨，占多的那一边从自己那头铺它的颜色，铺多长就是它占几成。买卖不只靠颜色分：两个读数悬停有字，读屏念整句。

type Props = { left: number | null; right: number | null; names: readonly [string, string]; label: string }

export function ShareBar({ left, right, names, label }: Props) {
  const { t } = useLingui()
  const ratio = left === null || right === null ? null : share(left, right)
  const leftAhead = ratio !== null && ratio >= 0.5
  const fill = ratio === null ? 0 : leftAhead ? ratio : 1 - ratio
  const text = (value: number | null) => (value === null ? '—' : compact(value))
  // 两边都没有数：说一句，不画两个「—」夹一条空轨。
  if (left === null && right === null) return <span className="kc-share kc-market-section">{t`还没有数据`}</span>
  return (
    <span
      className="kc-share"
      role="img"
      aria-label={t`${label}：${names[0]} ${text(left)}，${names[1]} ${text(right)}`}
    >
      <span className="kc-share-value is-up" title={`${names[0]} ${text(left)}`}>
        {text(left)}
      </span>
      <span className="kc-share-track">
        <span
          className={`kc-share-fill ${leftAhead ? 'is-up' : 'is-down'}`}
          style={{ width: `${fill * 100}%`, [leftAhead ? 'left' : 'right']: 0 }}
        />
      </span>
      <span className="kc-share-value is-down" title={`${names[1]} ${text(right)}`}>
        {text(right)}
      </span>
    </span>
  )
}
