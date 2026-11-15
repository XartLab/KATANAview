// SPDX-License-Identifier: AGPL-3.0-only
import { MultiSelect as MultiSelectBox } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'

// 多选下拉：触发器跟 Select 一个样（组件卡 Controls · 下拉），列表项前面一列勾（✓），点一项只切这一项、列表不收。里面是 @katana-ui/react 的 MultiSelect
// （弹层加勾选组出来的，#1794）；原来是 Base UI 的 Select（multiple）加 ui.css 里的 .k-sel* 皮肤。
// 触发器上写选中项的名字（按选项的顺序，逗号隔开），一个都没选写 empty。
// TradingView 设置里的多选下拉（商品代码、前一天收盘）也是这个形状：触发器写已选项，一个都没选写「隐藏」（2026-10-15 在 cn.tradingview.com 实测，
// #294 的评论）；列表里每项的样子那次没看，待核对，这里用 ✓，与改前一致。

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
  return (
    <MultiSelectBox
      values={values}
      options={options}
      onValuesChange={onValues}
      empty={empty}
      label={label}
      separator={t`、`}
      width={width}
      triggerClassName="k-sel"
      contentClassName="k-sel-pop"
    />
  )
}
