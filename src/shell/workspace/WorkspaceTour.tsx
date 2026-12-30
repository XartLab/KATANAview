// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Popper } from 'radix-ui/internal'
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { hotkeyAria, isHotkey } from '../../hotkeys/match'
import type { ConsoleController } from '../../workspace/store'
import { TOUR_STEPS } from './workspace-tour'
import { WorkspaceTourCard } from './WorkspaceTourCard'

// 工作区教程（#2290）：照 OKX 网页版的 3 步工作区引导（2026-11-23 实测），卡片贴着这一步讲的真实元素出现，元素外面画一圈高亮。
// 浮层皮肤照设计稿 Overlays（components/Overlays/README.md：Popover 材质、从目标处升起、不做超过 40% 的遮罩变暗）：
// 这里不加遮罩，也不挡操作，点卡片外面不关；「跳过」「完成」或焦点在卡片里时按 Esc 关掉，由外壳记成看过（个人偏好 workspaceTourSeen）。
//
// 定位只用 Radix 的 Popper（Popover 底下定位的那一层，radix-ui/internal），不用 Popover：Popover 的内容是 DismissableLayer，
// 它在 document 的捕获阶段收 Esc，卡片是最上层时焦点在卡片外按 Esc 也被它 preventDefault，工作区里看 defaultPrevented 的 Esc
// （关设置栏 panels/kit/settings/SettingsDock.tsx、丢交易草稿 panels/chart/trade/TradeOverlay.tsx）就都失灵了。所以卡片外的 Esc 一概不碰，
// 卡片里的 Esc 由卡片自己的 onKeyDown 接。Tab 不在卡片里打转（WAI-ARIA 非模态对话框），按到头就照文档顺序出去。
//
// 焦点：首次自己弹出来时不动焦点（OKX 那边焦点怎么走没测，待核对）：自己冒出来的东西不打断手上的事，正在打字时回车、空格也不会按到「下一步」。
// 从菜单打开的是用户要看，焦点放进卡片。卡片开着时 F6 在卡片和工作区之间来回（快捷键表 workspaceTour.focus）。
// 关掉时焦点要是跟着卡片丢了，回到进卡片之前拿着焦点的元素；它不在了，回到 returnFocus 给的地方。

/** 按顺序找第一个在页面上、有大小的元素；一个选择器对上几个时取最靠上的（卡片贴在框下面，要有地方放）。 */
function findTarget(selectors: readonly string[]): Element | null {
  for (const selector of selectors) {
    const [top] = [...document.querySelectorAll(selector)]
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0)
      .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)
    if (top) return top.element
  }
  return null
}

/**
 * 找不到目标时卡片停在哪：窗口水平居中、上三分之一处。锚点每次量都现算，窗口变了大小时 Popper 自己重新定位（floating-ui 的 autoUpdate 在窗口上听 resize），
 * 卡片跟着挪到新窗口的这个位置（e2e/journeys/j01-first-open.spec.ts 的教程用例断言）。
 */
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
  paused = false,
  onClose,
  returnFocus,
}: {
  /** 控制器的状态：布局变了重量目标。 */
  store: ConsoleController['store']
  /** 一出来就把焦点放进卡片：从菜单打开的是 true，首次自己弹出来的是 false。 */
  takeFocus: boolean
  /** 开着对话框：先让开，关了对话框接着刚才那一步，两样东西不同时抢注意力。 */
  paused?: boolean
  /** 「跳过」「完成」或焦点在卡片里时按 Esc：外壳记成看过并卸下教程。 */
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
  // Popper 的虚拟锚点：量到的框一变就换一个锚点对象，Popper 按锚点是不是同一个对象决定要不要重新定位卡片；量不到就停在窗口中间。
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
    // KatanaUI 0.8.0 的模态窗口用 popover 展示，开着时标有 aria-modal，但不会命中 :modal。
    if (document.querySelector('dialog:modal, [aria-modal="true"][data-state="open"]')) return
    const container = card.current
    const into = container?.querySelector<HTMLElement>('.kc-tour-next')
    if (!container || !into || into.closest('[aria-hidden="true"],[inert]')) return
    event.preventDefault()
    if (container.contains(document.activeElement)) back()?.focus()
    else into.focus()
  })
  // 一出来：记下卡片外面拿着焦点的元素；从菜单打开的把焦点放进卡片。
  const onMount = useEffectEvent(() => {
    cameFrom.current = focusOutside(card.current)
    if (takeFocus) card.current?.querySelector<HTMLElement>('.kc-tour-next')?.focus()
  })
  // 卸下以后：焦点还在别处（没进过卡片，或浏览器点按钮不给焦点）就不动；跟着卡片丢了（落到 body）才还回去。
  const onUnmount = useEffectEvent(() => {
    if (!focusOutside(null)) back()?.focus()
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event)
    window.addEventListener('keydown', listener)
    onMount()
    return () => {
      window.removeEventListener('keydown', listener)
      onUnmount()
    }
  }, [])
  if (paused) return null
  return (
    <>
      {ring && <div className="kc-tour-ring" aria-hidden="true" style={{ left, top, width, height }} />}
      {/* 挂到 body 上（跟别的弹层一样），不被工作区的层叠上下文压住；用 react-dom 的 createPortal 当次渲染就挂上，一出来就能放焦点。 */}
      {createPortal(
        <Popper.Root>
          <Popper.Anchor virtualRef={anchor} />
          <Popper.Content
            ref={card}
            role="dialog"
            // 皮肤与入场动效接弹层的：data-slot 与 data-state 照 @katana-ui/react 的 PopoverContent（motion.css 的从触发处升起、theme.css 的盒模型）。
            data-slot="popover-content"
            data-state="open"
            className="kc-tour-pop"
            side="bottom"
            align="start"
            sideOffset={RING_OUTSET + CARD_GAP}
            collisionPadding={EDGE_PADDING}
            aria-label={t`工作区教程`}
            aria-keyshortcuts={hotkeyAria('workspaceTour.focus')}
            // Esc 只在焦点在卡片里时关教程（React 的 onKeyDown 只收卡片里发出的）：工作区里拖面板、画图、关设置栏时按 Esc 是那件事的，不连带把教程关了、记成看过。
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.defaultPrevented) return
              event.preventDefault()
              onClose()
            }}
            // 从外面进卡片（F6、Tab、点按钮）：记下从哪来。从 body 进来的（之前没有焦点）不改记录。
            onFocus={(event) => {
              const from = event.relatedTarget
              if (from instanceof HTMLElement && from !== document.body && !event.currentTarget.contains(from))
                cameFrom.current = from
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
          </Popper.Content>
        </Popper.Root>,
        document.body,
      )}
    </>
  )
}
