// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { motion } from 'motion/react'
import { settle } from '../../styles/motion'
import type { DragStore } from './pane-drag'

// 拖面板时盖在工作区上的两样东西（#1840）：跟着指针的 ghost（被拖面板的标题，半透明），和落点预览块（松手后面板会占的位置与大小）。
// 落在标签条上时预览是一条插入线（标签之间的缝）。预览块在不同的区之间用 settle 弹簧滑过去（design/katana-console/project/motion.md：拖拽落位用 settle），不是一闪一闪地换。
export function PaneDropOverlay({ store }: { store: DragStore }) {
  const drag = useSelector(store, (state) => state)
  if (!drag) return null
  const { target } = drag
  return (
    <div className="kc-drag-layer" aria-hidden="true">
      {target && (
        <motion.div
          className={`kc-drop-preview kc-drop-${target.zone}${target.insert ? ' kc-drop-line' : ''}`}
          data-zone={target.zone}
          data-insert={target.insert ? '' : undefined}
          initial={{ ...target.rect, opacity: 0 }}
          animate={{ ...target.rect, opacity: 1 }}
          transition={{ ...settle, opacity: { duration: 0.12 } }}
        />
      )}
      <div className="kc-drag-ghost" style={{ transform: `translate(${drag.x + 12}px, ${drag.y + 12}px)` }}>
        {drag.label}
      </div>
    </div>
  )
}
