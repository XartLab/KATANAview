'use client'

// PanelContainer（Tab 组容器）：RGL 的每个 item 对应一个此组件的实例。
// 容器带一行高 tab 条，内堆叠若干 PanelInstance；同一时刻只渲染 activeId 指向的那个实例。
// v1 tab 操作走菜单（面板菜单/tab context）：本格新增 tab / 移到其他容器 / 拆出新容器。
// 自由拖拽停靠手感后置（deferred，见 docs/atas-reference/workspace-layout.md 第 7 节）。

import { useMemo, useRef, useState } from 'react'
import { ErrorBoundary } from '@/components/error-boundary'
import { PANEL_META, renderPanel, type PanelContext, type PanelInstance, type PanelType } from './panel-registry'
import type { ContainerState } from './panel-container-state'

export function PanelContainer({
  container,
  instances,
  allContainers,
  allPanels,
  ctx,
  onSetActiveTab,
  onCloseTab,
  onAddTab,
  onMoveTab,
  onSplitTab,
}: {
  container: ContainerState
  /** 本容器内成员实例，按 memberIds 顺序展开（仅此容器的） */
  instances: PanelInstance[]
  /** 全部容器（用于"移到其他容器"子菜单列出候选目标，排除自身） */
  allContainers: ContainerState[]
  /** 全部工作区的面板实例（跨容器）——"移到其他容器"子菜单要显示目标容器当前激活 tab 的标签，
   * 而 instances 只包含本容器成员，解析别的容器的 activeId 必须查全量列表 */
  allPanels: PanelInstance[]
  ctx: PanelContext
  onSetActiveTab: (containerId: string, instanceId: string) => void
  onCloseTab: (instanceId: string) => void
  onAddTab: (containerId: string, type: PanelType) => void
  onMoveTab: (instanceId: string, targetContainerId: string) => void
  onSplitTab: (instanceId: string) => void
}) {
  const [menuOpenFor, setMenuOpenFor] = useState<string | null>(null)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [moveSubmenuFor, setMoveSubmenuFor] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const activeInstance = instances.find((i) => i.id === container.activeId) ?? instances[0]
  const otherContainers = useMemo(
    () => allContainers.filter((c) => c.id !== container.id),
    [allContainers, container.id],
  )

  function closeMenus() {
    setMenuOpenFor(null)
    setAddMenuOpen(false)
    setMoveSubmenuFor(null)
  }

  if (!activeInstance) {
    // 容器空态：正常情况下容器为空会被上层收编逻辑立即移除，此处仅作防御性兜底
    return (
      <div className="panel-container" ref={rootRef}>
        <div className="pc-empty md-typescale-body-small">空容器</div>
      </div>
    )
  }

  const activeMeta = PANEL_META[activeInstance.type]

  return (
    <div className="panel-container" ref={rootRef}>
      <div className="pc-tabbar panel-drag-handle" role="tablist" aria-label="面板标签页">
        {instances.map((inst) => {
          const meta = PANEL_META[inst.type]
          const active = inst.id === container.activeId
          return (
            <div
              key={inst.id}
              className={`pc-tab no-drag${active ? ' pc-tab-active' : ''}`}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              onClick={() => onSetActiveTab(container.id, inst.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') onSetActiveTab(container.id, inst.id)
              }}
            >
              <md-icon aria-hidden="true">{meta.icon}</md-icon>
              <span className="pc-tab-label">{meta.label}</span>
              <button
                type="button"
                className="pc-tab-close"
                aria-label={`关闭标签页：${meta.label}`}
                onClick={(e) => {
                  e.stopPropagation()
                  onCloseTab(inst.id)
                }}
              >
                <md-icon aria-hidden="true">close</md-icon>
              </button>
              <button
                type="button"
                className="pc-tab-menu-btn"
                aria-label={`标签页菜单：${meta.label}`}
                aria-haspopup="menu"
                onClick={(e) => {
                  e.stopPropagation()
                  setMenuOpenFor(menuOpenFor === inst.id ? null : inst.id)
                  setMoveSubmenuFor(null)
                }}
              >
                <md-icon aria-hidden="true">more_vert</md-icon>
              </button>
              {menuOpenFor === inst.id && (
                <div className="pc-tab-menu no-drag" role="menu">
                  <button
                    type="button"
                    className="pc-tab-menu-item"
                    role="menuitem"
                    disabled={otherContainers.length === 0}
                    onClick={(e) => {
                      e.stopPropagation()
                      setMoveSubmenuFor(moveSubmenuFor === inst.id ? null : inst.id)
                    }}
                  >
                    <md-icon aria-hidden="true">drive_file_move</md-icon>
                    <span>移到其他容器</span>
                    <md-icon aria-hidden="true" className="pc-menu-caret">chevron_right</md-icon>
                  </button>
                  {moveSubmenuFor === inst.id && (
                    <div className="pc-tab-submenu" role="menu">
                      {otherContainers.length === 0 ? (
                        <div className="pc-tab-menu-empty md-typescale-body-small">无其他容器</div>
                      ) : (
                        otherContainers.map((target) => (
                          <button
                            key={target.id}
                            type="button"
                            className="pc-tab-menu-item"
                            role="menuitem"
                            onClick={(e) => {
                              e.stopPropagation()
                              onMoveTab(inst.id, target.id)
                              closeMenus()
                            }}
                          >
                            <md-icon aria-hidden="true">tab</md-icon>
                            <span>{PANEL_META[allPanels.find((i) => i.id === target.activeId)?.type as PanelType]?.label ?? target.id}</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    className="pc-tab-menu-item"
                    role="menuitem"
                    disabled={instances.length <= 1}
                    onClick={(e) => {
                      e.stopPropagation()
                      onSplitTab(inst.id)
                      closeMenus()
                    }}
                  >
                    <md-icon aria-hidden="true">open_in_new</md-icon>
                    <span>拆出新容器</span>
                  </button>
                </div>
              )}
            </div>
          )
        })}
        <div className="pc-tab-add">
          <button
            type="button"
            className="pc-tab-add-btn no-drag"
            aria-label="新增标签页"
            aria-haspopup="menu"
            onClick={(e) => {
              e.stopPropagation()
              setAddMenuOpen((v) => !v)
              setMenuOpenFor(null)
            }}
          >
            <md-icon aria-hidden="true">add</md-icon>
          </button>
          {addMenuOpen && (
            <AddTabMenu
              onPick={(type) => {
                onAddTab(container.id, type)
                closeMenus()
              }}
            />
          )}
        </div>
      </div>
      <div className="pc-body">
        <ErrorBoundary label={activeMeta.label}>
          {renderPanel(activeInstance, ctx, () => onCloseTab(activeInstance.id))}
        </ErrorBoundary>
        <span className="kd-lane-badge num" aria-hidden="true">
          {activeMeta.lane.tier} · {activeMeta.lane.transport} · {activeMeta.lane.mode}
        </span>
      </div>
    </div>
  )
}

// "+"新增 tab 子菜单：复用 PANEL_META 派生的全部面板类型列表；本片不做分类/搜索（沿用 panel-toggle-menu 的分类逃生舱）
function AddTabMenu({ onPick }: { onPick: (type: PanelType) => void }) {
  const types = useMemo(() => Object.keys(PANEL_META) as PanelType[], [])
  return (
    <div className="pc-add-menu no-drag" role="menu" aria-label="新增标签页">
      {types.map((t) => (
        <button
          key={t}
          type="button"
          className="pc-tab-menu-item"
          role="menuitem"
          onClick={(e) => {
            e.stopPropagation()
            onPick(t)
          }}
        >
          <md-icon aria-hidden="true">{PANEL_META[t].icon}</md-icon>
          <span>{PANEL_META[t].label}</span>
        </button>
      ))}
    </div>
  )
}
