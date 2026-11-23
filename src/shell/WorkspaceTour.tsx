// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverAnchor, PopoverContent } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { hotkeyKeys, isHotkey } from '../hotkeys/match'
import type { ConsoleController } from '../workspace/store'
import { TOUR_STEPS } from './workspace-tour'
import { WorkspaceTourCard } from './WorkspaceTourCard'

// 工作区教程（#2290）：照 OKX 网页版的 3 步工作区引导（2026-11-23 实测），卡片贴着这一步讲的真实元素出现，元素外面画一圈高亮。
// 浮层皮肤照设计稿 Overlays（components/Overlays/README.md：Popover 材质、从目标处升起、不做超过 40% 的遮罩变暗）：
// 这里不加遮罩，也不挡操作，点卡片外面不关；「跳过」「完成」或 Esc 关掉，由外壳记成看过（个人偏好 workspaceTourSeen）。
//
// 焦点：首次自己弹出来时不动焦点（OKX 那边焦点怎么走没测，待核对）：自己冒出来的东西不打断手上的事，正在打字时回车、空格也不会按到「下一步」。
// 从菜单打开的是用户要看，焦点放进卡片。卡片开着时 F6 在卡片和工作区之间来回（快捷键表 workspaceTour.focus）。
// 关掉时焦点要是跟着卡片丢了，回到进卡片之前拿着焦点的元素；它不在了，回到 returnFocus 给的地方。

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

// 目标的框读成字符串，useSyncExternalStore 才拿得到稳定的快照；量不到是空串。
const rectKey = (selectors: readonly string[]) => {
  const rect = findTarget(selectors)?.getBoundingClientRect()
  return rect ? [rect.left, rect.top, rect.width, rect.height].join(',') : ''
}
const rectOf = (key: string) => {
  if (!key) return null
  const [left = 0, top = 0, width = 0, height = 0] = key.split(',').map(Number)
  return new DOMRect(left, top, width, height)
}

/**
 * 什么时候重量目标：拖分割线、拆分、最大化、关面板都不经窗口的 resize。
 * - 窗口大小变了；
 * - 目标、目标所在的格子、工作区画布变了大小（ResizeObserver）：拖分割线时格子跟着变大小，格子里的元素跟着挪；
 * - 控制器的状态变了：拆分、最大化、关面板、换页签、加工作区标签都改它。
 * 都推到下一帧再量：状态变的那一刻 React 还没把新布局提交到页面上。目标换了元素（重渲染、格子关了）就换着盯；没了就回落到窗口中间。
 */
function watchLayout(selectors: readonly string[], store: ConsoleController['store']) {
  return (onChange: () => void) => {
    let frame = 0
    let watched: Element[] = []
    const observer = new ResizeObserver(() => schedule())
    const rewatch = () => {
      const target = findTarget(selectors)
      const next = [target, target?.closest('.kc-pane'), document.querySelector('.kc-workspace-canvas')].filter(
        (element): element is Element => element != null,
      )
      if (next.length === watched.length && next.every((element, index) => element === watched[index])) return
      observer.disconnect()
      for (const element of next) observer.observe(element)
      watched = next
    }
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        rewatch()
        onChange()
      })
    }
    rewatch()
    window.addEventListener('resize', schedule)
    const subscription = store.subscribe(schedule)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      subscription.unsubscribe()
    }
  }
}

/** 卡片外面拿着焦点的元素（body 不算）。 */
function focusOutside(card: Element | null): HTMLElement | null {
  const active = document.activeElement
  return active instanceof HTMLElement && active !== document.body && !card?.contains(active) ? active : null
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
  store,
  takeFocus,
  onClose,
  returnFocus,
}: {
  /** 控制器的状态：布局变了重量目标。 */
  store: ConsoleController['store']
  /** 一出来就把焦点放进卡片：从菜单打开的是 true，首次自己弹出来的是 false。 */
  takeFocus: boolean
  /** 「跳过」「完成」或 Esc：外壳记成看过并卸下教程。 */
  onClose: () => void
  /** 进卡片之前拿着焦点的元素不在了，焦点回哪（菜单按钮、工作区）。 */
  returnFocus: () => HTMLElement | null
}) {
  const { t } = useLingui()
  const [step, setStep] = useState(0)
  const targets = TOUR_STEPS[step]?.targets ?? NO_TARGETS
  const watch = useMemo(() => watchLayout(targets, store), [targets, store])
  const ring = useSyncExternalStore(
    watch,
    () => rectKey(targets),
    () => '',
  )
  // Radix 的虚拟锚点：量到的框一变就换一个锚点对象，Radix 按锚点是不是同一个对象决定要不要重新定位卡片；量不到就停在窗口中间。
  const anchor = useMemo(() => ({ current: { getBoundingClientRect: () => rectOf(ring) ?? fallbackRect() } }), [ring])
  const [left = 0, top = 0, width = 0, height = 0] = ring ? ring.split(',').map(Number) : []
  const card = useRef<HTMLDivElement>(null)
  // 进卡片之前拿着焦点的元素：F6 切回去、关掉以后还回去都用它。
  const cameFrom = useRef<HTMLElement | null>(null)
  const back = () => {
    const target = cameFrom.current?.isConnected ? cameFrom.current : returnFocus()
    return target?.isConnected ? target : null
  }
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !isHotkey(event, 'workspaceTour.focus')) return
    // 模态窗口开着时不切：它外面的界面是惰性的，切出去也会被它抢回去。Radix 的模态窗口把外面的节点（包括这张卡片）标成 aria-hidden（aria-hidden 包的 hideOthers）。
    const container = card.current
    if (!container || container.closest('[aria-hidden="true"]')) return
    event.preventDefault()
    if (container.contains(document.activeElement)) back()?.focus()
    else container.querySelector<HTMLElement>('.kc-tour-next')?.focus()
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])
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
          ref={card}
          className="kc-tour-pop"
          side="bottom"
          align="start"
          sideOffset={RING_OUTSET + CARD_GAP}
          collisionPadding={EDGE_PADDING}
          aria-label={t`工作区教程`}
          aria-keyshortcuts={hotkeyKeys('workspaceTour.focus')}
          onInteractOutside={(event) => event.preventDefault()}
          // Esc 只在焦点在卡片里时关教程：工作区里拖面板、画图时按 Esc 是取消那件事，不连带把教程关了、记成看过。
          onEscapeKeyDown={(event) => {
            if (!(event.target instanceof Element && event.target.closest('.kc-tour-pop'))) event.preventDefault()
          }}
          // 从外面进卡片（F6、Tab、点按钮）：记下从哪来。从 body 进来的（之前没有焦点）不改记录。
          onFocus={(event) => {
            const from = event.relatedTarget
            if (from instanceof HTMLElement && from !== document.body && !event.currentTarget.contains(from))
              cameFrom.current = from
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            const container = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
            cameFrom.current = focusOutside(container)
            if (takeFocus) container?.querySelector<HTMLElement>('.kc-tour-next')?.focus()
          }}
          // 焦点还在别处（没进过卡片，或浏览器点按钮不给焦点）就不动；跟着卡片丢了才还回去。Radix 的非模态弹层默认是还给触发器，这里没有触发器。
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!focusOutside(null)) back()?.focus()
          }}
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
