// SPDX-License-Identifier: AGPL-3.0-only
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import type { ReactElement } from 'react'
import type { HotkeyId } from '../hotkeys/hotkey-table'
import { hotkeyKeys } from '../hotkeys/match'
import { TooltipText } from './TooltipText'

// 组件卡 Overlays · Tooltip（#720）：图标按钮悬停一会儿出提示，写名字和快捷键。外观是卡上的皮肤 .k-tip（ui.css，照 OpenMarket q-tooltip）。
// 出现的延时照 TradingView 工具栏（悬停约 0.5 秒，票 #720 的参照）；OpenMarket 基础件的延时没量到，待核对。
// 快捷键给动作 ID，开提示时从快捷键表现读（用户改过键就是改过的），不抄死。
// 包着的按钮自己留 aria-label（读屏读它），不再写原生 title：原生提示要等约一秒、没样式、不带快捷键。

const DELAY_MS = 500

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
  // 禁用的按钮收不到指针事件（浏览器不派发），提示改挂在外面包的一层上，告诉人为什么点不了（例：没选品种时的「转到日期」）。
  const inert = (children.props as { disabled?: boolean }).disabled === true
  // 按钮在可点与禁用之间切换时触发元素跟着换（按钮自己 ↔ 外面那层 span）：Base UI 的悬停只认第一次挂上的那个元素，
  // 换了以后悬停不再开提示（回放按钮先禁用、数据源到了才可点，悬停就一直不出提示）。按 inert 换 key，换元素时整个重挂。
  return (
    <BaseTooltip.Root key={inert ? 'inert' : 'live'} disabled={disabled}>
      <BaseTooltip.Trigger
        delay={DELAY_MS}
        render={inert ? <span className="k-tip-trigger">{children}</span> : children}
      />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner className="k-tip-positioner" side={side} sideOffset={6}>
          <BaseTooltip.Popup className="k-tip">
            <TooltipText label={label} keys={hotkey ? hotkeyKeys(hotkey) : undefined} />
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}
