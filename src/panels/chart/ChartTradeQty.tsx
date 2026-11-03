// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { PanelContext } from '../kit/types'
import { set } from './shared'
import { parseQtyInput } from './trade-qty'

// 买卖条中间的数量框（照 TradingView 图左上角 Sell / Buy 中间的数量：2026-10-17 读自其官方博客「New Buy/Sell button style」，
// 数量就在下单的按钮旁边改）。原来放在工具条品种旁边，跟买卖没有挨着，还用红框提示「0」；现在没填就是空的，灰字写出实际会用的默认数量。
// 存的还是设置 orderQty（0 = 用品种的默认数量），买卖按钮、右键菜单、「+」菜单读的是同一个值。

export function ChartTradeQty({ ctx, fallback }: { ctx: PanelContext; fallback: string }) {
  const { t } = useLingui()
  // 输入过程中的文字（"0."、"1." 这类中间态不能被数字覆盖掉）；失焦后回到存的值。
  const [draft, setDraft] = useState<string | null>(null)
  const stored =
    typeof ctx.settings.orderQty === 'number' && ctx.settings.orderQty > 0 ? String(ctx.settings.orderQty) : ''
  return (
    <input
      className="kc-trade-qty"
      aria-label={t`数量`}
      title={t({ message: '数量：下单用，留空用品种的默认数量', context: 'tooltip' })}
      inputMode="decimal"
      placeholder={fallback}
      value={draft ?? stored}
      onChange={(event) => {
        const text = event.target.value
        const value = parseQtyInput(text)
        if (value === null) return
        setDraft(text)
        set(ctx, 'orderQty', value)
      }}
      onBlur={() => setDraft(null)}
    />
  )
}
