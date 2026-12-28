// SPDX-License-Identifier: AGPL-3.0-only
import { useContext, useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { BookVenues } from '../market/book-venues'
import { useThemeRevision } from '../../../styles/appearance'
import { usePaint, type PaintHandle } from './paint-client'
import type { PaintPoint } from './paint-protocol'
import { paintSize } from './paint-size'
import { useThrottledText } from './use-throttled-text'

// 交给画图 Worker 画的一块画布：这里只建画布、把它交出去，报尺寸（按设备像素对齐，见 paint-size.ts）、可见性，转滚轮与指针；
// 画法参数每次渲染重算，变了才发。换主题时 CSS 变量变了（view 里读的颜色跟着变），订阅 useThemeRevision 让它重渲染一次，画布不重建。
// 画布在副作用里现建：transferControlToOffscreen 一块画布只能调一次，重挂时换一块新的。

type Props = {
  kind: string
  source: string
  symbol: string
  /** 按外框元素算画法参数（读 CSS 变量用）。每次渲染都算，跟上次发的不同才发给 Worker。 */
  view: (element: HTMLElement) => unknown
  onStatus: (status: unknown) => void
  className: string
  canvasClassName: string
  /** 外层容器的无障碍名称：短，写「品种 + 面板」（画布本身对读屏隐藏，名字与摘要挂在容器上，#474）。外面已经有带名字的容器时（成交带）不传。 */
  label?: string
  /**
   * 读屏摘要（视觉隐藏，经 aria-describedby 挂在容器上，聚焦时才读，不是实时区域）：写现价与关键读数，没连上写「未连接」。
   * 不传就不挂。变化经 describeEvery 限频，文字没变不写 DOM。
   */
  description?: string
  /** 摘要最快多少毫秒写一次 DOM，默认 1000。 */
  describeEvery?: number
  title?: string
  /** 把滚轮转给 Worker（例：DOM 上下翻档位）。 */
  wheel?: boolean
  /** 把指针（按下、移动、松开、离开）与双击转给 Worker（例：热力图的拖动、十字线、双击回到实时）。 */
  pointer?: boolean
  /**
   * 右键按下也转给 Worker（带 button: 'secondary'），面板里不弹浏览器的右键菜单（例：热力图 3D 的右键拖动平移）。
   * 要跟 pointer 一起开；随时可以改，不重建画布。
   */
  secondary?: boolean
  /** 中键按下也转给 Worker（带 button: 'middle'），并挡掉浏览器的中键滚动（例：DOM 中键撤这一档的挂单）。要跟 pointer 一起开。 */
  middle?: boolean
  /** 拿到句柄，给工具条的命令用（例：DOM 的「回到中间」）。 */
  onHandle?: (handle: PaintHandle | null) => void
  children?: ReactNode
}

export function PaintSurface(props: Props) {
  const { kind, source, symbol, wheel = false, pointer = false, className, title, children, description } = props
  const descriptionId = useId()
  const described = useThrottledText(description ?? '', props.describeEvery ?? 1000)
  useThemeRevision()
  const paint = usePaint()
  const bookVenues = useContext(BookVenues)
  const holder = useRef<HTMLDivElement>(null)
  const handle = useRef<PaintHandle | null>(null)
  const sent = useRef('')
  const latest = useRef(props)
  // 回调与挂载读最新的 props；在提交之后记下（layout effect 先于下面的 effect 跑），不在渲染里写 ref。
  useLayoutEffect(() => {
    latest.current = props
  })

  useEffect(() => {
    const box = holder.current!
    const canvas = document.createElement('canvas')
    canvas.className = latest.current.canvasClassName
    // 画布没有可读内容：对读屏隐藏，免得念出一个没内容的图；名字与摘要在外层容器上。
    canvas.setAttribute('aria-hidden', 'true')
    box.prepend(canvas)
    const view = latest.current.view(box)
    sent.current = JSON.stringify(view)
    const current = paint.mount(
      {
        kind,
        canvas: canvas.transferControlToOffscreen(),
        source,
        bookVenues: bookVenues ?? undefined,
        symbol,
        size: paintSize(canvas.getBoundingClientRect(), window.devicePixelRatio || 1),
        view,
      },
      (status) => latest.current.onStatus(status),
    )
    handle.current = current
    latest.current.onHandle?.(current)
    const resize = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1]
      const device = entry.devicePixelContentBoxSize?.[0]
      current.resize(
        paintSize(
          entry.contentRect,
          window.devicePixelRatio || 1,
          device && { width: device.inlineSize, height: device.blockSize },
        ),
      )
    })
    // 看画布本身的物理像素框；缩放比变了（窗口拖到另一块屏）它也会报。
    try {
      resize.observe(canvas, { box: 'device-pixel-content-box' })
    } catch {
      resize.observe(canvas)
    }
    const seen = new IntersectionObserver((entries) => current.visible(entries[entries.length - 1].isIntersecting))
    seen.observe(box)
    const at = (event: MouseEvent): PaintPoint => {
      const rect = box.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      // Shift+滚轮：Chrome 在 Windows、Linux 上把竖向位移改报成 deltaX（deltaY 为 0），这里换回来。
      const deltaY = event.shiftKey && event.deltaY === 0 ? event.deltaX : event.deltaY
      current.input({ type: 'wheel', deltaY, ...(event.shiftKey ? { shift: true } : {}), ...at(event) })
    }
    const onDown = (event: PointerEvent) => {
      const secondary = event.button === 2 && latest.current.secondary === true
      const middle = event.button === 1 && latest.current.middle === true
      if ((event.button !== 0 && !secondary && !middle) || event.target !== canvas) return
      // 中键按下的默认动作是自动滚动：挡掉。
      if (middle) event.preventDefault()
      box.setPointerCapture(event.pointerId)
      menuAfterDrag = secondary
      current.input({
        type: 'pointer',
        phase: 'down',
        ...at(event),
        ...(secondary ? { button: 'secondary' as const } : middle ? { button: 'middle' as const } : {}),
        ...(event.ctrlKey || event.metaKey ? { ctrl: true } : {}),
      })
    }
    // 右键菜单：面板里一律不弹；右键拖动在面板外松开时（Windows 上松开右键才弹菜单）也挡掉紧接着的那一次。
    let menuAfterDrag = false
    const onMenu = (event: MouseEvent) => {
      const inside = event.target instanceof Node && box.contains(event.target)
      if ((latest.current.secondary && inside) || menuAfterDrag) event.preventDefault()
      menuAfterDrag = false
    }
    const onMove = (event: PointerEvent) => current.input({ type: 'pointer', phase: 'move', ...at(event) })
    const onUp = (event: PointerEvent) => {
      if (!box.hasPointerCapture(event.pointerId)) return
      box.releasePointerCapture(event.pointerId)
      current.input({ type: 'pointer', phase: 'up', ...at(event) })
    }
    const onLeave = (event: PointerEvent) => current.input({ type: 'pointer', phase: 'leave', ...at(event) })
    // 按下时指针被外框接住（setPointerCapture），浏览器把随后的 click / dblclick 发给外框，不是画布（2026-10-08 在 Chromium 里量的）。
    const onDouble = (event: MouseEvent) => {
      if (event.target === canvas || event.target === box) current.input({ type: 'dblclick', ...at(event) })
    }
    if (wheel) box.addEventListener('wheel', onWheel, { passive: false })
    if (pointer) {
      box.addEventListener('pointerdown', onDown)
      box.addEventListener('pointermove', onMove)
      box.addEventListener('pointerup', onUp)
      box.addEventListener('pointercancel', onUp)
      box.addEventListener('pointerleave', onLeave)
      box.addEventListener('dblclick', onDouble)
      window.addEventListener('contextmenu', onMenu, true)
    }
    return () => {
      resize.disconnect()
      seen.disconnect()
      box.removeEventListener('wheel', onWheel)
      box.removeEventListener('pointerdown', onDown)
      box.removeEventListener('pointermove', onMove)
      box.removeEventListener('pointerup', onUp)
      box.removeEventListener('pointercancel', onUp)
      box.removeEventListener('pointerleave', onLeave)
      box.removeEventListener('dblclick', onDouble)
      window.removeEventListener('contextmenu', onMenu, true)
      current.dispose()
      handle.current = null
      latest.current.onHandle?.(null)
      canvas.remove()
    }
  }, [paint, kind, source, symbol, wheel, pointer, bookVenues])

  useEffect(() => {
    const box = holder.current
    const current = handle.current
    if (!box || !current) return
    const view = latest.current.view(box)
    const json = JSON.stringify(view)
    if (json === sent.current) return
    sent.current = json
    current.view(view)
  })

  return (
    <div
      ref={holder}
      className={className}
      title={title}
      role={props.label === undefined ? undefined : 'group'}
      aria-label={props.label}
      aria-describedby={description === undefined ? undefined : descriptionId}
    >
      {children}
      {description !== undefined && (
        <span id={descriptionId} className="kc-visually-hidden">
          {described}
        </span>
      )}
    </div>
  )
}
