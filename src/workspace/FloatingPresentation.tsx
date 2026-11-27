// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import {
  canStepBack,
  canStepForward,
  clampFloat,
  defaultFloat,
  EMPTY_TRAIL,
  type FloatRect,
} from '../panels/kit/present'
import type { ShellDialog } from '../panels/kit/types'
import { ActivePanel } from './ActivePanel'
import type { ConsoleWorkspace } from './model'
import type { PaneFrameActions } from './PaneFrame'
import { byDirection } from './split-tree'
import type { ConsoleController } from './store'

// 浮窗（#2404）：没有设呈现区的时候，对话里打开的东西落在这里。照 ATAS 的拆出窗口（工具窗口可以拆成独立浮窗，工作区保存窗口位置，
// 凭公开资料，待核对，2026-11-27）：拖头部挪位置、拖右下角改大小，位置与大小存个人偏好，下次打开还在那里。
// 浮窗里是一个完整的面板外壳（头部、工具条、后退 / 前进、钉住、关闭），所以跟呈现区里的是同一个组件。
// KatanaUI 现在固定的版本里还没有 FloatingWindow，先在这里自己做；键盘挪位置、改大小还没做（Esc 能关）。

const NO_ACTIONS: PaneFrameActions = {
  onFocus: () => {},
  onChoose: () => {},
  onSelectTab: () => {},
  onCloseTab: () => false,
  onMoveTab: () => false,
  onMaximize: () => {},
  onClose: () => false,
  onRename: () => {},
  onReplace: () => {},
  onClone: () => {},
  onMove: () => {},
  onSplit: () => {},
  onMerge: () => {},
  onOpen: () => {},
  onCloseOthers: () => {},
  onCloseAll: () => {},
  onVerify: () => {},
  onPresentArea: () => {},
}

const isControl = (target: EventTarget) =>
  target instanceof Element && !!target.closest('button,input,select,textarea,[role="button"],.k-tool')

export function FloatingPresentation({
  workspace,
  controller,
  openDialog,
}: {
  workspace: ConsoleWorkspace
  controller: ConsoleController
  openDialog: (dialog: ShellDialog) => void
}) {
  const { t } = useLingui()
  const widget = useSelector(controller.store, (state) => state.float)
  const saved = useSelector(controller.store, (state) => state.prefs.presentFloat)
  const trail = useSelector(controller.store, (state) => state.trails.float) ?? EMPTY_TRAIL
  const [draft, setDraft] = useState<FloatRect | null>(null)
  if (!widget) return null

  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const rect = clampFloat(draft ?? saved ?? defaultFloat(viewport), viewport)
  // 拖的过程只改本地的草稿，松手才写偏好（每次移动都写 localStorage 太碎）。
  const track = (event: PointerEvent<HTMLElement>, mode: 'move' | 'resize') => {
    // preventDefault 会拦掉默认的聚焦：手动把焦点放回浮窗，Esc 才关得掉它。
    event.preventDefault()
    event.currentTarget.closest<HTMLElement>('.kc-float')?.focus({ preventScroll: true })
    const from = { x: event.clientX, y: event.clientY, rect }
    let latest = rect
    const move = (next: globalThis.PointerEvent) => {
      const dx = next.clientX - from.x
      const dy = next.clientY - from.y
      latest = clampFloat(
        mode === 'move'
          ? { ...from.rect, x: from.rect.x + dx, y: from.rect.y + dy }
          : { ...from.rect, width: from.rect.width + dx, height: from.rect.height + dy },
        viewport,
      )
      setDraft(latest)
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      setDraft(null)
      controller.setPresentFloat(latest)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation()
      controller.closeFloat()
    }
  }
  const frame = {
    widgets: [widget],
    activeWidgetIndex: 0,
    position: 1,
    catalog: [],
    focused: true,
    maximized: false,
    canMaximize: false,
    canClose: true,
    canClone: false,
    canMove: byDirection(() => false),
    canMerge: byDirection(() => false),
    canOpen: false,
    hasOtherPanes: false,
    presentBar: {
      back: canStepBack(trail, true),
      forward: canStepForward(trail, true),
      onBack: () => controller.presentStep(-1),
      onForward: () => controller.presentStep(1),
      onPin: () => controller.pinPresented(widget.id),
      floating: true as const,
    },
    actions: { ...NO_ACTIONS, onClose: () => (controller.closeFloat(), true) },
  }
  return (
    <section
      className="kc-float"
      aria-label={t`呈现`}
      tabIndex={-1}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (
          event.button === 0 &&
          event.target instanceof Element &&
          event.target.closest('.kc-panel-header') &&
          !isControl(event.target)
        )
          track(event, 'move')
      }}
    >
      <ActivePanel
        key={widget.id}
        workspace={workspace}
        widget={widget}
        controller={controller}
        openDialog={openDialog}
        frame={frame}
      />
      <div className="kc-float-grip" aria-hidden="true" onPointerDown={(event) => track(event, 'resize')} />
    </section>
  )
}
