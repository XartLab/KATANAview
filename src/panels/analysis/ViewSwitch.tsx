// SPDX-License-Identifier: AGPL-3.0-only
import { ViewSwitcher } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ChartColumn } from 'lucide-react'
import { viewName } from '../../analysis/view-switch'

// 换画法的下拉（issue #2225）：KatanaUI 的 ViewSwitcher，触发钮里只放一个图标（看板格头与分析面板工具条都用它）。
// 第一项是工具原来的画法，标「默认」；选哪个由调用方存（看板格存在布局里，独立的分析面板存在设置里）。

export function ViewSwitch({
  candidates,
  value,
  tool,
  onChange,
  className,
}: {
  /** 候选的组件名，第一个是默认（view-switch.ts 的 viewCandidates）。 */
  candidates: readonly string[]
  /** 当前画法的组件名。 */
  value: string
  /** 工具名：读屏名里写它。 */
  tool: string
  onChange: (view: string) => void
  className?: string
}) {
  const { i18n, t } = useLingui()
  return (
    <ViewSwitcher
      className={`kc-view-switch${className ? ` ${className}` : ''}`}
      views={candidates.map((key, index) => {
        const name = viewName(i18n, key)
        return { key, label: index === 0 ? t`${name}（默认）` : name }
      })}
      value={value}
      onValueChange={onChange}
      labels={{ trigger: t`「${tool}」的画法` }}
    >
      <ChartColumn aria-hidden="true" />
    </ViewSwitcher>
  )
}
