// SPDX-License-Identifier: AGPL-3.0-only
import { Select as BaseSelect } from '@base-ui/react/select'
import { ChevronDown } from 'lucide-react'

// 组件卡 Controls · 下拉（交互与无障碍走 Base UI）。外观是卡上的皮肤（ui.css）。

export function Select({
  value,
  options,
  onValue,
  label,
  width,
  swatches,
  placeholder,
  disabled,
  disabledOptions,
}: {
  /** null：还没选，触发器里显示 placeholder。 */
  value: string | null
  options: readonly (readonly [string, string])[]
  onValue: (value: string) => void
  label?: string
  width?: number
  /** 选项 id → CSS 背景：选项前面画一条色带（例：热力图的色板）。 */
  swatches?: Readonly<Record<string, string>>
  placeholder?: string
  /** 灰着、打不开（原因由调用方写在旁边）。 */
  disabled?: boolean
  /** 这些选项灰着、选不了（原因由调用方写在选项名里）。 */
  disabledOptions?: ReadonlySet<string>
}) {
  const items = options.map(([id, text]) => ({ value: id, label: text }))
  return (
    <BaseSelect.Root
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === 'string') onValue(next)
      }}
    >
      <BaseSelect.Trigger className="k-sel" aria-label={label} style={width ? { width } : undefined}>
        <BaseSelect.Value placeholder={placeholder} />
        <BaseSelect.Icon className="k-sel-icon">
          <ChevronDown />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="kc-menu-positioner" sideOffset={2} alignItemWithTrigger={false}>
          <BaseSelect.Popup className="k-sel-pop">
            <BaseSelect.List>
              {items.map((item) => (
                <BaseSelect.Item
                  key={item.value}
                  value={item.value}
                  className="k-sel-opt"
                  disabled={disabledOptions?.has(item.value)}
                >
                  {swatches?.[item.value] && (
                    <span className="k-sel-swatch" style={{ background: swatches[item.value] }} aria-hidden="true" />
                  )}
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
