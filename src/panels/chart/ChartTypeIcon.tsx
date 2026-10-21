// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { chartTypeIcon } from './chart-type-icons'

/** 图型的图标：按图型 id 从固定的图标里挑一个画（不在渲染里造组件；写法同 ToolIcon）。 */
export function ChartTypeIcon({ id }: { id: string }) {
  return createElement(chartTypeIcon(id))
}
