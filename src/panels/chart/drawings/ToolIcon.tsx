// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { toolIcon } from './drawings'

/** 绘图工具的图标：按工具 id 从固定的图标里挑一个画（不在渲染里造组件）。 */
export function ToolIcon({ id }: { id: string }) {
  return createElement(toolIcon(id))
}
