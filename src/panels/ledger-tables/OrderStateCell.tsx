// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'

// 订单状态格：状态变了（挂单 → 部分成交 → 已成交）新状态淡入、圆点从小放到原大，看得出这一行刚变过。
// 只比这一格自己见过的上一个状态：虚拟列表滚回来重新挂载时没有「上一个」，不播。

export function OrderStateCell({ state, label }: { state: string; label: string }) {
  const [seen, setSeen] = useState({ state, changes: 0 })
  if (seen.state !== state) setSeen({ state, changes: seen.changes + 1 })
  return (
    <span key={seen.changes} className={`kc-ord-state${seen.changes > 0 ? ' is-changed' : ''}`}>
      <span className={`kc-dt-dot is-${state}`} aria-hidden="true" />
      {label}
    </span>
  )
}
