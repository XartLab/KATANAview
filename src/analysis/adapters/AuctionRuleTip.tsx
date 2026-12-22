// SPDX-License-Identifier: AGPL-3.0-only
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@katana-ui/react'
import type { ReactElement } from 'react'

// 规则徽记的悬停卡（#2762）：名字、规则原文（等宽，能原样贴进分析工具 transform 的 filter）、出处一句、「规则评分 · 未历史校准」。
// 应用的 Tooltip（src/ui/Tooltip.tsx）只收一行字，四样东西挤成一行读不清（第一轮走查截图），这里直接用 KatanaUI 的提示框底座排成几行；
// 延时同 src/ui/Tooltip.tsx（500ms，照 TradingView 工具栏）。k-tip 是提示框的样式钩子（浏览器测试也按它找）。通用的「规则徽记」，应搬到 KatanaUI。

const DELAY_MS = 500

export function AuctionRuleTip({
  name,
  expression,
  note,
  basis,
  children,
}: {
  name: string
  expression: string
  note: string
  basis: string
  children: ReactElement
}) {
  return (
    <TooltipProvider delayDuration={DELAY_MS} skipDelayDuration={0}>
      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent className="k-tip kc-as-tip" side="bottom">
          <span className="kc-as-tip-name">{name}</span>
          <code className="kc-as-tip-code">{expression}</code>
          <span className="kc-as-tip-note">{note}</span>
          <span className="kc-as-tip-basis">{basis}</span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
