// SPDX-License-Identifier: AGPL-3.0-only
import { Tooltip as TipRoot, TooltipContent, TooltipProvider, TooltipTrigger } from '@katana-ui/react'
import { useState, type FocusEvent, type ReactElement } from 'react'
import type { HotkeyId } from '../hotkeys/hotkey-table'
import { hotkeyKeys } from '../hotkeys/match'
import { TooltipText } from './TooltipText'

// 组件卡 Overlays · Tooltip（#720）：图标按钮悬停一会儿出提示，写名字和快捷键。里面是 @katana-ui/react 的 Tooltip（Radix 底座，#1794），
// 外观（照 OpenMarket q-tooltip）在包里；.k-tip 只留作钩子（测试与深色主题的样式按它找）。原来是 Base UI 的 Tooltip 加 ui.css 里的 .k-tip 皮肤。
// 出现的延时照 TradingView 工具栏（悬停约 0.5 秒，票 #720 的参照）；OpenMarket 基础件的延时没量到，待核对。
// 快捷键给动作 ID，开提示时从快捷键表现读（用户改过键就是改过的），不抄死。
// 包着的按钮自己留 aria-label（读屏读它），不再写原生 title：原生提示要等约一秒、没样式、不带快捷键。
// 每个提示自带一个 Provider：Radix 的提示必须在 Provider 里，而这里的延时是每个提示各管各的（换到下一个按钮仍然等满 500ms，跟改前一样）。

const DELAY_MS = 500

// 焦点只在键盘到达时出提示：Radix 默认任何聚焦都开，菜单关闭后焦点被还回触发按钮（鼠标点的）也会冒一个；改前 Base UI 不冒。
// 浏览器的 :focus-visible 在那种程序还焦点的场合也报真，所以自己记最近一次输入是键盘还是指针（捕获阶段，模块级一份）。
let lastInputWasKeyboard = false
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => (lastInputWasKeyboard = true), true)
  document.addEventListener('pointerdown', () => (lastInputWasKeyboard = false), true)
}
function onlyKeyboardFocus(event: FocusEvent<HTMLElement>) {
  if (!lastInputWasKeyboard) event.preventDefault()
}

export function Tooltip({
  label,
  hotkey,
  disabled,
  side = 'bottom',
  children,
}: {
  label: string
  hotkey?: HotkeyId
  /** 出在哪一边：工具条在上，提示在下；绘图栏在左，提示在右（照 TradingView）。放不下时自动翻到对面。 */
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** 不出提示（比如按钮自己的菜单开着时）。 */
  disabled?: boolean
  /** 触发提示的元素（按钮、菜单的触发按钮）；提示的事件合到它身上，不多包一层。 */
  children: ReactElement
}) {
  const [open, setOpen] = useState(false)
  // 禁用的按钮收不到指针事件（浏览器不派发），提示改挂在外面包的一层上，告诉人为什么点不了（例：没选品种时的「转到日期」）。
  const inert = (children.props as { disabled?: boolean }).disabled === true
  return (
    <TooltipProvider delayDuration={DELAY_MS} skipDelayDuration={0}>
      <TipRoot
        open={disabled ? false : open}
        onOpenChange={(next) => setOpen(disabled ? false : next)}
        disableHoverableContent
      >
        <TooltipTrigger asChild onFocus={onlyKeyboardFocus}>
          {inert ? <span className="k-tip-trigger">{children}</span> : children}
        </TooltipTrigger>
        <TooltipContent className="k-tip" side={side} aria-label={label}>
          <TooltipText label={label} keys={hotkey ? hotkeyKeys(hotkey) : undefined} />
        </TooltipContent>
      </TipRoot>
    </TooltipProvider>
  )
}
