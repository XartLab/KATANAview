// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverAnchor, PopoverContent } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { closeAutoFocus } from '../ui/focus-return'
import { TOUR_STEPS } from './workspace-tour'
import { WorkspaceTourCard } from './WorkspaceTourCard'

// 工作区教程（#2290）：照 OKX 网页版的 3 步工作区引导（2026-11-23 实测），卡片贴着这一步讲的真实元素出现，元素外面画一圈高亮。
// 浮层皮肤照设计稿 Overlays（components/Overlays/README.md：Popover 材质、从目标处升起、不做超过 40% 的遮罩变暗）：
// 这里不加遮罩，也不挡操作，点卡片外面不关；「跳过」「完成」或 Esc 关掉，由外壳记成看过（个人偏好 workspaceTourSeen）。

/** 按顺序找第一个在页面上、有大小的元素。 */
function findTarget(selectors: readonly string[]): Element | null {
  for (const selector of selectors) {
    const element = document.querySelector(selector)
    if (!element) continue
    const rect = element.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return element
  }
  return null
}

/** 找不到目标时卡片停在哪：窗口水平居中、上三分之一处。 */
const fallbackRect = () => new DOMRect(window.innerWidth / 2, window.innerHeight / 3, 0, 0)

// 高亮框跟着目标走：窗口大小变了重量一次；换一步时重渲染也会重读。读成字符串，useSyncExternalStore 才拿得到稳定的快照。
const subscribeResize = (onChange: () => void) => {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}
const rectKey = (selectors: readonly string[]) => {
  const rect = findTarget(selectors)?.getBoundingClientRect()
  return rect ? [rect.left, rect.top, rect.width, rect.height].join(',') : ''
}

/**
 * 高亮框画法照全局键盘焦点环（@katana-ui/react 的 lib/focus.ts：2px 实线、外移 2px），所以往目标外面占 4px；
 * 卡片再隔开菜单离触发器的那 2px（同一个包的 MENU_SIDE_OFFSET）。贴边时离窗口边 8px，跟空格子的面板目录一样（workspace/PaneFrame.tsx）。
 */
const RING_OUTSET = 4
const CARD_GAP = 2
const EDGE_PADDING = 8
const NO_TARGETS: readonly string[] = []

export function WorkspaceTour({
  onClose,
  returnFocus,
}: {
  /** 「跳过」「完成」或 Esc：外壳记成看过并卸下教程。 */
  onClose: () => void
  /** 关掉以后焦点回哪：从菜单打开的回到菜单按钮；首次自己弹出来的是 null，焦点不动。 */
  returnFocus: () => HTMLElement | null
}) {
  const { t } = useLingui()
  const [step, setStep] = useState(0)
  const targets = TOUR_STEPS[step]?.targets ?? NO_TARGETS
  // Radix 的虚拟锚点：位置每次现量（布局变了也跟得上），量不到就停在窗口中间。
  const anchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => findTarget(targets)?.getBoundingClientRect() ?? fallbackRect(),
      },
    }),
    [targets],
  )
  const ring = useSyncExternalStore(
    subscribeResize,
    () => rectKey(targets),
    () => '',
  )
  const [left = 0, top = 0, width = 0, height = 0] = ring ? ring.split(',').map(Number) : []
  return (
    <>
      {ring && <div className="kc-tour-ring" aria-hidden="true" style={{ left, top, width, height }} />}
      <Popover
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
      >
        <PopoverAnchor virtualRef={anchor} />
        <PopoverContent
          className="kc-tour-pop"
          side="bottom"
          align="start"
          sideOffset={RING_OUTSET + CARD_GAP}
          collisionPadding={EDGE_PADDING}
          aria-label={t`工作区教程`}
          onInteractOutside={(event) => event.preventDefault()}
          // Esc 只在焦点在卡片里时关教程：工作区里拖面板、画图时按 Esc 是取消那件事，不连带把教程关了、记成看过。
          onEscapeKeyDown={(event) => {
            if (!(event.target instanceof Element && event.target.closest('.kc-tour-pop'))) event.preventDefault()
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            const container = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
            container?.querySelector<HTMLElement>('.kc-tour-next')?.focus()
          }}
          onCloseAutoFocus={closeAutoFocus(() => {
            const target = returnFocus()
            return target?.isConnected ? target : false
          })}
        >
          <WorkspaceTourCard
            step={step}
            onBack={() => setStep((value) => Math.max(0, value - 1))}
            onNext={() => {
              if (step >= TOUR_STEPS.length - 1) onClose()
              else setStep(step + 1)
            }}
            onSkip={onClose}
          />
        </PopoverContent>
      </Popover>
    </>
  )
}
