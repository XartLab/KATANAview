// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { GripVertical } from 'lucide-react'
import { Reorder, useDragControls } from 'motion/react'
import { useState, type ReactNode } from 'react'

// 可排序的竖列表（#2784 的菜单设置用）：拖手柄排序，也能只用键盘排。底座是 motion 的 Reorder（已有依赖，14.9）：
// - 拖动：按住手柄，行 1:1 跟着指针走（motion 的拖动直接写 transform，不经 React 状态），越过邻居的一半就换位，邻居按布局动画让开；
//   松手弹回槽位（dragSnapToOrigin）。手柄 touch-action: none，触屏上不和页面滚动抢（gestures 技能的触屏清单）。
// - 键盘：Tab 到一行，空格拿起，上下方向键移一格，空格放下，Esc 撤回到拿起前（motion 的 Reorder.Group 自带，14.9 起）；
//   每换一次位置在读屏的播报区写「移到第几位」。
// 行里的按钮、下拉照常可点（按键从子元素冒上来时 Reorder 不处理）。通用的件，以后搬到 KatanaUI。

export function SortableList<T extends string>({
  items,
  label,
  nameOf,
  onReorder,
  children,
}: {
  items: readonly T[]
  /** 列表的读屏名。 */
  label: string
  /** 一项的读屏名（播报「移到第几位」用）。 */
  nameOf: (item: T) => string
  onReorder: (next: T[]) => void
  children: (item: T) => ReactNode
}) {
  const { t } = useLingui()
  const [announce, setAnnounce] = useState('')
  return (
    <>
      <Reorder.Group
        as="ol"
        axis="y"
        className="kc-sortable"
        aria-label={label}
        values={[...items]}
        onReorder={(next: T[], moved: T) => {
          onReorder(next)
          setAnnounce(t`${nameOf(moved)} 移到第 ${next.indexOf(moved) + 1} 位，共 ${next.length} 项`)
        }}
      >
        {items.map((item) => (
          <SortableRow key={item} item={item} name={nameOf(item)}>
            {children(item)}
          </SortableRow>
        ))}
      </Reorder.Group>
      <p className="kc-visually-hidden" aria-live="polite">
        {announce}
      </p>
    </>
  )
}

function SortableRow<T extends string>({ item, name, children }: { item: T; name: string; children: ReactNode }) {
  const { t } = useLingui()
  const controls = useDragControls()
  return (
    <Reorder.Item
      value={item}
      className="kc-sortable-row"
      dragListener={false}
      dragControls={controls}
      aria-roledescription={t`可排序项`}
      aria-label={t`${name}：空格拿起，方向键移动，再按空格放下`}
      // 拿起时（拖动或键盘空格）浮起一点：放大 1%、描一圈聚焦色加浮层阴影，深色主题里阴影看不清，靠那一圈认出是哪一行在动。
      whileDrag={{ scale: 1.01, boxShadow: '0 0 0 2px var(--k-focused-outline), var(--shadow-overlay-sm)' }}
    >
      <span
        className="kc-sortable-handle"
        aria-hidden="true"
        onPointerDown={(event) => {
          event.preventDefault()
          controls.start(event)
        }}
      >
        <GripVertical />
      </span>
      {children}
    </Reorder.Item>
  )
}
