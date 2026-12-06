// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { InfoIcon } from 'lucide-react'

// 口径收进右上角 ⓘ 的弹层（KatanaUI 模式页「A 股分析格子」第 4 条：评分怎么算、指标定义放进标题栏右侧 ⓘ 的 Popover，格里只写数；#2689 评审）。
// 盘中异动、涨速、行情明细共用；按钮与弹层都是组件库的，这里不写样式。

export function RuleInfo({ text }: { text: string }) {
  const { t } = useLingui()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" aria-label={t`口径`}>
          <InfoIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end">{text}</PopoverContent>
    </Popover>
  )
}
