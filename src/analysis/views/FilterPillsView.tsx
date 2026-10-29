// SPDX-License-Identifier: AGPL-3.0-only

export type PillOption = { label: string; value: string }

/**
 * 筛选药丸（#443）：照 TradingView 与长桥的药丸，一排圆角小按钮，选中的白底。单选时再点一下选中的就取消（回到全部）；
 * 多选时各自开关。选中的值交给 onValue，由目录写进数据模型，别的组件按它筛。
 */
export function FilterPillsView({
  label,
  options,
  value,
  multiple,
  onValue,
}: {
  label: string
  options: readonly PillOption[]
  value: readonly string[]
  multiple?: boolean
  onValue: (value: string[]) => void
}) {
  const toggle = (option: string) => {
    const on = value.includes(option)
    if (multiple) onValue(on ? value.filter((item) => item !== option) : [...value, option])
    else onValue(on ? [] : [option])
  }
  return (
    <div className="kc-an-pills" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          className="kc-an-pill"
          aria-pressed={value.includes(option.value)}
          onClick={() => toggle(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
