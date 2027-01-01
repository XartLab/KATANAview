// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useRef } from 'react'
import { latestDataDay } from '../../analysis/board-clock'
import { now as clockNow } from '../../connections/clock'
import { DateTimeInput } from '../../ui/DateTimeInput'
import { useNow } from '../../ui/use-now'
import type { PanelContext } from '../kit/types'
import { TRADE_DATE } from '../kit/analysis-body/trade-date'

// 分析组件工具条上的交易日（#444）：工具的定义里用到 /tradeDate 才显示（spec.tsx 的 available）。
// 带同步的设置，改了走 ctx.dispatch，同组的分析组件跟着换；空串是没选，按数据集默认的最近一个交易日。

export function TradeDateTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const value = String(ctx.settings.tradeDate)
  const latest = latestDataDay(useNow(30_000, clockNow))
  const root = useRef<HTMLSpanElement>(null)
  return (
    <span className="kc-tool-channel" ref={root}>
      <DateTimeInput
        label={t`交易日`}
        size="sm"
        // 没选就写实际在看的那天，不留「年-月-日」。
        date={TRADE_DATE.test(value) ? value : latest}
        onDate={(date) => {
          // 没填完的不写：只在清空或填成一个完整日期时换。
          if (date === '' || TRADE_DATE.test(date)) ctx.dispatch({ type: 'set', key: 'tradeDate', value: date })
        }}
      />
      {value ? (
        <Button
          variant="icon"
          size="icon"
          className="kc-tool-channel-clear"
          aria-label={t`交易日回到最近一个`}
          onClick={() => {
            ctx.dispatch({ type: 'set', key: 'tradeDate', value: '' })
            // 这个按钮跟着就没了：焦点放回日期框，键盘不用从头找。
            root.current?.querySelector<HTMLElement>('[role="spinbutton"]')?.focus()
          }}
        >
          <X size={12} aria-hidden />
        </Button>
      ) : (
        <span className="kc-tool-channel-hint kc-tool-hint">{t`最近交易日`}</span>
      )}
    </span>
  )
}
