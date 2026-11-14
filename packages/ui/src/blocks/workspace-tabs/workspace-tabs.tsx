// SPDX-License-Identifier: MIT
import { Plus } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { cn } from '../../lib/cn'

// 工作区标签条（#1901）：顶层的工作区切换，一个标签一个工作区。组件卡 WorkspaceTabs：当前标签凹陷、底部 2px 橙线用 snappy 弹簧从旧标签滑到新标签，
// 右侧 mono 9px 快捷键提示，最右一个「+」新建。宿主给数据与回调；包里不知道工作区模型，也没有文字。
// 与卡不同的一处（2026-11-14 用户的票写明）：标签多了横向滚动，不是折进菜单；当前标签自动滚进可见。
// 键盘照 WAI-ARIA APG 的 Tabs 模式（手动激活）：整条只占一个 Tab 站，← → Home End 移焦点，Enter / 空格切换；
// Alt+← / Alt+→ 把当前聚焦的标签往前 / 往后挪一位；F2 与双击进改名。拖动排序用原生拖放（标签 draggable），落在谁上就换到谁的位置。
// 「⌘1–9 直达、Ctrl+Tab 循环」是全局快捷键，由宿主的快捷键表管，这里不绑。

export type WorkspaceTab = {
  id: string
  name: string
  /** 快捷键提示（如 ⌘1），只显示，不绑定。 */
  hotkey?: string
}

export type WorkspaceTabsProps = {
  workspaces: readonly WorkspaceTab[]
  activeId: string
  onSelect: (id: string) => void
  /** 把 id 这个标签挪到 targetId 现在的位置（拖放、Alt+方向键都走这里）。不给就不能排序。 */
  onReorder?: (id: string, targetId: string) => void
  /** 进改名（双击、F2）；改名的输入框是宿主的事。不给就不能改名。 */
  onRename?: (id: string) => void
  /** 新建；不给就不画「+」。 */
  onCreate?: () => void
  /** 条的名字（读屏念）与「+」的名字。 */
  label: string
  createLabel?: string
  className?: string
}

export function WorkspaceTabs({
  workspaces,
  activeId,
  onSelect,
  onReorder,
  onRename,
  onCreate,
  label,
  createLabel = '',
  className,
}: WorkspaceTabsProps) {
  const list = useRef<HTMLDivElement>(null)
  const [mark, setMark] = useState<{ left: number; width: number } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const dragged = useRef<string | null>(null)
  const active = workspaces.some((item) => item.id === activeId) ? activeId : (workspaces[0]?.id ?? '')

  const tabs = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
  const place = () => {
    const node = tabs().find((tab) => tab.dataset.id === active)
    setMark((prev) => {
      if (!node) return null
      const next = { left: node.offsetLeft, width: node.offsetWidth }
      return prev && prev.left === next.left && prev.width === next.width ? prev : next
    })
  }
  useLayoutEffect(() => {
    place()
    tabs()
      .find((tab) => tab.dataset.id === active)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    // 条自己或任何一个标签的宽度变了（字体加载完、改名、条被拉宽）都要重新量，橙线才不偏
    const node = list.current
    if (!node) return
    const observer = new ResizeObserver(place)
    observer.observe(node)
    for (const tab of tabs()) observer.observe(tab)
    return () => observer.disconnect()
    // place 只读 ref；换了当前标签、标签的名字或数量就重新量并重新观察
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [active, workspaces])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number, id: string) => {
    if (event.key === 'F2' && onRename) {
      event.preventDefault()
      onRename(id)
      return
    }
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && onReorder) {
      const target = workspaces[index + (event.key === 'ArrowLeft' ? -1 : 1)]
      if (!target) return
      event.preventDefault()
      onReorder(id, target.id)
      // 标签重排后焦点留在同一个标签上（它换了位置，节点可能重建）
      requestAnimationFrame(() =>
        tabs()
          .find((tab) => tab.dataset.id === id)
          ?.focus(),
      )
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect(id)
      return
    }
    const last = workspaces.length - 1
    const to =
      event.key === 'ArrowRight'
        ? Math.min(index + 1, last)
        : event.key === 'ArrowLeft'
          ? Math.max(index - 1, 0)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null
    if (to === null) return
    event.preventDefault()
    tabs()[to]?.focus()
  }
  const drop = (event: DragEvent, target: string) => {
    event.preventDefault()
    const from = dragged.current
    dragged.current = null
    setOver(null)
    if (from && from !== target) onReorder?.(from, target)
  }

  return (
    <div className={cn('k-wtabs', className)} data-slot="workspace-tabs">
      <div ref={list} role="tablist" aria-label={label} className="k-wtabs-list">
        {workspaces.map((item, index) => {
          const selected = item.id === active
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              data-id={item.id}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              title={item.name}
              draggable={onReorder ? true : undefined}
              data-over={over === item.id ? '' : undefined}
              className="k-wtab"
              onClick={() => onSelect(item.id)}
              onDoubleClick={onRename ? () => onRename(item.id) : undefined}
              onKeyDown={(event) => onKeyDown(event, index, item.id)}
              onDragStart={(event) => {
                dragged.current = item.id
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', item.id)
              }}
              onDragOver={(event) => {
                if (!dragged.current) return
                event.preventDefault()
                setOver(item.id)
              }}
              onDragLeave={() => setOver((prev) => (prev === item.id ? null : prev))}
              onDrop={(event) => drop(event, item.id)}
              onDragEnd={() => {
                dragged.current = null
                setOver(null)
              }}
            >
              <span className="k-wtab-name">{item.name}</span>
              {item.hotkey && <span className="k-wtab-key">{item.hotkey}</span>}
            </button>
          )
        })}
        {mark && <span className="k-wtabs-mark" aria-hidden="true" style={{ left: mark.left, width: mark.width }} />}
      </div>
      {onCreate && (
        <button
          type="button"
          className="k-wtabs-create"
          aria-label={createLabel}
          title={createLabel}
          onClick={onCreate}
        >
          <Plus aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
