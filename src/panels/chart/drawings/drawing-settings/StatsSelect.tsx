// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/controls.tsx 的 StatsMultiSelect 改写，取自 28b5ede（2026-10-22）。
// 多选下拉（统计、延长）：触发器写已选项，一个都没选写 emptyLabel；列表里点一项只切这一项。用 src/ui 的 MultiSelect。
// OpenTrader 回调的是「某一项开了或关了」，MultiSelect 给的是新的选中清单，这里对一下前后差别再逐项回调。

import { MultiSelect } from '../../../../ui/MultiSelect'

export function StatsSelect({
  fields,
  isOn,
  onToggle,
  emptyLabel,
  label,
  width = 200,
}: {
  fields: ReadonlyArray<readonly [string, string]>
  /** 一个都没选时触发器上写的字（统计是「隐藏」，延长是「不延长」）。 */
  emptyLabel: string
  isOn: (key: string) => boolean
  onToggle: (key: string, on: boolean) => void
  label: string
  width?: number
}) {
  const values = fields.filter(([key]) => isOn(key)).map(([key]) => key)
  return (
    <MultiSelect
      values={values}
      options={fields}
      empty={emptyLabel}
      label={label}
      width={width}
      onValues={(next) => {
        for (const [key] of fields) if (next.includes(key) !== values.includes(key)) onToggle(key, next.includes(key))
      }}
    />
  )
}
