// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { DateTimeInput } from '../../ui/DateTimeInput'
import type { PanelContext } from '../kit/types'
import { TRADE_DATE } from '../kit/analysis-body/trade-date'

// 分析组件工具条上的交易日（#444）：工具的定义里用到 /tradeDate 才显示（spec.tsx 的 available）。
// 带同步的设置，改了走 ctx.dispatch，同组的分析组件跟着换；空串是没选，按数据集默认的最近一个交易日。

export function TradeDateTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const value = String(ctx.settings.tradeDate)
  return (
    <span className="kc-tool-channel">
      <DateTimeInput
        label={t`交易日`}
        size="sm"
        date={TRADE_DATE.test(value) ? value : ''}
        onDate={(date) => {
          // 没填完的不写：只在清空或填成一个完整日期时换。
          if (date === '' || TRADE_DATE.test(date)) ctx.dispatch({ type: 'set', key: 'tradeDate', value: date })
        }}
      />
      {value ? (
        <button
          type="button"
          className="kc-tool-channel-clear"
          aria-label={t`交易日回到最近一个`}
          onClick={() => ctx.dispatch({ type: 'set', key: 'tradeDate', value: '' })}
        >
          <X size={12} aria-hidden />
        </button>
      ) : (
        <span className="kc-tool-channel-hint">{t`最近交易日`}</span>
      )}
    </span>
  )
}
