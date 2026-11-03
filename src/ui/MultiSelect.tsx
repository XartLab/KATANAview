// SPDX-License-Identifier: AGPL-3.0-only
import { Select as BaseSelect } from '@base-ui/react/select'
import { useLingui } from '@lingui/react/macro'
import { ChevronDown } from 'lucide-react'

// 多选下拉：触发器跟 Select 一个样（组件卡 Controls · 下拉，皮肤在 ui.css 的 .k-sel*），列表项前面多一列勾，点一项只切这一项、列表不收。
// 触发器上写选中项的名字（按选项的顺序，逗号隔开），一个都没选写 empty。
// TradingView 设置里的多选下拉（商品代码、前一天收盘）也是这个形状：触发器写已选项，一个都没选写「隐藏」（2026-10-15 在 cn.tradingview.com 实测，
// #294 的评论）；列表里每项的样子（勾选框还是对勾）那次没看，待核对，这里用菜单里的对勾。

export function MultiSelect({
  values,
  options,
  onValues,
  empty,
  label,
  width,
}: {
  values: readonly string[]
  options: readonly (readonly [string, string])[]
  onValues: (values: string[]) => void
  /** 一个都没选时触发器上写的字。 */
  empty: string
  label?: string
  width?: number
}) {
  const { t } = useLingui()
  const items = options.map(([id, text]) => ({ value: id, label: text }))
  const chosen = options.filter(([id]) => values.includes(id)).map(([, text]) => text)
  return (
    <BaseSelect.Root
      multiple
      items={items}
      value={[...values]}
      onValueChange={(next) => onValues(options.map(([id]) => id).filter((id) => next.includes(id)))}
    >
      <BaseSelect.Trigger className="k-sel" aria-label={label} style={width ? { width } : undefined}>
        <span className="k-sel-text">{chosen.length > 0 ? chosen.join(t`、`) : empty}</span>
        <BaseSelect.Icon className="k-sel-icon">
          <ChevronDown />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="kc-menu-positioner" sideOffset={2} alignItemWithTrigger={false}>
          <BaseSelect.Popup className="k-sel-pop">
            <BaseSelect.List>
              {items.map((item) => (
                <BaseSelect.Item key={item.value} value={item.value} className="k-sel-opt">
                  <BaseSelect.ItemIndicator className="k-sel-check" keepMounted>
                    {values.includes(item.value) ? '✓' : ''}
                  </BaseSelect.ItemIndicator>
                  <BaseSelect.ItemText>{item.label}</BaseSelect.ItemText>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}
