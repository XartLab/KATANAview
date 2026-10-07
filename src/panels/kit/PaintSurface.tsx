import { useContext, useEffect, useRef, type ReactNode } from 'react'
import { GpuStageContext } from './GpuStage'
import { usePaint, type PaintHandle } from './paint-client'
import type { PaintPoint } from './paint-protocol'
import { paintSize } from './paint-size'

// 交给画图 Worker 画的一块画布：这里只建画布、把它交出去，报尺寸（按设备像素对齐，见 paint-size.ts）、可见性、在 GPU 舞台上的位置，
// 转滚轮与指针；
// 画法参数每次渲染重算，变了才发。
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
  /** 画布的无障碍名称。 */
  label: string
  title?: string
  /** 把滚轮转给 Worker（例：DOM 上下翻档位）。 */
  wheel?: boolean
  /** 把指针（按下、移动、松开、离开）与双击转给 Worker（例：热力图的拖动、十字线、双击回到实时）。 */
  pointer?: boolean
  /** 用共用 GPU 舞台（热力图）：把这块在舞台上的位置报给 Worker；自己的画布只画文字层。 */
  gpu?: boolean
  /** 拿到句柄，给工具条的命令用（例：DOM 的「回到中间」）。 */
  onHandle?: (handle: PaintHandle | null) => void
  children?: ReactNode
}

export function PaintSurface(props: Props) {
  const { kind, source, symbol, wheel = false, pointer = false, gpu = false, className, title, children } = props
  const paint = usePaint()
  const stage = useContext(GpuStageContext)
  const holder = useRef<HTMLDivElement>(null)
  const handle = useRef<PaintHandle | null>(null)
  const sent = useRef('')
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    const box = holder.current!
    const canvas = document.createElement('canvas')
    canvas.className = latest.current.canvasClassName
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', latest.current.label)
    box.prepend(canvas)
    const view = latest.current.view(box)
    sent.current = JSON.stringify(view)
    const current = paint.mount(
      { kind, canvas: canvas.transferControlToOffscreen(), source, symbol, size: paintSize(canvas.getBoundingClientRect(), window.devicePixelRatio || 1), view, region: gpu ? null : undefined },
      (status) => latest.current.onStatus(status),
    )
    const untrack = gpu && stage ? stage.track(box, (region) => current.region(region)) : () => {}
    handle.current = current
    latest.current.onHandle?.(current)
    const resize = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1]
      const device = entry.devicePixelContentBoxSize?.[0]
      current.resize(paintSize(entry.contentRect, window.devicePixelRatio || 1, device && { width: device.inlineSize, height: device.blockSize }))
    })
    // 看画布本身的物理像素框；缩放比变了（窗口拖到另一块屏）它也会报。
    try { resize.observe(canvas, { box: 'device-pixel-content-box' }) } catch { resize.observe(canvas) }
    const seen = new IntersectionObserver((entries) => current.visible(entries[entries.length - 1].isIntersecting))
    seen.observe(box)
    const at = (event: MouseEvent): PaintPoint => {
      const rect = box.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      current.input({ type: 'wheel', deltaY: event.deltaY, ...at(event) })
    }
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.target !== canvas) return
      box.setPointerCapture(event.pointerId)
      current.input({ type: 'pointer', phase: 'down', ...at(event) })
    }
    const onMove = (event: PointerEvent) => current.input({ type: 'pointer', phase: 'move', ...at(event) })
    const onUp = (event: PointerEvent) => {
      if (!box.hasPointerCapture(event.pointerId)) return
      box.releasePointerCapture(event.pointerId)
      current.input({ type: 'pointer', phase: 'up', ...at(event) })
    }
    const onLeave = (event: PointerEvent) => current.input({ type: 'pointer', phase: 'leave', ...at(event) })
    const onDouble = (event: MouseEvent) => { if (event.target === canvas) current.input({ type: 'dblclick', ...at(event) }) }
    if (wheel) box.addEventListener('wheel', onWheel, { passive: false })
    if (pointer) {
      box.addEventListener('pointerdown', onDown)
      box.addEventListener('pointermove', onMove)
      box.addEventListener('pointerup', onUp)
      box.addEventListener('pointercancel', onUp)
      box.addEventListener('pointerleave', onLeave)
      box.addEventListener('dblclick', onDouble)
    }
    return () => {
      untrack()
      resize.disconnect()
      seen.disconnect()
      box.removeEventListener('wheel', onWheel)
      box.removeEventListener('pointerdown', onDown)
      box.removeEventListener('pointermove', onMove)
      box.removeEventListener('pointerup', onUp)
      box.removeEventListener('pointercancel', onUp)
      box.removeEventListener('pointerleave', onLeave)
      box.removeEventListener('dblclick', onDouble)
      current.dispose()
      handle.current = null
      latest.current.onHandle?.(null)
      canvas.remove()
    }
  }, [paint, stage, kind, source, symbol, wheel, pointer, gpu])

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

  return <div ref={holder} className={className} title={title}>{children}</div>
}
